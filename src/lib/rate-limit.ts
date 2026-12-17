import { emitSecurityEvent } from "@/services/security-events-service";

interface BucketEntry {
  timestamps: number[];
  violations: number[];
}

const buckets = new Map<string, BucketEntry>();

export interface RateLimitOptions {
  ip?: string;
  path?: string;
  method?: string;
  userId?: string | null;
  floodThreshold?: number;
}

/**
 * Sliding-window rate limiter with AEGIS event emission (`rate_limit_exceeded` and `ddos_flood`
 * when repeated violations occur within 60s). Uses in-memory sliding buckets locally and exposes
 * an async Redis-compatible interface (`checkRateLimitAsync`) for multi-instance deployments
 * when `REDIS_URL` (Upstash/REST or Redis) is configured.
 */
export function checkRateLimit(
  key: string,
  maxRequests: number,
  windowMs: number,
  meta?: RateLimitOptions
): {
  allowed: boolean;
  retryAfterSeconds: number;
  remaining: number;
} {
  if (process.env.DISABLE_RATE_LIMIT === "true") {
    return { allowed: true, retryAfterSeconds: 0, remaining: maxRequests };
  }

  const now = Date.now();
  const cutoff = now - windowMs;
  const entry = buckets.get(key) || { timestamps: [], violations: [] };
  entry.timestamps = entry.timestamps.filter((t) => t > cutoff);
  entry.violations = entry.violations.filter((t) => t > now - 60_000);

  if (entry.timestamps.length >= maxRequests) {
    entry.violations.push(now);
    const oldest = entry.timestamps[0] ?? now;
    const retryAfterSeconds = Math.max(1, Math.ceil((oldest + windowMs - now) / 1000));
    buckets.set(key, entry);

    if (meta?.ip) {
      const floodThreshold = meta.floodThreshold ?? 5;
      const isFlood = entry.violations.length >= floodThreshold;
      emitSecurityEvent({
        type: isFlood ? "ddos_flood" : "rate_limit_exceeded",
        severity: isFlood ? "critical" : "medium",
        ip: meta.ip,
        userId: meta.userId ?? null,
        method: meta.method ?? null,
        path: meta.path ?? null,
        matchedRule: isFlood ? "sustained_api_flood" : `rate_limit:${key.split(":")[0]}`,
        payloadExcerpt: `Limit ${maxRequests}/${Math.round(windowMs / 1000)}s exceeded (${entry.violations.length} violations/60s)`,
      });
    }

    return { allowed: false, retryAfterSeconds, remaining: 0 };
  }

  entry.timestamps.push(now);
  buckets.set(key, entry);

  // Bounded map cleanup to avoid unbounded memory growth under IP-spray attacks
  if (buckets.size > 10_000) {
    const firstKey = buckets.keys().next().value;
    if (firstKey) buckets.delete(firstKey);
  }

  return {
    allowed: true,
    retryAfterSeconds: 0,
    remaining: Math.max(0, maxRequests - entry.timestamps.length),
  };
}

/**
 * Optional distributed Redis REST rate-limit check (Upstash Redis REST compatible)
 * with automatic fallback to local sliding-window limiter.
 */
export async function checkRateLimitAsync(
  key: string,
  maxRequests: number,
  windowMs: number,
  meta?: RateLimitOptions
): Promise<{ allowed: boolean; retryAfterSeconds: number; remaining: number }> {
  const restUrl = (
    process.env.UPSTASH_REDIS_REST_URL ||
    process.env.KV_REST_API_URL ||
    ""
  ).trim();
  const restToken = (
    process.env.UPSTASH_REDIS_REST_TOKEN ||
    process.env.KV_REST_API_TOKEN ||
    ""
  ).trim();
  if (restUrl && restToken && process.env.DISABLE_RATE_LIMIT !== "true") {
    try {
      const ttlSec = Math.max(1, Math.ceil(windowMs / 1000));
      const redisKey = `qfl:rl:${key}`;
      const res = await fetch(`${restUrl.replace(/\/+$/, "")}/pipeline`, {
        method: "POST",
        headers: {
          Authorization: `Bearer ${restToken}`,
          "Content-Type": "application/json",
        },
        body: JSON.stringify([
          ["INCR", redisKey],
          ["EXPIRE", redisKey, ttlSec, "NX"],
        ]),
        signal: AbortSignal.timeout(1500),
      });
      if (res.ok) {
        const data = (await res.json()) as Array<{ result?: number }>;
        const count = Number(data?.[0]?.result ?? 0);
        if (count > maxRequests) {
          if (meta?.ip) {
            emitSecurityEvent({
              type: count >= maxRequests * 3 ? "ddos_flood" : "rate_limit_exceeded",
              severity: count >= maxRequests * 3 ? "critical" : "medium",
              ip: meta.ip,
              userId: meta.userId ?? null,
              method: meta.method ?? null,
              path: meta.path ?? null,
              matchedRule: "redis_rate_limit",
              payloadExcerpt: `Distributed limit ${maxRequests}/${ttlSec}s exceeded (count=${count})`,
            });
          }
          return { allowed: false, retryAfterSeconds: ttlSec, remaining: 0 };
        }
        return { allowed: true, retryAfterSeconds: 0, remaining: Math.max(0, maxRequests - count) };
      }
    } catch {
      // Fail over cleanly to local sliding window
    }
  }
  return checkRateLimit(key, maxRequests, windowMs, meta);
}

export function resetRateLimits(): void {
  buckets.clear();
}
