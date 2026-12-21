export const LYRIC_BOOK_CSP = [
  "default-src 'self'",
  "script-src 'self' 'unsafe-inline' https://js.stripe.com https://connect-js.stripe.com https://js.paystack.co https://cdnjs.cloudflare.com",
  "style-src 'self' 'unsafe-inline' https://fonts.googleapis.com",
  "font-src 'self' https://fonts.gstatic.com data:",
  "img-src 'self' https: data: blob:",
  "media-src 'self' blob: https:",
  "connect-src 'self' http://localhost:3000 http://127.0.0.1:3000 http://localhost:4000 http://127.0.0.1:4000 https://dabzaudio-production-7fd4.up.railway.app https://dabzflp.com https://www.dabzflp.com https://api.stripe.com https://api.paystack.co https://api.datamuse.com https://res.cloudinary.com",
  "frame-src 'self' https://js.stripe.com https://hooks.stripe.com https://checkout.stripe.com https://connect-js.stripe.com https://js.paystack.co",
  "worker-src 'self' blob:",
  "object-src 'none'",
  "base-uri 'self'",
  "form-action 'self' https://checkout.stripe.com https://checkout.paystack.com",
  "frame-ancestors 'none'"
].join("; ");

export function lyricBookSecurityHeaders(_req, res, next) {
  res.setHeader("Content-Security-Policy", LYRIC_BOOK_CSP);
  res.setHeader("X-Frame-Options", "DENY");
  res.setHeader("X-Content-Type-Options", "nosniff");
  res.setHeader("Referrer-Policy", "strict-origin-when-cross-origin");
  next();
}
