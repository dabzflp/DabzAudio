const DEFAULT_ORIGINS = [
  "https://dabzaudio.com",
  "https://www.dabzaudio.com",
  "https://dabzflp.com",
  "https://www.dabzflp.com",
  "https://dabzaudio.netlify.app",
  "https://community-hub-production-ee48.up.railway.app",
  "http://localhost:3000",
  "http://127.0.0.1:3000",
  "http://localhost:4000",
  "http://127.0.0.1:4000"
];

export const HUB_CSP = [
  "default-src 'self'",
  "script-src 'self' 'sha256-/dEO1sh9RJm+s7fsu4Y6lZ1cLKCPRSnhQl27Y6V61E8='",
  "style-src 'self' 'unsafe-inline' https://fonts.googleapis.com",
  "img-src 'self' https: data: blob:",
  "font-src 'self' https://fonts.gstatic.com data:",
  "connect-src 'self' http://localhost:4000 http://127.0.0.1:4000 https://dabzaudio.com https://www.dabzaudio.com https://dabzaudio-production-7fd4.up.railway.app",
  "media-src 'self' https:",
  "object-src 'none'",
  "base-uri 'self'",
  "form-action 'self'",
  "frame-ancestors 'none'"
].join("; ");

export function allowedHubOrigins(extra = process.env.HUB_CORS_ORIGIN) {
  const origins = new Set(DEFAULT_ORIGINS);
  String(extra || "")
    .split(",")
    .map((origin) => origin.trim())
    .filter(Boolean)
    .forEach((origin) => origins.add(origin));
  return origins;
}

export function hubCorsOrigin(allowed = allowedHubOrigins()) {
  return (origin, callback) => {
    if (!origin || allowed.has(origin)) return callback(null, true);
    return callback(null, false);
  };
}

export function securityHeaders(_req, res, next) {
  res.setHeader("Content-Security-Policy", HUB_CSP);
  res.setHeader("X-Frame-Options", "DENY");
  res.setHeader("X-Content-Type-Options", "nosniff");
  res.setHeader("Referrer-Policy", "strict-origin-when-cross-origin");
  next();
}

export function safeImageUrl(value) {
  if (value == null || value === "") return null;
  try {
    const url = new URL(String(value).trim());
    if (url.protocol !== "https:" || url.username || url.password) return null;
    if (url.href.length > 500) return null;
    return url.href;
  } catch {
    return null;
  }
}

export function clipText(value, max) {
  return String(value ?? "").trim().slice(0, max);
}
