/**
 * Import public-domain featured cards into the local featured_releases table.
 * Usage:
 *   node import-featured.js
 *   node import-featured.js --limit 50
 *
 * The full import keeps recordings from 1925 and earlier, the US public-domain
 * cutoff as of 2026. Cards store a listen page only.
 */
import fs from "fs";
import path from "path";
import dotenv from "dotenv";
import { pool } from "./db.js";
import {
  cardFromArchive,
  cardFromJukebox,
  cardFromLocItem,
  catalogKey,
  sourceIdFromUrl
} from "./featured.js";

dotenv.config();

const UA = "DabzAudioHub/1.0 (featured public-domain import)";
const PACKAGE_META = "https://data.labs.loc.gov/jukebox/metadata.json";
const JUKEBOX_DIRS = (process.env.JUKEBOX_PAGES_DIR || "/tmp/pd-catalog/jukebox-date,/tmp/pd-catalog/jukebox-years")
  .split(",")
  .map((value) => value.trim())
  .filter(Boolean);
const ARCHIVE_JSONL = process.env.ARCHIVE_CATALOG || "/tmp/pd-catalog/archive/items.jsonl";

function argLimit() {
  const index = process.argv.indexOf("--limit");
  if (index < 0) return 0;
  const value = Number(process.argv[index + 1]);
  return Number.isFinite(value) ? Math.max(Math.floor(value), 1) : 0;
}

async function getJson(url) {
  const res = await fetch(url, { headers: { "User-Agent": UA, Accept: "application/json" } });
  if (!res.ok) throw new Error(`Could not read ${url} (${res.status})`);
  return res.json();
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
  await pool.query(`CREATE TABLE IF NOT EXISTS featured_views (
    featured_id BIGINT NOT NULL REFERENCES featured_releases(id) ON DELETE CASCADE,
    client_key TEXT NOT NULL,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    PRIMARY KEY (featured_id, client_key)
  )`);
}

function readJsonFile(file) {
  const text = fs.readFileSync(file, "utf8");
  const start = text.indexOf("{") >= 0 && text.trim().startsWith("[") === false
    ? text.indexOf("{")
    : text.indexOf("[");
  const end = Math.max(text.lastIndexOf("}"), text.lastIndexOf("]"));
  return JSON.parse(text.slice(start, end + 1));
}

function loadJukeboxPages() {
  const records = [];
  let pages = 0;
  for (const dir of JUKEBOX_DIRS) {
    if (!fs.existsSync(dir)) continue;
    const files = [];
    const walk = (folder) => {
      for (const name of fs.readdirSync(folder)) {
        const full = path.join(folder, name);
        if (fs.statSync(full).isDirectory()) walk(full);
        else if (name.endsWith(".json")) files.push(full);
      }
    };
    walk(dir);
    files.sort();
    pages += files.length;
    for (const file of files) {
      const data = readJsonFile(file);
      const rows = Array.isArray(data?.results) ? data.results : [];
      records.push(...rows);
    }
  }
  return { records, pages };
}

function loadArchiveItems() {
  if (!fs.existsSync(ARCHIVE_JSONL)) return [];
  return fs.readFileSync(ARCHIVE_JSONL, "utf8")
    .split("\n")
    .map((line) => line.trim())
    .filter(Boolean)
    .map((line) => JSON.parse(line));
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
      card.audio_url,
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
       audio_url = COALESCE(EXCLUDED.audio_url, featured_releases.audio_url),
       license = EXCLUDED.license,
       genre = EXCLUDED.genre`,
    params
  );
}

async function main() {
  const limit = argLimit();
  await ensureSchema();

  const packageRecords = await getJson(PACKAGE_META);
  const jukebox = loadJukeboxPages();
  const collectionRecords = jukebox.records;
  if (jukebox.pages) {
    console.log(`Jukebox JSON files present: ${jukebox.pages}`);
  }
  const archiveRecords = loadArchiveItems();
  const collectionById = new Map();
  for (const record of collectionRecords) {
    const sourceId = sourceIdFromUrl(record.id || record.url);
    if (sourceId) collectionById.set(sourceId, record);
  }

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

  for (const record of packageRecords) {
    if (limit && cards.length >= limit) break;
    const sourceId = sourceIdFromUrl(record.Id || record.Url);
    const collection = collectionById.get(sourceId);
    if ((!record.Preview_url || !record.Preview_url.length) && collection?.image_url) {
      record.Preview_url = collection.image_url;
    }
    take(cardFromJukebox(record));
  }

  if (!limit || cards.length < limit) {
    for (const record of collectionRecords) {
      if (limit && cards.length >= limit) break;
      take(cardFromLocItem(record));
    }
  }

  if (!limit || cards.length < limit) {
    for (const record of archiveRecords) {
      if (limit && cards.length >= limit) break;
      take(cardFromArchive(record));
    }
  }

  const batchSize = 100;
  for (let i = 0; i < cards.length; i += batchSize) {
    await upsertCards(cards.slice(i, i + batchSize));
    if ((i + batchSize) % 1000 === 0 || i + batchSize >= cards.length) {
      console.log(`Stored ${Math.min(i + batchSize, cards.length)}/${cards.length}`);
    }
  }

  const { rows } = await pool.query(
    `SELECT source, COUNT(*)::int AS n,
            MIN(year) AS min_year,
            MAX(year) AS max_year
     FROM featured_releases
     GROUP BY source
     ORDER BY source`
  );
  const total = rows.reduce((sum, row) => sum + row.n, 0);
  console.log(`Prepared ${cards.length} cards. Skipped ${skipped}.`);
  console.log(`Jukebox collection files: ${jukebox.pages}, ${collectionRecords.length} records.`);
  console.log(`Archive catalog rows: ${archiveRecords.length}.`);
  for (const row of rows) {
    console.log(`${row.source}: ${row.n} (${row.min_year}-${row.max_year})`);
  }
  console.log(`Catalog now has ${total}.`);
  await pool.end();
}

main().catch(async (err) => {
  console.error(err.message || err);
  try { await pool.end(); } catch { /* already closed */ }
  process.exit(1);
});
