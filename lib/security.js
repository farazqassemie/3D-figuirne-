// Browser security headers and simple per-visitor rate limits.
// No extra packages: everything here is a few lines of plain Express.

// Content Security Policy: the pages may only load code from our own site and
// the pinned 3D viewer (unpkg + Google's 3D decoders). Pages can't be framed
// (clickjacking), and forms can't post anywhere else.
const CSP = [
  "default-src 'self'",
  "script-src 'self' 'unsafe-inline' 'wasm-unsafe-eval' https://unpkg.com https://www.gstatic.com",
  "style-src 'self' 'unsafe-inline'",
  "img-src 'self' data: blob:",
  "font-src 'self' data:",
  "connect-src 'self' blob: data: https://unpkg.com https://www.gstatic.com",
  "worker-src 'self' blob:",
  "media-src 'self' blob:",
  "object-src 'none'",
  "base-uri 'self'",
  "form-action 'self'",
  "frame-ancestors 'none'",
].join('; ');

export function securityHeaders(req, res, next) {
  res.setHeader('Content-Security-Policy', CSP);
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('X-Frame-Options', 'DENY');
  // Private links carry secret tokens in the address; never leak them to other
  // sites (Square, the 3D viewer's CDN) through the Referer header.
  res.setHeader('Referrer-Policy', 'no-referrer');
  res.setHeader('Permissions-Policy', 'camera=(), microphone=(), geolocation=(), payment=(), usb=()');
  res.setHeader('Cross-Origin-Opener-Policy', 'same-origin');
  if (req.secure) res.setHeader('Strict-Transport-Security', 'max-age=31536000; includeSubDomains');
  // API answers can contain private data: never store them in shared caches.
  if (req.path.startsWith('/api/') || req.path.startsWith('/files/')) {
    res.setHeader('Cache-Control', 'no-store');
  }
  next();
}

// Fixed-window counter per (bucket, IP). In memory — fine for one instance.
const hits = new Map();
export function rateLimit(bucket, max, windowMs) {
  return (req, res, next) => {
    const key = bucket + '|' + (req.ip || 'unknown');
    const t = Date.now();
    let h = hits.get(key);
    if (!h || t > h.reset) {
      h = { count: 0, reset: t + windowMs };
      hits.set(key, h);
    }
    h.count += 1;
    if (h.count > max) {
      res.setHeader('Retry-After', Math.ceil((h.reset - t) / 1000));
      return res.status(429).json({ error: 'Too many requests. Please wait a few minutes and try again.' });
    }
    next();
  };
}
setInterval(() => {
  const t = Date.now();
  for (const [k, h] of hits) if (t > h.reset) hits.delete(k);
}, 10 * 60 * 1000).unref();
