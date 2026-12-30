type Bucket = { count: number; resetAt: number };

const buckets = new Map<string, Bucket>();
let lastSweep = 0;

export type RateLimitResult = { allowed: boolean; remaining: number; retryAfterSeconds: number };

/**
 * Fixed-window limiter kept in process memory. Good for a single node;
 * run several nodes behind a proxy-level limiter as well.
 */
export function rateLimit(key: string, options: { limit: number; windowMs: number }): RateLimitResult {
  const now = Date.now();
  if (now - lastSweep > 60_000) {
    lastSweep = now;
    for (const [k, b] of buckets) if (b.resetAt <= now) buckets.delete(k);
  }
  let bucket = buckets.get(key);
  if (!bucket || bucket.resetAt <= now) {
    bucket = { count: 0, resetAt: now + options.windowMs };
    buckets.set(key, bucket);
  }
  bucket.count += 1;
  const allowed = bucket.count <= options.limit;
  return {
    allowed,
    remaining: Math.max(0, options.limit - bucket.count),
    retryAfterSeconds: allowed ? 0 : Math.ceil((bucket.resetAt - now) / 1000),
  };
}

export function tooManyRequests(result: RateLimitResult): Response {
  return Response.json(
    { error: "rate_limited", message: "Too many requests. Try again shortly." },
    { status: 429, headers: { "Retry-After": String(result.retryAfterSeconds) } },
  );
}

const encoder = new TextEncoder();

async function credentialKey(token: string): Promise<string> {
  const digest = await crypto.subtle.digest("SHA-256", encoder.encode(token));
  return Buffer.from(digest).toString("base64url").slice(0, 22);
}

/**
 * Limits for the data APIs: per client IP for the app's RPC and for public links, and per credential plus
 * per IP for the public REST API. Returns a 429 response when a limit is hit, otherwise null.
 */
export async function limitApiRequest(request: Request, path: string): Promise<Response | null> {
  const ip = request.headers.get("x-octavo-client-ip") ?? "unknown";
  if (path.startsWith("/api/rpc/")) {
    const result = rateLimit(`rpc:ip:${ip}`, { limit: 600, windowMs: 60_000 });
    return result.allowed ? null : tooManyRequests(result);
  }
  if (path.startsWith("/s/")) {
    const result = rateLimit(`share:ip:${ip}`, { limit: 120, windowMs: 60_000 });
    return result.allowed ? null : tooManyRequests(result);
  }
  if (path.startsWith("/api/files/") && new URL(request.url).searchParams.has("share")) {
    const result = rateLimit(`share-file:ip:${ip}`, { limit: 600, windowMs: 60_000 });
    return result.allowed ? null : tooManyRequests(result);
  }
  if (path.startsWith("/api/v1/")) {
    const byIp = rateLimit(`v1:ip:${ip}`, { limit: 600, windowMs: 60_000 });
    if (!byIp.allowed) return tooManyRequests(byIp);
    const auth = request.headers.get("authorization") ?? request.headers.get("x-api-key");
    if (auth) {
      const byCredential = rateLimit(`v1:cred:${await credentialKey(auth)}`, {
        limit: 300,
        windowMs: 60_000,
      });
      if (!byCredential.allowed) return tooManyRequests(byCredential);
    }
  }
  return null;
}
