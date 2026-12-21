/**
 * DabzAudio Community Hub - Backend API (Node + Express)
 * Change: BLOG POSTS ARE ADMIN-ONLY.
 *
 * How admin-only works:
 * - Set an env var: ADMIN_TOKEN=some-long-secret
 * - When creating a blog post, client must send header: x-admin-token: <ADMIN_TOKEN>
 * - Forum posts do NOT require admin token
 *
 * Users can still comment on blog posts (and forum posts) without admin token.
 */

import express from "express";
import cors from "cors";
import dotenv from "dotenv";
import path from "path";
import { fileURLToPath } from "url";
import { pool, connectWithRetry } from "./db.js";
import {
  clipText,
  hubCorsOrigin,
  safeImageUrl,
  securityHeaders
} from "./security.js";
import { v2 as cloudinary } from "cloudinary";
import { startAutoposter, runAutopostNow } from "./autoposter.js";
import { httpsImageUrl, normalizeAlbumCard, normalizeListenLinks } from "./album-card.js";
import { toFeaturedPost } from "./featured.js";
import { normalizeGenre } from "./genres.js";
import { confirmAlbumLinks, listenFailureMessage } from "./listen-verify.js";
import {
  coverContentHash,
  duplicateAlbumMessage,
  findDuplicateAlbumCard
} from "./duplicate-guard.js";

dotenv.config();

process.on("unhandledRejection", (err) => {
  console.error("❌ UnhandledRejection", err);
});
process.on("uncaughtException", (err) => {
  console.error("❌ UncaughtException", err);
});

// Configure Cloudinary (optional for image uploads)
cloudinary.config({
  cloud_name: process.env.CLOUDINARY_CLOUD_NAME,
  api_key: process.env.CLOUDINARY_API_KEY,
  api_secret: process.env.CLOUDINARY_API_SECRET
});

const app = express();
app.disable("x-powered-by");
if (process.env.NODE_ENV === "production" || process.env.RAILWAY_ENVIRONMENT) app.set("trust proxy", 1);
app.use(securityHeaders);
app.use(cors({ origin: hubCorsOrigin() }));
// Increase body size to allow base64 image uploads (default ~100kb is too small)
app.use(express.json({ limit: "10mb" }));

// Serve static frontend
const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
app.use(express.static(path.join(__dirname, "..", "public")));

app.get("/api/health", (req, res) => {
  res.json({ ok: true, time: new Date().toISOString() });
});

function featuredId(value) {
  const id = Number(value);
  return Number.isInteger(id) && id > 0 ? id : 0;
}

app.get("/api/featured", async (req, res) => {
  try {
    const limit = Math.min(parseInt(req.query.limit || "10", 10), 50);
    const offset = Math.max(parseInt(req.query.offset || "0", 10), 0);
    const search = String(req.query.q || "").trim().slice(0, 80);
    const seed = String(req.query.seed || "").replace(/[^a-zA-Z0-9]/g, "").slice(0, 40);
    const where = [];
    const params = [];
    let i = 1;
    if (search) {
      const pattern = `%${search.replace(/\\/g, "\\\\").replace(/[%_]/g, "\\$&")}%`;
      where.push(`(title ILIKE $${i} OR artist ILIKE $${i})`);
      params.push(pattern);
      i += 1;
    }
    const whereSql = where.length ? `WHERE ${where.join(" AND ")}` : "";
    let orderSql = "created_at DESC, id DESC";
    if (seed && !search) {
      params.push(seed);
      orderSql = `md5(id::text || $${i})`;
      i += 1;
    }
    params.push(limit, offset);
    const { rows } = await pool.query(
      `SELECT * FROM featured_releases
       ${whereSql}
       ORDER BY ${orderSql}
       LIMIT $${i} OFFSET $${i + 1}`,
      params
    );
    res.json(rows.map(toFeaturedPost));
  } catch (err) {
    console.error(err);
    res.status(500).json({ error: "Server error listing featured cards" });
  }
});

app.get("/api/featured/:id", async (req, res) => {
  try {
    const id = featuredId(req.params.id);
    if (!id) return res.status(400).json({ error: "Card not found" });
    const { rows } = await pool.query("SELECT * FROM featured_releases WHERE id = $1", [id]);
    if (!rows[0]) return res.status(404).json({ error: "Card not found" });
    res.json(toFeaturedPost(rows[0]));
  } catch (err) {
    console.error(err);
    res.status(500).json({ error: "Server error getting featured card" });
  }
});

app.post("/api/featured/:id/view", async (req, res) => {
  try {
    const id = featuredId(req.params.id);
    const key = viewerKey(req.body?.client_key);
    if (!id || !key) return res.status(400).json({ error: "A valid card is required." });
    const inserted = await pool.query(
      `INSERT INTO featured_views (featured_id, client_key)
       SELECT $1::bigint, $2::text
       WHERE EXISTS (SELECT 1 FROM featured_releases WHERE id = $1::bigint)
       ON CONFLICT (featured_id, client_key)
       DO UPDATE SET created_at = NOW()
       WHERE featured_views.created_at < NOW() - INTERVAL '30 minutes'
       RETURNING featured_id`,
      [id, key]
    );
    if (!inserted.rows.length && !(await pool.query("SELECT 1 FROM featured_releases WHERE id = $1", [id])).rows.length) {
      return res.status(404).json({ error: "Card not found" });
    }
    if (inserted.rows.length) {
      await pool.query("UPDATE featured_releases SET views = views + 1 WHERE id = $1", [id]);
    }
    const { rows } = await pool.query("SELECT views FROM featured_releases WHERE id = $1", [id]);
    res.json({ views: rows[0] ? rows[0].views : 0 });
  } catch (err) {
    console.error(err);
    res.status(500).json({ error: "Could not record this view." });
  }
});

// Lightweight token check used by the admin gate in the frontend.
app.post("/api/admin/verify", (req, res) => {
  if (limited(`admin:${req.ip || "unknown"}`, 8, 15 * 60 * 1000)) {
    return res.status(429).json({ ok: false, error: "Too many admin checks from this network. Try again later." });
  }
  if (!requireAdminForBlog(req)) {
    return res.status(403).json({ ok: false, error: "Invalid admin token" });
  }
  return res.json({ ok: true });
});

function requireAdminForBlog(req) {
  const token = req.headers["x-admin-token"];
  const admin = process.env.ADMIN_TOKEN;
  return admin && token && token === admin;
}

/**
 * CREATE POST
 * type: "forum" or "blog"
 * BLOG posts require x-admin-token header
 */
app.post("/api/posts", async (req, res) => {
  try {
    const type = req.body?.type;
    const category = clipText(req.body?.category || "General", 40) || "General";
    const title = String(req.body?.title || "").trim();
    const content = String(req.body?.content || "").trim();
    const author = clipText(req.body?.author || "Anonymous", 80) || "Anonymous";
    let image_url = req.body?.image_url ?? null;

    if (!type || !title || !content) {
      return res.status(400).json({ error: "Missing required fields: type, title, content" });
    }
    if (title.length > 200) return res.status(400).json({ error: "The title must be 200 characters or fewer." });
    if (content.length > 5000) return res.status(400).json({ error: "The post must be 5000 characters or fewer." });
    if (type !== "forum" && type !== "blog") {
      return res.status(400).json({ error: "type must be 'forum' or 'blog'" });
    }

    // NEW: Blog is admin-only
    if (type === "blog" && !requireAdminForBlog(req)) {
      return res.status(403).json({ error: "Blog publishing is admin-only." });
    }

    let card = null;
    try {
      card = normalizeAlbumCard(req.body?.card);
    } catch (error) {
      return res.status(error.status || 400).json({ error: error.message });
    }
    if (card && type !== "forum") {
      return res.status(400).json({ error: "Album cards belong on the forum." });
    }
    if (card) {
      if (String(title).length > 140) return res.status(400).json({ error: "The release title must be 140 characters or fewer." });
      if (String(content).length > 800) return res.status(400).json({ error: "The release note must be 800 characters or fewer." });
      if (!String(author).trim() || String(author).trim().toLowerCase() === "anonymous") {
        return res.status(400).json({ error: "Enter the artist name." });
      }
      const cover = httpsImageUrl(image_url);
      if (!cover) return res.status(400).json({ error: "Add a cover image URL that starts with https." });
      image_url = cover;
      if (limited(`album:${req.ip || "unknown"}`, 15, 60 * 60 * 1000)) {
        return res.status(429).json({ error: "Too many album cards from this network. Try again later." });
      }
      const checked = await confirmAlbumLinks(card);
      if (!checked.links.length) {
        return res.status(400).json({ error: listenFailureMessage(checked.failed) });
      }
      card = { ...card, links: checked.links };
      const { rows: existingCards } = await pool.query(
        "SELECT id, title, card FROM posts WHERE type = 'forum' AND card IS NOT NULL"
      );
      const duplicate = findDuplicateAlbumCard(existingCards, checked.links);
      if (duplicate) {
        return res.status(409).json({
          error: duplicateAlbumMessage(duplicate),
          existing_id: duplicate.id
        });
      }
    } else {
      if (image_url) {
        const safe = safeImageUrl(image_url);
        if (!safe) return res.status(400).json({ error: "Use an https image URL." });
        image_url = safe;
      } else {
        image_url = null;
      }
      if (type === "forum" && limited(`forum:${req.ip || "unknown"}`, 12, 60 * 60 * 1000)) {
        return res.status(429).json({ error: "Too many forum posts from this network. Try again later." });
      }
    }

    const q = `
      INSERT INTO posts (type, category, title, content, author, image_url, card)
      VALUES ($1,$2,$3,$4,$5,$6,$7)
      RETURNING *
    `;
    const { rows } = await pool.query(q, [type, category, title, content, author, image_url, card]);
    res.json(publicPost(rows[0]));
  } catch (err) {
    console.error(err);
    res.status(500).json({ error: "Server error creating post" });
  }
});

function viewerKey(value) {
  const key = String(value || "").trim();
  return /^[a-zA-Z0-9_-]{8,80}$/.test(key) ? key : "";
}

function displayName(value) {
  const name = String(value || "").replace(/[\u0000-\u001f]/g, "").trim().slice(0, 80);
  return name || "Anonymous";
}

function publicPost(row) {
  if (!row) return row;
  return { ...row, image_url: safeImageUrl(row.image_url) };
}

function postId(value) {
  const id = Number(value);
  return Number.isInteger(id) && id > 0 ? id : 0;
}

function postsSelect(viewerOk, viewerIndex) {
  const liked = viewerOk
    ? `EXISTS (SELECT 1 FROM post_likes lk WHERE lk.post_id = p.id AND lk.client_key = $${viewerIndex})`
    : "FALSE";
  const likeAuthor = viewerOk
    ? `(SELECT lk.author FROM post_likes lk WHERE lk.post_id = p.id AND lk.client_key = $${viewerIndex} LIMIT 1)`
    : "NULL";
  return `p.*,
    COALESCE((SELECT COUNT(*) FROM post_likes lk WHERE lk.post_id = p.id), 0)::int AS likes,
    ${liked} AS liked,
    ${likeAuthor} AS like_author`;
}

function likePattern(search) {
  return `%${search.replace(/\\/g, "\\\\").replace(/[%_]/g, "\\$&")}%`;
}

async function listAlbumFeed({ search, seed, viewer, limit, offset, genre }) {
  const params = [];
  let i = 1;
  const postWhere = ["p.type = 'forum'", "p.card IS NOT NULL"];
  const featuredWhere = [];
  if (search) {
    postWhere.push(`(p.title ILIKE $${i} OR p.author ILIKE $${i})`);
    featuredWhere.push(`(title ILIKE $${i} OR artist ILIKE $${i})`);
    params.push(likePattern(search));
    i += 1;
  }
  if (genre) {
    postWhere.push(`COALESCE(NULLIF(p.card->>'genre', ''), 'Other') = $${i}`);
    featuredWhere.push(`COALESCE(NULLIF(f.genre, ''), 'Other') = $${i}`);
    params.push(genre);
    i += 1;
  }
  const featuredWhereSql = featuredWhere.length ? `WHERE ${featuredWhere.join(" AND ")}` : "";
  let orderSql = "views DESC, created_at DESC, source ASC, id DESC";
  if (seed && !search) {
    params.push(seed);
    orderSql = `md5(source || ':' || id::text || $${i})`;
    i += 1;
  }
  const limitIndex = i;
  params.push(limit, offset);
  const keys = await pool.query(
    `SELECT source, id FROM (
       SELECT 'post'::text AS source, p.id, p.created_at,
              COALESCE(p.views, 0) AS views,
              COALESCE(NULLIF(p.card->>'genre', ''), 'Other') AS genre
       FROM posts p
       WHERE ${postWhere.join(" AND ")}
       UNION ALL
       SELECT 'featured'::text, f.id, f.created_at,
              COALESCE(f.views, 0) AS views,
              COALESCE(NULLIF(f.genre, ''), 'Other') AS genre
       FROM featured_releases f
       ${featuredWhereSql}
     ) album_items
     ORDER BY ${orderSql}
     LIMIT $${limitIndex} OFFSET $${limitIndex + 1}`,
    params
  );

  const postIds = keys.rows.filter((row) => row.source === "post").map((row) => Number(row.id));
  const featuredIds = keys.rows.filter((row) => row.source === "featured").map((row) => Number(row.id));
  const postsById = new Map();
  if (postIds.length) {
    const postParams = [postIds];
    const viewerOk = Boolean(viewer);
    if (viewerOk) postParams.push(viewer);
    const { rows } = await pool.query(
      `SELECT ${postsSelect(viewerOk, 2)} FROM posts p WHERE p.id = ANY($1::bigint[])`,
      postParams
    );
    for (const row of rows) postsById.set(Number(row.id), row);
  }
  const featuredById = new Map();
  if (featuredIds.length) {
    const { rows } = await pool.query(
      "SELECT * FROM featured_releases WHERE id = ANY($1::bigint[])",
      [featuredIds]
    );
    for (const row of rows) featuredById.set(Number(row.id), toFeaturedPost(row));
  }
  return keys.rows.map((row) => {
    const id = Number(row.id);
    return row.source === "featured" ? featuredById.get(id) : postsById.get(id);
  }).filter(Boolean);
}

/**
 * LIST POSTS (paged)
 */
app.get("/api/posts", async (req, res) => {
  try {
    const type = req.query.type || "";
    const category = req.query.category || "";
    const limit = Math.min(parseInt(req.query.limit || "10", 10), 50);
    const offset = Math.max(parseInt(req.query.offset || "0", 10), 0);

    const where = [];
    const params = [];
    let i = 1;

    if (type) {
      if (type !== "forum" && type !== "blog") return res.status(400).json({ error: "Invalid type" });
      where.push(`type = $${i++}`);
      params.push(type);
    }
    if (category) {
      where.push(`category = $${i++}`);
      params.push(category);
    }
    const cardFilter = String(req.query.card || "");
    const search = String(req.query.q || "").trim().slice(0, 80);
    const viewer = viewerKey(req.query.viewer);
    const seed = String(req.query.seed || "").replace(/[^a-zA-Z0-9]/g, "").slice(0, 40);
    const genre = normalizeGenre(req.query.genre);
    if (cardFilter === "1" && (!type || type === "forum")) {
      const rows = await listAlbumFeed({ search, seed, viewer, limit, offset, genre });
      return res.json(rows.map(publicPost));
    }
    if (cardFilter === "1") where.push("card IS NOT NULL");
    else if (cardFilter === "0") where.push("card IS NULL");
    if (search) {
      where.push(`(title ILIKE $${i} OR author ILIKE $${i})`);
      params.push(likePattern(search));
      i++;
    }

    const whereSql = where.length ? `WHERE ${where.join(" AND ")}` : "";
    const viewerOk = Boolean(viewer);
    if (viewerOk) params.push(viewer);
    const randomOrder = cardFilter === "1" && seed && !search;
    let next = viewerOk ? i + 1 : i;
    let orderSql = "p.created_at DESC";
    if (randomOrder) {
      params.push(seed);
      orderSql = `md5(p.id::text || $${next})`;
      next += 1;
    }
    const q = `
      SELECT ${postsSelect(viewerOk, i)}
      FROM posts p
      ${whereSql}
      ORDER BY ${orderSql}
      LIMIT $${next} OFFSET $${next + 1}
    `;
    params.push(limit, offset);

    const { rows } = await pool.query(q, params);
    res.json(rows.map(publicPost));
  } catch (err) {
    console.error(err);
    res.status(500).json({ error: "Server error listing posts" });
  }
});

app.get("/api/posts/:id", async (req, res) => {
  try {
    const id = postId(req.params.id);
    if (!id) return res.status(400).json({ error: "Post not found" });
    const viewer = viewerKey(req.query.viewer);
    const params = [id];
    if (viewer) params.push(viewer);
    const { rows } = await pool.query(
      `SELECT ${postsSelect(Boolean(viewer), 2)} FROM posts p WHERE p.id = $1`,
      params
    );
    if (!rows[0]) return res.status(404).json({ error: "Post not found" });
    res.json(publicPost(rows[0]));
  } catch (err) {
    console.error(err);
    res.status(500).json({ error: "Server error getting post" });
  }
});

app.post("/api/posts/:id/view", async (req, res) => {
  try {
    const id = postId(req.params.id);
    const key = viewerKey(req.body?.client_key);
    if (!id || !key) return res.status(400).json({ error: "A valid card is required." });
    const inserted = await pool.query(
      `INSERT INTO post_views (post_id, client_key)
       SELECT $1::bigint, $2::text
       WHERE EXISTS (SELECT 1 FROM posts WHERE id = $1::bigint)
       ON CONFLICT (post_id, client_key)
       DO UPDATE SET created_at = NOW()
       WHERE post_views.created_at < NOW() - INTERVAL '30 minutes'
       RETURNING post_id`,
      [id, key]
    );
    if (!inserted.rows.length && !(await pool.query("SELECT 1 FROM posts WHERE id = $1", [id])).rows.length) {
      return res.status(404).json({ error: "Post not found" });
    }
    if (inserted.rows.length) {
      await pool.query("UPDATE posts SET views = views + 1 WHERE id = $1", [id]);
    }
    const { rows } = await pool.query("SELECT views FROM posts WHERE id = $1", [id]);
    res.json({ views: rows[0] ? rows[0].views : 0 });
  } catch (err) {
    console.error(err);
    res.status(500).json({ error: "Could not record this view." });
  }
});

app.post("/api/posts/:id/like", async (req, res) => {
  try {
    const id = postId(req.params.id);
    const key = viewerKey(req.body?.client_key);
    if (!id || !key) return res.status(400).json({ error: "A valid card is required." });
    const exists = await pool.query("SELECT 1 FROM posts WHERE id = $1", [id]);
    if (!exists.rows.length) return res.status(404).json({ error: "Post not found" });
    const current = await pool.query(
      "SELECT author FROM post_likes WHERE post_id = $1 AND client_key = $2",
      [id, key]
    );
    if (current.rows.length) {
      await pool.query("DELETE FROM post_likes WHERE post_id = $1 AND client_key = $2", [id, key]);
    } else {
      await pool.query(
        "INSERT INTO post_likes (post_id, client_key, author) VALUES ($1, $2, $3)",
        [id, key, displayName(req.body?.author)]
      );
    }
    const { rows } = await pool.query(
      `SELECT
         (SELECT COUNT(*)::int FROM post_likes WHERE post_id = $1) AS likes,
         EXISTS (SELECT 1 FROM post_likes WHERE post_id = $1 AND client_key = $2) AS liked,
         (SELECT author FROM post_likes WHERE post_id = $1 AND client_key = $2) AS like_author`,
      [id, key]
    );
    const row = rows[0] || { likes: 0, liked: false, like_author: null };
    res.json({ likes: row.likes || 0, liked: Boolean(row.liked), like_author: row.like_author || null });
  } catch (err) {
    console.error(err);
    res.status(500).json({ error: "Could not update this like." });
  }
});

/**
 * ADD COMMENT (allowed for everyone)
 */
app.post("/api/comments", async (req, res) => {
  try {
    const { post_id } = req.body;
    const content = String(req.body?.content || "").trim();
    const author = displayName(req.body?.author);
    if (!post_id || !content) return res.status(400).json({ error: "Missing post_id or content" });
    if (content.length > 2000) return res.status(400).json({ error: "The comment must be 2000 characters or fewer." });
    if (limited(`comment:${req.ip || "unknown"}`, 40, 10 * 60 * 1000)) {
      return res.status(429).json({ error: "Too many comments from this network. Try again later." });
    }
    const parentId = req.body?.parent_id ? postId(req.body.parent_id) : null;
    if (req.body?.parent_id && !parentId) return res.status(400).json({ error: "That reply could not be found." });
    if (parentId) {
      const parent = await pool.query("SELECT post_id FROM comments WHERE id = $1", [parentId]);
      if (!parent.rows[0] || String(parent.rows[0].post_id) !== String(post_id)) {
        return res.status(400).json({ error: "Replies stay on the same card." });
      }
    }

    const q = `
      INSERT INTO comments (post_id, content, author, parent_id)
      VALUES ($1,$2,$3,$4)
      RETURNING *
    `;
    const { rows } = await pool.query(q, [post_id, String(content).trim(), author, parentId]);
    res.json(rows[0]);
  } catch (err) {
    console.error(err);
    res.status(500).json({ error: "Server error creating comment" });
  }
});

const rateHits = new Map();
function limited(key, max, windowMs) {
  const now = Date.now();
  const row = rateHits.get(key);
  if (!row || now - row.start > windowMs) {
    rateHits.set(key, { start: now, count: 1 });
    return false;
  }
  row.count += 1;
  return row.count > max;
}

function imageDataUrl(value) {
  if (typeof value !== "string") return null;
  const trimmed = value.trim();
  if (trimmed.length > 8 * 1024 * 1024) return null;
  if (!/^data:image\/(png|jpe?g|webp|gif|heic|heif);base64,[a-z0-9+/=\s]+$/i.test(trimmed)) return null;
  return trimmed;
}

async function uploadToCloudinary(image, folder) {
  if (!cloudinary.config().cloud_name) {
    const error = new Error("Image upload is not configured.");
    error.status = 503;
    throw error;
  }
  return cloudinary.uploader.upload(image, {
    folder,
    resource_type: "image",
    transformation: [{ width: 1600, height: 1600, crop: "limit" }, { quality: "auto", fetch_format: "auto" }]
  });
}

// Check album-card listen links before posting. The post route still rechecks.
app.post("/api/forum/listen-check", async (req, res) => {
  try {
    if (limited(`listen:${req.ip || "unknown"}`, 40, 10 * 60 * 1000)) {
      return res.status(429).json({ error: "Too many listen-link checks from this network. Try again later." });
    }
    let links = [];
    try {
      links = normalizeListenLinks(req.body?.links || {});
    } catch (error) {
      return res.status(error.status || 400).json({ error: error.message });
    }
    const checked = await confirmAlbumLinks({ links });
    return res.json({
      ok: checked.links.length > 0,
      links: checked.links,
      failed: checked.failed,
      results: checked.results.map((result) => ({
        key: result.key,
        ok: result.ok,
        error: result.error || ""
      }))
    });
  } catch (err) {
    console.error("Listen check error", err);
    res.status(500).json({ error: "Could not check the listen links." });
  }
});

// Cover upload for forum album cards. Blog images stay on the admin upload route.
app.post("/api/forum/cover", async (req, res) => {
  try {
    const image = imageDataUrl(req.body?.image_base64);
    if (!image) return res.status(400).json({ error: "Choose a JPEG, PNG, WebP, or HEIC image." });
    const hash = coverContentHash(image);
    if (hash) {
      const found = await pool.query("SELECT url FROM forum_covers WHERE content_hash = $1", [hash]);
      if (found.rows[0]?.url) return res.json({ url: found.rows[0].url, reused: true });
    }
    if (limited(`cover:${req.ip || "unknown"}`, 10, 60 * 60 * 1000)) {
      return res.status(429).json({ error: "Too many cover uploads from this network. Try again later." });
    }
    const result = await uploadToCloudinary(image, "dabzaudio/forum-covers");
    if (hash) {
      await pool.query(
        `INSERT INTO forum_covers (content_hash, url) VALUES ($1, $2)
         ON CONFLICT (content_hash) DO NOTHING`,
        [hash, result.secure_url]
      );
      const stored = await pool.query("SELECT url FROM forum_covers WHERE content_hash = $1", [hash]);
      const url = stored.rows[0]?.url || result.secure_url;
      return res.json({ url, reused: url !== result.secure_url });
    }
    return res.json({ url: result.secure_url });
  } catch (err) {
    console.error("Forum cover upload error", err);
    const status = err.status || 500;
    res.status(status).json({ error: status === 503 ? err.message : "Cover upload failed." });
  }
});

// Admin-only image upload to Cloudinary
app.post("/api/upload", async (req, res) => {
  try {
    if (!requireAdminForBlog(req)) {
      return res.status(403).json({ error: "Admin token required" });
    }

    const image = imageDataUrl(req.body?.image_base64);
    if (!image) return res.status(400).json({ error: "Choose a JPEG, PNG, WebP, or HEIC image." });

    const result = await uploadToCloudinary(image, "dabzaudio");

    return res.json({ url: result.secure_url });
  } catch (err) {
    console.error("Upload error", err);
    const status = err.status || 500;
    res.status(status).json({ error: status === 503 ? err.message : "Upload failed" });
  }
});

app.get("/api/comments", async (req, res) => {
  try {
    const postId = req.query.post_id;
    if (!postId) return res.status(400).json({ error: "post_id is required" });

    const { rows } = await pool.query(
      "SELECT * FROM comments WHERE post_id = $1 ORDER BY created_at ASC",
      [postId]
    );
    res.json(rows);
  } catch (err) {
    console.error(err);
    res.status(500).json({ error: "Server error listing comments" });
  }
});

// Manual autoposter trigger (admin-only) to force a single post now.
app.post("/api/autoposter/trigger", async (req, res) => {
  try {
    if (!requireAdminForBlog(req)) {
      return res.status(403).json({ error: "Admin token required" });
    }
    const result = await runAutopostNow({ force: true });
    if (!result) return res.status(429).json({ error: "Skipped due to recent autopost" });
    res.json({ ok: true, post: result });
  } catch (err) {
    console.error("Autoposter trigger error", err);
    res.status(500).json({ error: "Failed to trigger autoposter" });
  }
});

app.get("*", (req, res) => {
  res.sendFile(path.join(__dirname, "..", "public", "index.html"));
});

const PORT = process.env.PORT || 3000;
app.listen(PORT, () => console.log("✅ DabzAudio Community Hub running on port", PORT));

if (process.env.AUTPOSTER_ENABLED === "true") {
  startAutoposter().catch((err) => console.error("Autoposter failed to start", err));
}

// Quick DB connectivity check on boot (won't crash app if it fails)
(async () => {
  console.log("DB URL present:", !!process.env.DATABASE_URL);
  const ok = await connectWithRetry(10);
  if (!ok) {
    console.error("❌ DB connection failed after retries");
    return;
  }
  try {
    await pool.query("ALTER TABLE posts ADD COLUMN IF NOT EXISTS card JSONB");
    await pool.query("ALTER TABLE posts ADD COLUMN IF NOT EXISTS views INTEGER NOT NULL DEFAULT 0");
    await pool.query("ALTER TABLE comments ADD COLUMN IF NOT EXISTS parent_id BIGINT REFERENCES comments(id) ON DELETE CASCADE");
    await pool.query(`CREATE TABLE IF NOT EXISTS post_views (
      post_id BIGINT NOT NULL REFERENCES posts(id) ON DELETE CASCADE,
      client_key TEXT NOT NULL,
      created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
      PRIMARY KEY (post_id, client_key)
    )`);
    await pool.query(`CREATE TABLE IF NOT EXISTS post_likes (
      post_id BIGINT NOT NULL REFERENCES posts(id) ON DELETE CASCADE,
      client_key TEXT NOT NULL,
      author TEXT NOT NULL DEFAULT 'Anonymous',
      created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
      PRIMARY KEY (post_id, client_key)
    )`);
    await pool.query(`CREATE TABLE IF NOT EXISTS forum_covers (
      content_hash TEXT PRIMARY KEY,
      url TEXT NOT NULL,
      created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
    )`);
    await pool.query(`CREATE TABLE IF NOT EXISTS featured_releases (
      id BIGSERIAL PRIMARY KEY,
      source TEXT NOT NULL,
      source_id TEXT NOT NULL,
      title TEXT NOT NULL,
      artist TEXT NOT NULL,
      year INTEGER,
      kind TEXT NOT NULL DEFAULT 'single',
      note TEXT NOT NULL DEFAULT '',
      cover_url TEXT NOT NULL,
      listen_url TEXT NOT NULL,
      audio_url TEXT,
      license TEXT NOT NULL DEFAULT 'Public domain',
      genre TEXT NOT NULL DEFAULT 'Other',
      views INTEGER NOT NULL DEFAULT 0,
      created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
      UNIQUE (source, source_id)
    )`);
    await pool.query("ALTER TABLE featured_releases ADD COLUMN IF NOT EXISTS genre TEXT NOT NULL DEFAULT 'Other'");
    await pool.query(`CREATE TABLE IF NOT EXISTS featured_views (
      featured_id BIGINT NOT NULL REFERENCES featured_releases(id) ON DELETE CASCADE,
      client_key TEXT NOT NULL,
      created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
      PRIMARY KEY (featured_id, client_key)
    )`);
  } catch (err) {
    console.error("Album card column check failed:", err.message);
  }
})();
