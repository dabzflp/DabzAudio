import { pool } from "./db.js";
import { requireAuth } from "./auth.js";
import { rateLimit } from "./rate-limit.js";

export const ANALYTICS_PRODUCTS = new Set(["site", "lyric_book", "hub", "key_scan"]);
export const ANALYTICS_EVENTS = new Set([
  "page_view",
  "click",
  "key_scan",
  "playback_play",
  "listen",
  "create_account",
  "tool_open"
]);
export const ANALYTICS_RANGES = new Set(["7d", "30d", "all"]);

const VISITOR_KEY_RE = /^[a-zA-Z0-9_-]{8,80}$/;
const PATH_RE = /^\/[a-zA-Z0-9/_\-.]*$/;

const ANALYTICS_ORIGINS = new Set([
  "https://dabzaudio.com",
  "https://www.dabzaudio.com",
  "https://dabzflp.com",
  "https://www.dabzflp.com",
  "https://dabzaudio.netlify.app",
  "https://community-hub-production-ee48.up.railway.app",
  "https://dabzaudio-production-7fd4.up.railway.app",
  "https://key-scan-service-production.up.railway.app",
  "http://localhost:3000",
  "http://127.0.0.1:3000",
  "http://localhost:4000",
  "http://127.0.0.1:4000"
]);

export function isAnalyticsOrigin(origin) {
  if (!origin) return true;
  if (ANALYTICS_ORIGINS.has(origin)) return true;
  try {
    const parsed = new URL(origin);
    return parsed.hostname === "localhost" || parsed.hostname === "127.0.0.1";
  } catch {
    return false;
  }
}

function adminEmails() {
  return new Set(
    String(process.env.CREATOR_ACCESS_ADMIN_EMAILS || "")
      .split(",")
      .map((email) => email.trim().toLowerCase())
      .filter(Boolean)
  );
}

function requireAnalyticsAdmin(req, res, next) {
  const allowedEmails = adminEmails();
  if (!allowedEmails.size) {
    return res.status(503).json({ error: "Creator Access administration is not configured." });
  }
  if (!allowedEmails.has(String(req.user?.email || "").toLowerCase())) {
    return res.status(403).json({ error: "You are not allowed to manage Creator Access." });
  }
  next();
}

export function normalizeAnalyticsEvent(body = {}) {
  const product = String(body.product || "").trim();
  const eventName = String(body.event || body.event_name || "").trim();
  const visitorKey = String(body.visitor || body.visitor_key || "").trim();
  let path = String(body.path || "/").trim().slice(0, 200);
  if (!path.startsWith("/")) path = `/${path}`;
  path = path.split("?")[0].split("#")[0] || "/";
  if (!ANALYTICS_PRODUCTS.has(product)) return { error: "Unknown product." };
  if (!ANALYTICS_EVENTS.has(eventName)) return { error: "Unknown event." };
  if (!VISITOR_KEY_RE.test(visitorKey)) return { error: "A valid visitor key is required." };
  if (!PATH_RE.test(path)) path = "/";
  return { product, eventName, path, visitorKey };
}

export function analyticsRange(value) {
  const range = ANALYTICS_RANGES.has(value) ? value : "30d";
  if (range === "7d") return { range, days: 7, startSql: "NOW() - INTERVAL '7 days'" };
  if (range === "all") return { range, days: null, startSql: null };
  return { range: "30d", days: 30, startSql: "NOW() - INTERVAL '30 days'" };
}

function rangeClause(column, window) {
  return window.startSql ? `${column} >= ${window.startSql}` : "TRUE";
}

function missingRelation(error) {
  return error?.code === "42P01" || error?.code === "42703";
}

async function countOrZero(sql, params = []) {
  try {
    const { rows } = await pool.query(sql, params);
    return Number(rows[0]?.count || 0);
  } catch (error) {
    if (missingRelation(error)) return 0;
    throw error;
  }
}

async function rowsOrEmpty(sql, params = []) {
  try {
    const { rows } = await pool.query(sql, params);
    return rows;
  } catch (error) {
    if (missingRelation(error)) return [];
    throw error;
  }
}

function dayKey(value) {
  return new Date(value).toISOString().slice(0, 10);
}

function emptySeries(days) {
  const points = [];
  const end = new Date();
  end.setUTCHours(0, 0, 0, 0);
  for (let i = days - 1; i >= 0; i -= 1) {
    const day = new Date(end);
    day.setUTCDate(end.getUTCDate() - i);
    points.push({ day: day.toISOString().slice(0, 10), value: 0 });
  }
  return points;
}

function fillSeries(days, rows, valueKey = "count") {
  const map = new Map(rows.map((row) => [dayKey(row.day), Number(row[valueKey] || 0)]));
  return emptySeries(days).map((point) => ({ day: point.day, value: map.get(point.day) || 0 }));
}

async function seriesDays(window) {
  if (window.days) return window.days;
  const rows = await rowsOrEmpty(
    `SELECT LEAST(120, GREATEST(7, CEIL(EXTRACT(EPOCH FROM (NOW() - MIN(created_at))) / 86400)))::int AS days
       FROM lb_users`
  );
  return Number(rows[0]?.days || 30);
}

export async function loadAnalyticsSummary(rangeValue) {
  const window = analyticsRange(rangeValue);
  const days = await seriesDays(window);
  const userWhere = rangeClause("created_at", window);
  const seenWhere = rangeClause("last_seen_at", window);
  const eventWhere = rangeClause("created_at", window);

  const [
    totalUsers,
    newUsers,
    activeUsers,
    pageViews,
    namedClicks,
    hubLikes,
    hubViews,
    featuredViews,
    playbackPlays,
    inviteClicks,
    updateClicks
  ] = await Promise.all([
    countOrZero("SELECT COUNT(*)::int AS count FROM lb_users"),
    countOrZero(`SELECT COUNT(*)::int AS count FROM lb_users WHERE ${userWhere}`),
    countOrZero(`SELECT COUNT(DISTINCT user_id)::int AS count FROM lb_login_fingerprints WHERE ${seenWhere}`),
    countOrZero(`SELECT COUNT(*)::int AS count FROM lb_analytics_events WHERE event_name = 'page_view' AND ${eventWhere}`),
    countOrZero(`SELECT COUNT(*)::int AS count FROM lb_analytics_events WHERE event_name IN ('click', 'listen', 'create_account', 'tool_open') AND ${eventWhere}`),
    countOrZero(`SELECT COUNT(*)::int AS count FROM post_likes WHERE ${rangeClause("created_at", window)}`),
    countOrZero(`SELECT COUNT(*)::int AS count FROM post_views WHERE ${rangeClause("created_at", window)}`),
    countOrZero(`SELECT COUNT(*)::int AS count FROM featured_views WHERE ${rangeClause("created_at", window)}`),
    window.range === "all"
      ? countOrZero("SELECT COALESCE(SUM(play_count), 0)::int AS count FROM lb_playback_tracks")
      : countOrZero(`SELECT COUNT(*)::int AS count FROM lb_analytics_events WHERE event_name = 'playback_play' AND ${eventWhere}`),
    countOrZero(`SELECT COUNT(*)::int AS count FROM lb_creator_access_email_events WHERE event_type = 'email.clicked' AND ${rangeClause("occurred_at", window)}`),
    countOrZero(`SELECT COUNT(*)::int AS count FROM lb_marketing_email_events WHERE event_type = 'email.clicked' AND ${rangeClause("occurred_at", window)}`)
  ]);

  const clicks = namedClicks + hubLikes + hubViews + featuredViews + inviteClicks + updateClicks + playbackPlays;

  const [
    newUserRows,
    activeUserRows,
    pageViewRows,
    lyrics,
    playbackReleases,
    vocalTakes,
    aiRequests,
    hubPosts,
    albumCards,
    comments,
    keyScans
  ] = await Promise.all([
    rowsOrEmpty(`SELECT date_trunc('day', created_at) AS day, COUNT(*)::int AS count FROM lb_users WHERE created_at >= NOW() - ($1 * INTERVAL '1 day') GROUP BY 1`, [days]),
    rowsOrEmpty(`SELECT date_trunc('day', last_seen_at) AS day, COUNT(DISTINCT user_id)::int AS count FROM lb_login_fingerprints WHERE last_seen_at >= NOW() - ($1 * INTERVAL '1 day') GROUP BY 1`, [days]),
    rowsOrEmpty(`SELECT date_trunc('day', created_at) AS day, product, COUNT(*)::int AS count FROM lb_analytics_events WHERE event_name = 'page_view' AND created_at >= NOW() - ($1 * INTERVAL '1 day') GROUP BY 1, 2`, [days]),
    countOrZero(`SELECT COUNT(*)::int AS count FROM lb_lyrics WHERE ${rangeClause("created_at", window)}`),
    countOrZero(`SELECT COUNT(*)::int AS count FROM lb_playback_releases WHERE ${rangeClause("created_at", window)}`),
    countOrZero(`SELECT COUNT(*)::int AS count FROM lb_vocal_generations WHERE ${rangeClause("created_at", window)}`),
    countOrZero(`SELECT COUNT(*)::int AS count FROM lb_ai_requests WHERE ${rangeClause("created_at", window)}`),
    countOrZero(`SELECT COUNT(*)::int AS count FROM posts WHERE type = 'forum' AND card IS NULL AND ${rangeClause("created_at", window)}`),
    countOrZero(`SELECT COUNT(*)::int AS count FROM posts WHERE card IS NOT NULL AND ${rangeClause("created_at", window)}`),
    countOrZero(`SELECT COUNT(*)::int AS count FROM comments WHERE ${rangeClause("created_at", window)}`),
    countOrZero(`SELECT COUNT(*)::int AS count FROM lb_analytics_events WHERE event_name = 'key_scan' AND ${eventWhere}`)
  ]);

  const pageViewsByProduct = {
    site: emptySeries(days),
    lyric_book: emptySeries(days),
    hub: emptySeries(days),
    key_scan: emptySeries(days)
  };
  for (const row of pageViewRows) {
    const series = pageViewsByProduct[row.product];
    if (!series) continue;
    const key = dayKey(row.day);
    const point = series.find((item) => item.day === key);
    if (point) point.value = Number(row.count || 0);
  }

  return {
    range: window.range,
    days,
    cards: {
      totalUsers,
      newUsers,
      activeUsers,
      pageViews,
      clicks
    },
    users: {
      newUsers: fillSeries(days, newUserRows),
      activeUsers: fillSeries(days, activeUserRows)
    },
    pageViews: pageViewsByProduct,
    actions: [
      { key: "lyrics", label: "Lyrics saved", value: lyrics },
      { key: "playback", label: "Playback releases", value: playbackReleases },
      { key: "vocal", label: "Vocal Engine takes", value: vocalTakes },
      { key: "ai", label: "AI requests", value: aiRequests },
      { key: "hub_posts", label: "Hub posts", value: hubPosts },
      { key: "album_cards", label: "Album cards", value: albumCards },
      { key: "comments", label: "Hub comments", value: comments },
      { key: "key_scans", label: "Key Scan runs", value: keyScans }
    ],
    clickBreakdown: [
      { key: "hub_likes", label: "Hub likes", value: hubLikes },
      { key: "hub_views", label: "Hub card views", value: hubViews + featuredViews },
      { key: "playback_plays", label: "Playback plays", value: playbackPlays },
      { key: "invite_clicks", label: "Invitation clicks", value: inviteClicks },
      { key: "update_clicks", label: "Update clicks", value: updateClicks },
      { key: "page_clicks", label: "Page clicks", value: namedClicks }
    ]
  };
}

export function registerAnalyticsRoutes(app) {
  app.post(
    "/api/analytics/event",
    rateLimit({ windowMs: 10 * 60 * 1000, max: 240 }),
    async (req, res) => {
      const event = normalizeAnalyticsEvent(req.body);
      if (event.error) return res.status(400).json({ error: event.error });
      try {
        await pool.query(
          `INSERT INTO lb_analytics_events (product, event_name, path, visitor_key)
           VALUES ($1, $2, $3, $4)`,
          [event.product, event.eventName, event.path, event.visitorKey]
        );
        res.status(204).end();
      } catch (error) {
        console.error("Analytics event store failed:", error.message);
        res.status(500).json({ error: "Could not record this activity." });
      }
    }
  );

  app.get(
    "/api/admin/creator-access/analytics",
    requireAuth,
    requireAnalyticsAdmin,
    async (req, res) => {
      try {
        const summary = await loadAnalyticsSummary(String(req.query.range || "30d"));
        res.json(summary);
      } catch (error) {
        console.error("Analytics summary failed:", error.message);
        res.status(500).json({ error: "Could not load DabzAudio analytics." });
      }
    }
  );
}
