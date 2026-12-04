import {
  getHeaderValue,
  sendJson,
  type ServerHttpRequest,
  type ServerHttpResponse,
} from './httpHelpers.js';

interface LimitConfig {
  windowMs: number;
  max: number;
}

const MINUTE_MS = 60 * 1000;

/**
 * Per-IP limits for expensive AI endpoints. These are best-effort: on
 * serverless hosts each instance keeps its own counters, so the effective
 * limit scales with the number of warm instances. They still stop accidental
 * retry loops and casual abuse without blocking the anonymous demo.
 */
const ROUTE_LIMITS: Record<string, LimitConfig> = {
  diagnose: { windowMs: MINUTE_MS, max: 6 },
  chat: { windowMs: MINUTE_MS, max: 20 },
  transcribe: { windowMs: MINUTE_MS, max: 10 },
  tts: { windowMs: MINUTE_MS, max: 20 },
  'live-token': { windowMs: MINUTE_MS, max: 6 },
  'field-conditions': { windowMs: MINUTE_MS, max: 30 },
  'market-prices': { windowMs: MINUTE_MS, max: 30 },
};

const GLOBAL_AI_LIMIT: LimitConfig = { windowMs: MINUTE_MS, max: 40 };
const STALE_AFTER_MS = 5 * MINUTE_MS;

const buckets = new Map<string, number[]>();
let lastSweep = 0;

function clientIp(req: ServerHttpRequest): string {
  const forwarded = getHeaderValue(req, 'x-forwarded-for');
  if (forwarded) {
    const first = forwarded.split(',')[0]?.trim();
    if (first) return first;
  }
  const realIp = getHeaderValue(req, 'x-real-ip').trim();
  if (realIp) return realIp;
  return req.socket?.remoteAddress || 'unknown';
}

function sweep(now: number): void {
  if (now - lastSweep < MINUTE_MS && buckets.size < 2000) return;
  lastSweep = now;
  for (const [key, hits] of buckets) {
    const last = hits[hits.length - 1];
    if (last === undefined || last < now - STALE_AFTER_MS) {
      buckets.delete(key);
    }
  }
}

interface LimitResult {
  allowed: boolean;
  remaining: number;
  retryAfterSec: number;
}

function take(key: string, config: LimitConfig, now: number): LimitResult {
  let hits = buckets.get(key);
  if (!hits) {
    hits = [];
    buckets.set(key, hits);
  }

  const cutoff = now - config.windowMs;
  let stale = 0;
  while (stale < hits.length && hits[stale] <= cutoff) stale++;
  if (stale > 0) hits.splice(0, stale);

  if (hits.length >= config.max) {
    const retryAfterSec = Math.max(1, Math.ceil((hits[0] + config.windowMs - now) / 1000));
    return { allowed: false, remaining: 0, retryAfterSec };
  }

  hits.push(now);
  return { allowed: true, remaining: config.max - hits.length, retryAfterSec: 0 };
}

/**
 * Applies the per-route and global per-IP limits for an AI endpoint.
 * Returns true when the request may proceed; otherwise it writes a 429.
 */
export function enforceRateLimit(
  req: ServerHttpRequest,
  res: ServerHttpResponse,
  route: string
): boolean {
  if (process.env.RATE_LIMIT_DISABLED === '1') return true;

  const config = ROUTE_LIMITS[route];
  if (!config) return true;

  const ip = clientIp(req);
  const now = Date.now();
  sweep(now);

  const routeResult = take(`${route}:${ip}`, config, now);
  const globalResult = take(`global:${ip}`, GLOBAL_AI_LIMIT, now);
  const denied = !routeResult.allowed ? routeResult : !globalResult.allowed ? globalResult : null;

  if (denied) {
    res.setHeader('Retry-After', String(denied.retryAfterSec));
    sendJson(res, 429, {
      error: 'Too many requests. Please wait a moment and try again.',
      code: 'RATE_LIMITED',
      retryAfter: denied.retryAfterSec,
    });
    return false;
  }

  res.setHeader('X-RateLimit-Remaining', String(Math.min(routeResult.remaining, globalResult.remaining)));
  return true;
}
