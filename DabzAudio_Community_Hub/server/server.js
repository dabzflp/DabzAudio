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
import { v2 as cloudinary } from "cloudinary";
import { startAutoposter, runAutopostNow } from "./autoposter.js";
import { httpsImageUrl, normalizeAlbumCard } from "./album-card.js";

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
app.use(cors());
// Increase body size to allow base64 image uploads (default ~100kb is too small)
app.use(express.json({ limit: "10mb" }));

// Serve static frontend
const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
app.use(express.static(path.join(__dirname, "..", "public")));

app.get("/api/health", (req, res) => {
  res.json({ ok: true, time: new Date().toISOString() });
});

// Lightweight token check used by the admin gate in the frontend.
app.post("/api/admin/verify", (req, res) => {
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
    const { type, category = "General", title, content, author = "Anonymous" } = req.body;
    let image_url = req.body?.image_url ?? null;

    if (!type || !title || !content) {
      return res.status(400).json({ error: "Missing required fields: type, title, content" });
    }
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
    }

    const q = `
      INSERT INTO posts (type, category, title, content, author, image_url, card)
      VALUES ($1,$2,$3,$4,$5,$6,$7)
      RETURNING *
    `;
    const { rows } = await pool.query(q, [type, category, title, content, author, image_url, card]);
    res.json(rows[0]);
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
    if (cardFilter === "1") where.push("card IS NOT NULL");
    else if (cardFilter === "0") where.push("card IS NULL");
    const search = String(req.query.q || "").trim().slice(0, 80);
    if (search) {
      const pattern = `%${search.replace(/\\/g, "\\\\").replace(/[%_]/g, "\\$&")}%`;
      where.push(`(title ILIKE $${i} OR author ILIKE $${i})`);
      params.push(pattern);
      i++;
    }

    const whereSql = where.length ? `WHERE ${where.join(" AND ")}` : "";
    const viewer = viewerKey(req.query.viewer);
    const viewerOk = Boolean(viewer);
    if (viewerOk) params.push(viewer);
    const seed = String(req.query.seed || "").replace(/[^a-zA-Z0-9]/g, "").slice(0, 40);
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
    res.json(rows);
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
    res.json(rows[0]);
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
    const { post_id, content } = req.body;
    const author = displayName(req.body?.author);
    if (!post_id || !String(content || "").trim()) return res.status(400).json({ error: "Missing post_id or content" });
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

// Cover upload for forum album cards. Blog images stay on the admin upload route.
app.post("/api/forum/cover", async (req, res) => {
  try {
    if (limited(`cover:${req.ip || "unknown"}`, 10, 60 * 60 * 1000)) {
      return res.status(429).json({ error: "Too many cover uploads from this network. Try again later." });
    }
    const image = imageDataUrl(req.body?.image_base64);
    if (!image) return res.status(400).json({ error: "Choose a JPEG, PNG, WebP, or HEIC image." });
    const result = await uploadToCloudinary(image, "dabzaudio/forum-covers");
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
  } catch (err) {
    console.error("Album card column check failed:", err.message);
  }
})();
