import type { NextRequest } from 'next/server';

interface RateLimitEntry {
  count: number;
  resetAt: number;
}

const DEFAULT_MAX_KEYS = 2000;
const rateStore = new Map<string, RateLimitEntry>();

function pruneExpiredEntries(now: number): void {
  for (const [key, entry] of rateStore.entries()) {
    if (entry.resetAt <= now) {
      rateStore.delete(key);
    }
  }
  if (rateStore.size > DEFAULT_MAX_KEYS) {
    const excess = rateStore.size - DEFAULT_MAX_KEYS;
    let removed = 0;
    for (const key of rateStore.keys()) {
      rateStore.delete(key);
      removed += 1;
      if (removed >= excess) break;
    }
  }
}

export function extractClientIp(req: NextRequest): string {
  const forwardedFor = req.headers.get('x-forwarded-for');
  if (forwardedFor) {
    const first = forwardedFor.split(',')[0]?.trim();
    if (first) return first.slice(0, 64);
  }
  const realIp = req.headers.get('x-real-ip')?.trim();
  if (realIp) return realIp.slice(0, 64);
  return 'unknown';
}

export function checkSlidingWindowRateLimit(params: {
  bucket: string;
  key: string;
  maxRequests: number;
  windowMs: number;
}): {
  allowed: boolean;
  remaining: number;
  retryAfterSeconds: number;
} {
  const now = Date.now();
  if (rateStore.size > 200) {
    pruneExpiredEntries(now);
  }

  const compositeKey = `${params.bucket}:${params.key}`;
  const existing = rateStore.get(compositeKey);

  if (!existing || existing.resetAt <= now) {
    rateStore.set(compositeKey, {
      count: 1,
      resetAt: now + params.windowMs,
    });
    return {
      allowed: true,
      remaining: Math.max(0, params.maxRequests - 1),
      retryAfterSeconds: Math.ceil(params.windowMs / 1000),
    };
  }

  if (existing.count >= params.maxRequests) {
    const retryAfterSeconds = Math.max(1, Math.ceil((existing.resetAt - now) / 1000));
    return {
      allowed: false,
      remaining: 0,
      retryAfterSeconds,
    };
  }

  existing.count += 1;
  return {
    allowed: true,
    remaining: Math.max(0, params.maxRequests - existing.count),
    retryAfterSeconds: Math.max(1, Math.ceil((existing.resetAt - now) / 1000)),
  };
}

export function clearRateLimitStoreForTests(): void {
  rateStore.clear();
}
