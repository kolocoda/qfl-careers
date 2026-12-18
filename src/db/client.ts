import fs from "fs";
import path from "path";
import { PGlite } from "@electric-sql/pglite";
import { drizzle as drizzlePglite, type PgliteDatabase } from "drizzle-orm/pglite";
import { drizzle as drizzleNodePg, type NodePgDatabase } from "drizzle-orm/node-postgres";
import { Pool } from "pg";
import * as schema from "./schema";
import { getDatabaseUrl, isPostgresUrl } from "@/lib/env";
import { applyMigrations, type SqlExecutor } from "./migrate";

export type AppDb = PgliteDatabase<typeof schema> | NodePgDatabase<typeof schema>;

interface DbRuntime {
  driver: "pglite" | "postgres";
  db: AppDb;
  pglite?: PGlite;
  pool?: Pool;
  executor: SqlExecutor;
  migrated: boolean;
  txMutex: Promise<void>;
}

const globalForDb = globalThis as unknown as {
  __qflDbRuntime?: DbRuntime;
  __qflDbInitPromise?: Promise<DbRuntime>;
};

function createPgliteRuntime(dataDir?: string): DbRuntime {
  let resolvedDir: string | undefined;
  if (dataDir && dataDir !== "memory" && dataDir !== ":memory:") {
    resolvedDir = path.resolve(process.cwd(), dataDir);
    fs.mkdirSync(path.dirname(resolvedDir), { recursive: true });
  }
  const pglite = resolvedDir ? new PGlite(resolvedDir) : new PGlite();
  const db = drizzlePglite(pglite, { schema });
  const executor: SqlExecutor = {
    async exec(sqlText: string) {
      await pglite.exec(sqlText);
    },
    async queryRows<T = Record<string, unknown>>(sqlText: string, params?: unknown[]) {
      const res = await pglite.query<T>(sqlText, params);
      return res.rows;
    },
  };
  return {
    driver: "pglite",
    db,
    pglite,
    executor,
    migrated: false,
    txMutex: Promise.resolve(),
  };
}

export function normalizePostgresConnectionUrl(rawUrl: string): {
  connectionString: string;
  isLocalNoSsl: boolean;
} {
  try {
    const parsed = new URL(rawUrl);
    const sslmode = parsed.searchParams.get("sslmode")?.toLowerCase();
    const useLibpqCompat = parsed.searchParams.get("uselibpqcompat")?.toLowerCase() === "true";
    const host = parsed.hostname.toLowerCase();
    const isLocalNoSsl =
      sslmode === "disable" ||
      host === "localhost" ||
      host === "127.0.0.1" ||
      host === "::1" ||
      host === "[::1]";

    if (!isLocalNoSsl && !useLibpqCompat) {
      if (!sslmode || sslmode === "prefer" || sslmode === "require" || sslmode === "verify-ca") {
        parsed.searchParams.set("sslmode", "verify-full");
      }
    }

    return {
      connectionString: parsed.toString(),
      isLocalNoSsl,
    };
  } catch {
    const isLocalNoSsl =
      rawUrl.includes("sslmode=disable") ||
      rawUrl.includes("localhost") ||
      rawUrl.includes("127.0.0.1");
    const connectionString =
      isLocalNoSsl || rawUrl.includes("uselibpqcompat=true")
        ? rawUrl
        : rawUrl.replace(/([?&]sslmode=)(prefer|require|verify-ca)(?=&|$)/i, "$1verify-full");
    return { connectionString, isLocalNoSsl };
  }
}

function createPostgresRuntime(url: string): DbRuntime {
  const { connectionString, isLocalNoSsl } = normalizePostgresConnectionUrl(url);
  const pool = new Pool({
    connectionString,
    max: 5,
    idleTimeoutMillis: 10000,
    connectionTimeoutMillis: 10000,
    ssl: isLocalNoSsl ? false : { rejectUnauthorized: true },
  });
  pool.on("error", (err) => {
    console.error("[pg.Pool] idle client error:", err.message);
  });
  const db = drizzleNodePg(pool, { schema });
  const executor: SqlExecutor = {
    async exec(sqlText: string) {
      await pool.query(sqlText);
    },
    async queryRows<T = Record<string, unknown>>(sqlText: string, params?: unknown[]) {
      const res = await pool.query(sqlText, params);
      return res.rows as T[];
    },
  };
  return {
    driver: "postgres",
    db,
    pool,
    executor,
    migrated: false,
    txMutex: Promise.resolve(),
  };
}

async function initRuntime(): Promise<DbRuntime> {
  if (globalForDb.__qflDbRuntime?.migrated) {
    return globalForDb.__qflDbRuntime;
  }

  const url = getDatabaseUrl();
  let runtime = globalForDb.__qflDbRuntime;
  if (!runtime) {
    if (isPostgresUrl(url)) {
      runtime = createPostgresRuntime(url);
    } else {
      const dir = url.startsWith("pglite://") ? url.slice("pglite://".length) : "./.local-data/pglite";
      runtime = createPgliteRuntime(dir);
    }
    globalForDb.__qflDbRuntime = runtime;
  }

  if (!runtime.migrated) {
    if (runtime.driver === "postgres" && process.env.SKIP_RUNTIME_MIGRATIONS === "true") {
      runtime.migrated = true;
    } else {
      await applyMigrations(runtime.executor, { useAdvisoryLock: runtime.driver === "postgres" });
      runtime.migrated = true;
    }
  }
  return runtime;
}

export async function getDbRuntime(): Promise<DbRuntime> {
  if (globalForDb.__qflDbRuntime?.migrated) {
    return globalForDb.__qflDbRuntime;
  }
  if (!globalForDb.__qflDbInitPromise) {
    globalForDb.__qflDbInitPromise = initRuntime().catch((err) => {
      globalForDb.__qflDbInitPromise = undefined;
      throw err;
    });
  }
  return globalForDb.__qflDbInitPromise;
}

export async function getDb(): Promise<AppDb> {
  const runtime = await getDbRuntime();
  return runtime.db;
}

/**
 * Runs a database transaction safely on both PGlite (serialized via async mutex to prevent
 * single-connection session interleaving) and Neon Postgres (native concurrent pool transactions).
 */
export async function withTransaction<T>(fn: (tx: AppDb) => Promise<T>): Promise<T> {
  const runtime = await getDbRuntime();
  if (runtime.driver === "postgres") {
    return (runtime.db as NodePgDatabase<typeof schema>).transaction(async (tx) =>
      fn(tx as unknown as AppDb)
    );
  }

  let release!: () => void;
  const previous = runtime.txMutex;
  runtime.txMutex = new Promise<void>((resolve) => {
    release = resolve;
  });

  await previous;
  try {
    return await (runtime.db as PgliteDatabase<typeof schema>).transaction(async (tx) =>
      fn(tx as unknown as AppDb)
    );
  } finally {
    release();
  }
}

import { sql, type SQL } from "drizzle-orm";

/**
 * Executes a parameterized Drizzle SQL query INSIDE an active transaction (works identically on PGlite and Neon pg.Pool).
 */
export async function txQuery<T = Record<string, unknown>>(
  tx: AppDb,
  query: SQL
): Promise<T[]> {
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const res = await (tx as any).execute(query);
  return (res?.rows ?? res ?? []) as T[];
}

/**
 * Executes raw parameterized SQL directly on the active driver (ONLY outside transactions).
 */
export async function rawQuery<T = Record<string, unknown>>(
  sqlText: string,
  params?: unknown[]
): Promise<T[]> {
  const runtime = await getDbRuntime();
  return runtime.executor.queryRows<T>(sqlText, params);
}

/**
 * Test helper: resets the singleton to a fresh in-memory PGlite instance with migrations applied.
 */
export async function resetTestDatabase(): Promise<AppDb> {
  if (globalForDb.__qflDbRuntime?.pglite) {
    try {
      await globalForDb.__qflDbRuntime.pglite.close();
    } catch {
      // ignore close errors during test teardown
    }
  }
  if (globalForDb.__qflDbRuntime?.pool) {
    try {
      await globalForDb.__qflDbRuntime.pool.end();
    } catch {
      // ignore
    }
  }
  globalForDb.__qflDbRuntime = undefined;
  globalForDb.__qflDbInitPromise = undefined;
  process.env.DATABASE_URL = "pglite://memory";
  return getDb();
}

export async function closeDb(): Promise<void> {
  if (globalForDb.__qflDbRuntime?.pglite) {
    await globalForDb.__qflDbRuntime.pglite.close();
  }
  if (globalForDb.__qflDbRuntime?.pool) {
    await globalForDb.__qflDbRuntime.pool.end();
  }
  globalForDb.__qflDbRuntime = undefined;
  globalForDb.__qflDbInitPromise = undefined;
}
