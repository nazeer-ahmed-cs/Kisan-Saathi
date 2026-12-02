import type { IncomingMessage, ServerResponse } from 'http';

export type ServerHttpRequest = IncomingMessage & {
  body?: unknown;
  query?: Record<string, unknown>;
};

export type ServerHttpResponse = ServerResponse & {
  flushHeaders?: () => void;
};

export class HttpRequestError extends Error {
  statusCode: number;
  constructor(message: string, statusCode = 400) {
    super(message);
    this.statusCode = statusCode;
  }
}

const DEFAULT_MAX_BODY_BYTES = 16 * 1024 * 1024; // 16 MB

export function sendJson(res: ServerHttpResponse, statusCode: number, payload: unknown): void {
  if (res.writableEnded) return;
  res.statusCode = statusCode;
  res.setHeader('Content-Type', 'application/json; charset=utf-8');
  res.end(JSON.stringify(payload));
}

export function ensureMethod(
  req: ServerHttpRequest,
  res: ServerHttpResponse,
  allowedMethods: string[]
): boolean {
  const method = (req.method || 'GET').toUpperCase();
  if (method === 'OPTIONS') {
    res.statusCode = 204;
    res.setHeader('Allow', allowedMethods.join(', '));
    res.end();
    return false;
  }
  if (!allowedMethods.includes(method)) {
    res.setHeader('Allow', allowedMethods.join(', '));
    sendJson(res, 405, { error: `Method ${method} not allowed.` });
    return false;
  }
  return true;
}

export async function readJsonBody<T = Record<string, unknown>>(
  req: ServerHttpRequest,
  maxBytes = DEFAULT_MAX_BODY_BYTES
): Promise<T> {
  if (req.body !== undefined) {
    if (typeof req.body === 'string') {
      const trimmed = req.body.trim();
      if (!trimmed) return {} as T;
      try {
        return JSON.parse(trimmed) as T;
      } catch {
        throw new HttpRequestError('Invalid JSON request body.', 400);
      }
    }
    if (Buffer.isBuffer(req.body)) {
      if (req.body.byteLength > maxBytes) {
        throw new HttpRequestError('Request body is too large.', 413);
      }
      const trimmed = req.body.toString('utf8').trim();
      if (!trimmed) return {} as T;
      try {
        return JSON.parse(trimmed) as T;
      } catch {
        throw new HttpRequestError('Invalid JSON request body.', 400);
      }
    }
    if (typeof req.body === 'object' && req.body !== null) {
      return req.body as T;
    }
  }

  const chunks: Buffer[] = [];
  let totalBytes = 0;

  for await (const chunk of req) {
    const buf = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk);
    totalBytes += buf.byteLength;
    if (totalBytes > maxBytes) {
      throw new HttpRequestError('Request body is too large.', 413);
    }
    chunks.push(buf);
  }

  const raw = Buffer.concat(chunks).toString('utf8').trim();
  if (!raw) {
    return {} as T;
  }
  try {
    return JSON.parse(raw) as T;
  } catch {
    throw new HttpRequestError('Invalid JSON request body.', 400);
  }
}

export function getQueryParams(req: ServerHttpRequest): Record<string, string | undefined> {
  const result: Record<string, string | undefined> = {};

  if (req.query && typeof req.query === 'object') {
    for (const [key, val] of Object.entries(req.query)) {
      if (Array.isArray(val)) {
        result[key] = val[0];
      } else if (typeof val === 'string') {
        result[key] = val;
      }
    }
  }

  try {
    const parsedUrl = new URL(req.url || '/', 'http://localhost');
    parsedUrl.searchParams.forEach((value, key) => {
      if (result[key] === undefined) {
        result[key] = value;
      }
    });
  } catch {
    // Ignore URL parse errors on relative targets
  }

  return result;
}

export function getHeaderValue(req: ServerHttpRequest, name: string): string {
  const target = name.toLowerCase();
  const value = req.headers[target];
  if (Array.isArray(value)) return value.join(', ');
  return typeof value === 'string' ? value : '';
}

export function initSse(res: ServerHttpResponse): void {
  if (res.headersSent || res.writableEnded) return;
  res.statusCode = 200;
  res.setHeader('Content-Type', 'text/event-stream; charset=utf-8');
  res.setHeader('Cache-Control', 'no-cache, no-transform');
  res.setHeader('Connection', 'keep-alive');
  res.setHeader('X-Accel-Buffering', 'no');
  res.flushHeaders?.();
}

export function sendSse(res: ServerHttpResponse, payload: Record<string, unknown>): void {
  if (res.writableEnded) return;
  res.write(`data: ${JSON.stringify(payload)}\n\n`);
}

export function endSse(res: ServerHttpResponse): void {
  if (!res.writableEnded) {
    res.end();
  }
}
