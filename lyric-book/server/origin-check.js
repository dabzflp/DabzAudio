const SAFE_METHODS = new Set(["GET", "HEAD", "OPTIONS"]);
const WEBHOOK_PATHS = new Set([
  "/api/stripe/webhook",
  "/api/paystack/webhook",
  "/api/resend/webhook",
  "/api/marketing/unsubscribe"
]);
const ANALYTICS_PATHS = new Set(["/api/analytics/event"]);

function requestOrigin(req) {
  const origin = String(req.get?.("origin") || req.headers?.origin || "").trim();
  if (origin) return origin;
  const referer = String(req.get?.("referer") || req.headers?.referer || "").trim();
  if (!referer) return "";
  try {
    return new URL(referer).origin;
  } catch {
    return "";
  }
}

export function createOriginCheck({ isAllowedOrigin, isAnalyticsOrigin, nodeEnv }) {
  return function originCheck(req, res, next) {
    if (SAFE_METHODS.has(req.method) || WEBHOOK_PATHS.has(req.path)) return next();
    const origin = requestOrigin(req);
    if (!origin) return next();
    if (ANALYTICS_PATHS.has(req.path) && typeof isAnalyticsOrigin === "function" && isAnalyticsOrigin(origin)) {
      return next();
    }
    if (isAllowedOrigin(origin)) return next();
    try {
      const parsed = new URL(origin);
      if (parsed.hostname === "localhost" || parsed.hostname === "127.0.0.1") return next();
    } catch {
      /* reject below */
    }
    return res.status(403).json({ error: "This request came from an untrusted site." });
  };
}
