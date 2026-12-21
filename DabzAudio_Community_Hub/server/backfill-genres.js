/**
 * Fill featured_releases.genre and artist album card genres from public DSP metadata.
 * Local catalog only.
 *
 * Usage:
 *   node backfill-genres.js
 */
import fs from "fs";
import dotenv from "dotenv";
import { pool } from "./db.js";
import { genreFromApple, genreFromDeezerAlbum, genreOrOther } from "./genres.js";

dotenv.config();

const UA = "DabzAudioHub/1.0 (featured genre backfill; localhost)";
const albumCache = new Map();
const WORKERS = 1;

function log(line) {
  fs.writeSync(1, `${line}\n`);
}

function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

async function getJson(url) {
  let lastError = null;
  for (let attempt = 1; attempt <= 6; attempt += 1) {
    try {
      const res = await fetch(url, {
        headers: { "User-Agent": UA, Accept: "application/json" },
        signal: AbortSignal.timeout(20000)
      });
      if (res.status === 429 || res.status >= 500) {
        throw new Error(`Could not read ${url} (${res.status})`);
      }
      if (!res.ok) throw new Error(`Could not read ${url} (${res.status})`);
      const data = await res.json();
      if (data?.error) throw new Error(data.error.message || `Deezer error for ${url}`);
      await sleep(120);
      return data;
    } catch (err) {
      lastError = err;
      const quota = /quota/i.test(String(err.message || err));
      await sleep(quota ? 4000 * attempt : 400 * attempt);
    }
  }
  throw lastError;
}

async function deezerAlbumGenre(albumId) {
  const key = String(albumId || "");
  if (!key) return "Other";
  if (albumCache.has(key)) return albumCache.get(key);
  const pending = getJson(`https://api.deezer.com/album/${key}`).then((album) => genreFromDeezerAlbum(album));
  albumCache.set(key, pending);
  try {
    return await pending;
  } catch (err) {
    albumCache.delete(key);
    throw err;
  }
}

async function mapPool(items, limit, worker) {
  let index = 0;
  async function run() {
    while (index < items.length) {
      const current = index;
      index += 1;
      await worker(items[current], current);
    }
  }
  await Promise.all(Array.from({ length: Math.min(limit, items.length) }, run));
}

async function deezerTrackGenre(trackId) {
  const track = await getJson(`https://api.deezer.com/track/${trackId}`);
  return deezerAlbumGenre(track?.album?.id);
}

async function appleTrackGenre(trackId) {
  const data = await getJson(`https://itunes.apple.com/lookup?id=${trackId}`);
  const row = (data.results || []).find((item) => String(item.trackId) === String(trackId)) || data.results?.[0];
  return genreFromApple(row?.primaryGenreName);
}

function deezerTrackId(url) {
  const match = String(url || "").match(/deezer\.com\/(?:[a-z]{2}\/)?(?:track|album)\/(\d+)/i);
  return match ? match[1] : "";
}

async function artistCardGenre(card) {
  const links = Array.isArray(card?.links) ? card.links : [];
  const deezer = links.find((link) => link.key === "deezer");
  if (deezer) {
    const albumMatch = String(deezer.url || "").match(/album\/(\d+)/i);
    if (albumMatch) return deezerAlbumGenre(albumMatch[1]);
    const trackId = deezerTrackId(deezer.url);
    if (trackId) return deezerTrackGenre(trackId);
  }
  const apple = links.find((link) => link.key === "apple");
  const appleId = String(apple?.url || "").match(/[?&]i=(\d+)/);
  if (appleId) return appleTrackGenre(appleId[1]);
  return "Other";
}

async function main() {
  await pool.query("ALTER TABLE featured_releases ADD COLUMN IF NOT EXISTS genre TEXT NOT NULL DEFAULT 'Other'");

  const featured = await pool.query(
    `SELECT id, source, source_id, listen_url, genre
     FROM featured_releases
     ORDER BY id`
  );
  let updated = 0;
  let seen = 0;
  await mapPool(featured.rows, WORKERS, async (row) => {
    if (row.genre && row.genre !== "Other") {
      seen += 1;
      if (seen % 50 === 0) log(`Featured ${seen}/${featured.rows.length} kept ${row.genre}`);
      return;
    }
    let genre = "Other";
    try {
      if (row.source === "deezer") genre = await deezerTrackGenre(row.source_id);
      else if (row.source === "apple") genre = await appleTrackGenre(row.source_id);
    } catch (err) {
      log(`Skip ${row.source}:${row.source_id} ${err.message || err}`);
      genre = genreOrOther(row.genre);
    }
    if (genre !== row.genre) {
      await pool.query("UPDATE featured_releases SET genre = $1 WHERE id = $2", [genre, row.id]);
      updated += 1;
    }
    seen += 1;
    if (seen % 50 === 0) log(`Featured ${seen}/${featured.rows.length} ${genre} albums cached ${albumCache.size}`);
  });

  const posts = await pool.query("SELECT id, card FROM posts WHERE card IS NOT NULL");
  for (const row of posts.rows) {
    const card = row.card && typeof row.card === "object" ? row.card : {};
    if (card.genre) continue;
    const genre = await artistCardGenre(card);
    await pool.query(
      "UPDATE posts SET card = jsonb_set(card, '{genre}', to_jsonb($1::text), true) WHERE id = $2",
      [genre, row.id]
    );
    log(`Artist card ${row.id} ${genre}`);
  }

  const counts = await pool.query(
    `SELECT genre, COUNT(*)::int AS n
     FROM featured_releases
     GROUP BY genre
     ORDER BY n DESC, genre`
  );
  log(`Updated ${updated} featured cards.`);
  for (const row of counts.rows) log(`${row.genre}\t${row.n}`);
  await pool.end();
}

main().catch(async (err) => {
  console.error(err);
  try { await pool.end(); } catch { /* ignore */ }
  process.exit(1);
});
