import fs from "fs";
import path from "path";

export interface SqlExecutor {
  exec(sqlText: string): Promise<void>;
  queryRows<T = Record<string, unknown>>(sqlText: string, params?: unknown[]): Promise<T[]>;
}

const MIGRATION_ADVISORY_LOCK_ID = 84729104;

/**
 * Applies versioned SQL migrations from ./drizzle/*.sql in lexical order.
 * Uses a Postgres advisory lock on multi-instance deployments (e.g. Neon + Vercel)
 * to prevent concurrent cold-start DDL races.
 */
export async function applyMigrations(
  executor: SqlExecutor,
  options?: { useAdvisoryLock?: boolean }
): Promise<string[]> {
  const migrationsDir = path.resolve(process.cwd(), "drizzle");
  if (!fs.existsSync(migrationsDir)) {
    return [];
  }

  const locked = Boolean(options?.useAdvisoryLock);
  if (locked) {
    await executor.queryRows(`SELECT pg_advisory_lock($1)`, [MIGRATION_ADVISORY_LOCK_ID]);
  }

  try {
    await executor.exec(`
      CREATE TABLE IF NOT EXISTS _migrations (
        name TEXT PRIMARY KEY,
        applied_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
      );
    `);

    const appliedRows = await executor.queryRows<{ name: string }>(
      `SELECT name FROM _migrations`
    );
    const applied = new Set(appliedRows.map((r) => r.name));

    const files = fs
      .readdirSync(migrationsDir)
      .filter((f) => f.endsWith(".sql"))
      .sort();

    const newlyApplied: string[] = [];
    for (const file of files) {
      if (applied.has(file)) continue;
      const sqlText = fs.readFileSync(path.join(migrationsDir, file), "utf-8");
      await executor.exec(sqlText);
      await executor.queryRows(
        `INSERT INTO _migrations (name) VALUES ($1) ON CONFLICT (name) DO NOTHING`,
        [file]
      );
      newlyApplied.push(file);
    }
    return newlyApplied;
  } finally {
    if (locked) {
      try {
        await executor.queryRows(`SELECT pg_advisory_unlock($1)`, [MIGRATION_ADVISORY_LOCK_ID]);
      } catch {
        // ignore unlock failure if connection dropped
      }
    }
  }
}
