/**
 * Import current 2000-2026 songs into the local featured_releases table.
 * Cards store a DSP listen page only.
 *
 * Usage:
 *   node import-current.js
 */
import fs from "fs";
import dotenv from "dotenv";
import { pool } from "./db.js";
import {
  cardFromAppleRss,
  cardFromDeezer,
  catalogKey
} from "./featured.js";

function log(line) {
  fs.writeSync(1, `${line}\n`);
}

dotenv.config();

const UA = "DabzAudioHub/1.0 (featured current-song import; localhost)";
const GENRES = [132, 116, 152, 113, 165, 85, 106, 466, 144, 129, 84, 98, 173, 464, 169, 2, 16, 153, 75];
const PER_YEAR = 40;
const albumCache = new Map();

function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

async function getJson(url) {
  let lastError = null;
  for (let attempt = 1; attempt <= 4; attempt += 1) {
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
      await sleep(400 * attempt);
    }
  }
  throw lastError;
}

async function deezerAlbum(id) {
  const key = String(id || "");
  if (!key) return null;
  if (albumCache.has(key)) return albumCache.get(key);
  const album = await getJson(`https://api.deezer.com/album/${key}`);
  albumCache.set(key, album);
  return album;
}

async function ensureSchema() {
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
}

async function upsertCards(cards) {
  if (!cards.length) return;
  const values = [];
  const params = [];
  let i = 1;
  for (const card of cards) {
    values.push(`($${i++},$${i++},$${i++},$${i++},$${i++},$${i++},$${i++},$${i++},$${i++},$${i++},$${i++},$${i++})`);
    params.push(
      card.source,
      card.source_id,
      card.title,
      card.artist,
      card.year,
      card.kind,
      card.note,
      card.cover_url,
      card.listen_url,
      null,
      card.license,
      card.genre || "Other"
    );
  }
  await pool.query(
    `INSERT INTO featured_releases
      (source, source_id, title, artist, year, kind, note, cover_url, listen_url, audio_url, license, genre)
     VALUES ${values.join(",")}
     ON CONFLICT (source, source_id) DO UPDATE SET
       title = EXCLUDED.title,
       artist = EXCLUDED.artist,
       year = EXCLUDED.year,
       kind = EXCLUDED.kind,
       note = EXCLUDED.note,
       cover_url = EXCLUDED.cover_url,
       listen_url = EXCLUDED.listen_url,
       audio_url = NULL,
       license = EXCLUDED.license,
       genre = EXCLUDED.genre`,
    params
  );
}

async function collectDeezerCharts(take) {
  const urls = [
    "https://api.deezer.com/chart/0/tracks?limit=100",
    ...GENRES.map((id) => `https://api.deezer.com/chart/${id}/tracks?limit=100`)
  ];
  for (const url of urls) {
    const data = await getJson(url);
    for (const track of data.data || []) {
      const album = await deezerAlbum(track.album?.id);
      take(cardFromDeezer(track, album));
    }
    log(`Chart ${url} albums cached ${albumCache.size}`);
  }
}

async function collectDeezerYears(take, yearCounts) {
  for (let year = 2000; year <= 2026; year += 1) {
    let kept = 0;
    for (let index = 0; index < 100 && kept < PER_YEAR; index += 25) {
      const search = await getJson(`https://api.deezer.com/search/album?q=${year}&limit=25&index=${index}`);
      for (const hit of search.data || []) {
        if (kept >= PER_YEAR) break;
        const album = await deezerAlbum(hit.id);
        if (String(album?.release_date || "").slice(0, 4) !== String(year)) continue;
        const tracks = await getJson(`https://api.deezer.com/album/${hit.id}/tracks?limit=12`);
        for (const track of tracks.data || []) {
          if (kept >= PER_YEAR) break;
          if (take(cardFromDeezer(track, album))) kept += 1;
        }
      }
    }
    yearCounts[year] = kept;
    log(`Year ${year}: ${kept} Deezer songs`);
  }
}

async function collectAppleCharts(take) {
  const data = await getJson("https://itunes.apple.com/us/rss/topsongs/limit=100/json");
  for (const entry of data.feed?.entry || []) take(cardFromAppleRss(entry));
}

async function main() {
  await ensureSchema();
  const cards = [];
  const seenIds = new Set();
  const seenKeys = new Set();
  let skipped = 0;

  function take(card) {
    if (!card) {
      skipped += 1;
      return false;
    }
    const idKey = `${card.source}:${card.source_id}`;
    if (seenIds.has(idKey)) return false;
    const key = catalogKey(card);
    if (key && seenKeys.has(key)) {
      skipped += 1;
      return false;
    }
    seenIds.add(idKey);
    if (key) seenKeys.add(key);
    cards.push(card);
    return true;
  }

  const yearCounts = {};
  log("Starting current-song import");
  await collectDeezerCharts(take);
  log(`Deezer charts prepared ${cards.length} songs`);
  await collectDeezerYears(take, yearCounts);
  await collectAppleCharts(take);

  const batchSize = 100;
  for (let i = 0; i < cards.length; i += batchSize) {
    await upsertCards(cards.slice(i, i + batchSize));
    log(`Stored ${Math.min(i + batchSize, cards.length)}/${cards.length}`);
  }

  const { rows } = await pool.query(
    `SELECT source, COUNT(*)::int AS n,
            MIN(year) AS min_year,
            MAX(year) AS max_year
     FROM featured_releases
     GROUP BY source
     ORDER BY source`
  );
  const years = await pool.query(
    `SELECT year, COUNT(*)::int AS n
     FROM featured_releases
     WHERE year BETWEEN 2000 AND 2026
     GROUP BY year
     ORDER BY year`
  );
  const total = rows.reduce((sum, row) => sum + row.n, 0);
  log(`Prepared ${cards.length} current cards. Skipped ${skipped}.`);
  for (const row of rows) {
    log(`${row.source}: ${row.n} (${row.min_year}-${row.max_year})`);
  }
  log(`Current years: ${years.rows.map((row) => `${row.year}:${row.n}`).join(" ")}`);
  log(`Catalog now has ${total}.`);
  await pool.end();
}

main().catch(async (err) => {
  fs.writeSync(2, `${err.message || err}\n`);
  try { await pool.end(); } catch { /* already closed */ }
  process.exit(1);
});
