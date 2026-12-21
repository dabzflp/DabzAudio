/**
 * Featured catalog cards. These stay in featured_releases, not forum posts.
 * Public-domain cards cover 1925 and earlier. Current cards cover 2000-2026.
 */

import { genreFromApple, genreFromDeezerAlbum, genreOrOther } from "./genres.js";

const PERFORMER_ROLES = [
  "Musical Group",
  "Vocal Group",
  "Vocalist",
  "Performer",
  "Leader"
];

export function sourceIdFromUrl(raw) {
  const text = String(raw || "").trim();
  const match = text.match(/jukebox-\d+/i);
  return match ? match[0].toLowerCase() : "";
}

export function httpsUrl(raw) {
  try {
    const url = new URL(String(raw || "").trim());
    if (url.protocol === "http:") url.protocol = "https:";
    if (url.protocol !== "https:" || url.username || url.password) return "";
    url.hash = "";
    return url.href;
  } catch {
    return "";
  }
}

export function yearFromDate(raw) {
  const match = String(raw || "").match(/^(\d{4})/);
  if (!match) return null;
  const year = Number(match[1]);
  return year >= 1877 && year <= 1925 ? year : null;
}

export function currentYearFromDate(raw) {
  const match = String(raw || "").match(/^(\d{4})/);
  if (!match) return null;
  const year = Number(match[1]);
  return year >= 2000 && year <= 2026 ? year : null;
}

export function artistFromContributors(contributors) {
  const rows = Array.isArray(contributors) ? contributors : [];
  for (const role of PERFORMER_ROLES) {
    const hit = rows.find((row) => String(row?.Role || "") === role || String(row?.Role || "").startsWith(`${role} `));
    const name = String(hit?.Name || "").trim();
    if (name) return name.slice(0, 140);
  }
  const fallback = rows.find((row) => String(row?.Name || "").trim());
  return String(fallback?.Name || "").trim().slice(0, 140);
}

export function displayArtist(raw) {
  const text = String(raw || "").replace(/\s+/g, " ").trim();
  if (!text) return "";
  if (text !== text.toLowerCase()) return text.slice(0, 140);
  return text.replace(/(^|[\s(/-])(\w)/g, (_, sep, letter) => `${sep}${letter.toUpperCase()}`).slice(0, 140);
}

export function artistFromLocItem(record) {
  const groups = [
    record?.contributor_musical_group,
    record?.contributor_vocalist,
    record?.contributor_primary,
    record?.contributor
  ];
  for (const group of groups) {
    const name = Array.isArray(group) ? String(group[0] || "").trim() : String(group || "").trim();
    if (name) return displayArtist(name);
  }
  return "";
}

export function coverFromPreviews(previews) {
  const urls = (Array.isArray(previews) ? previews : [])
    .map((item) => httpsUrl(String(item || "").split("#")[0]))
    .filter(Boolean);
  return urls.find((url) => url.includes("pct:50"))
    || urls.find((url) => url.includes("pct:100"))
    || urls[0]
    || "";
}

export function jukeboxAudioUrl(filename) {
  const name = String(filename || "").trim();
  if (!/^jukebox-\d+_\d+\.mp3$/i.test(name)) return "";
  return `https://data.labs.loc.gov/jukebox/sample-data/audio/${name}`;
}

export function listenPlatform(raw) {
  try {
    const host = new URL(String(raw || "")).hostname.replace(/^www\./, "").toLowerCase();
    if (host === "loc.gov" || host.endsWith(".loc.gov")) return "loc";
    if (host === "archive.org" || host.endsWith(".archive.org")) return "archive";
    if (host === "commons.wikimedia.org" || host.endsWith(".wikimedia.org")) return "commons";
    if (host === "deezer.com" || host.endsWith(".deezer.com")) return "deezer";
    if (host === "music.apple.com") return "apple";
    if (host === "open.spotify.com" || host === "spotify.link") return "spotify";
    if (host === "music.youtube.com") return "youtubeMusic";
    if (host === "youtube.com" || host === "m.youtube.com" || host === "youtu.be") return "youtube";
  } catch {
    return "";
  }
  return "";
}

export function featuredNote(row) {
  if (row.license && row.license !== "Public domain") {
    const sourceLabel = row.source === "apple"
      ? "Apple Music"
      : row.source === "deezer"
        ? "Deezer"
        : "";
    return [row.year ? String(row.year) : "", sourceLabel].filter(Boolean).join(" · ").slice(0, 800);
  }
  const sourceLabel = row.source === "archive-78rpm"
    ? "Internet Archive"
    : "Library of Congress National Jukebox";
  const parts = [
    row.year ? String(row.year) : "",
    "Public domain",
    row.label || "",
    sourceLabel
  ].filter(Boolean);
  return parts.join(" · ").slice(0, 800);
}

export function catalogKey(card) {
  const title = String(card?.title || "").toLowerCase().replace(/[^a-z0-9]+/g, " ").trim();
  const artist = String(card?.artist || "").toLowerCase().replace(/[^a-z0-9]+/g, " ").trim();
  const year = card?.year ? String(card.year) : "";
  return title && artist && year ? `${title}|${artist}|${year}` : "";
}

export function toFeaturedPost(row) {
  const links = [];
  const listen = httpsUrl(row.listen_url);
  const key = listenPlatform(listen);
  if (listen && key) links.push({ key, url: listen });
  return {
    id: Number(row.id),
    type: "forum",
    featured: true,
    title: row.title,
    author: row.artist,
    content: row.note || featuredNote(row),
    image_url: row.cover_url,
    created_at: row.created_at,
    views: Number(row.views) || 0,
    year: row.year || null,
    card: {
      kind: row.kind || "single",
      featured: true,
      year: row.year || null,
      genre: genreOrOther(row.genre),
      license: row.license || (Number(row.year) >= 2000 ? "Current release" : "Public domain"),
      links
    }
  };
}

function featuredCard(fields) {
  const license = fields.license || "Public domain";
  return {
    source: fields.source,
    source_id: fields.source_id,
    title: fields.title,
    artist: fields.artist,
    year: fields.year,
    kind: "single",
    label: fields.label || "",
    genre: genreOrOther(fields.genre),
    note: featuredNote({ ...fields, license }),
    cover_url: fields.cover_url,
    listen_url: fields.listen_url,
    audio_url: fields.audio_url || null,
    license
  };
}

function coverUrl(raw) {
  const url = httpsUrl(raw);
  return url && url.length <= 500 ? url : "";
}

export function cardFromDeezer(track, album) {
  const sourceId = String(track?.id || "").trim();
  if (!/^\d{1,20}$/.test(sourceId)) return null;
  const title = String(track?.title || "").trim().slice(0, 140);
  const artist = String(track?.artist?.name || album?.artist?.name || "").trim().slice(0, 140);
  const year = currentYearFromDate(track?.release_date || album?.release_date || track?.album?.release_date);
  const cover = coverUrl(album?.cover_xl || track?.album?.cover_xl || album?.cover_big || track?.album?.cover_big);
  const listen = httpsUrl(track?.link || `https://www.deezer.com/track/${sourceId}`);
  if (!title || !artist || !year || !cover || !listen) return null;
  return featuredCard({
    source: "deezer",
    source_id: sourceId,
    title,
    artist,
    year,
    cover_url: cover,
    listen_url: listen,
    license: "Current release",
    genre: genreFromDeezerAlbum(album || track?.album)
  });
}

export function cardFromAppleRss(entry) {
  const listen = httpsUrl(entry?.id?.label || entry?.link?.attributes?.href);
  const idMatch = String(listen || "").match(/[?&]i=(\d+)/);
  const sourceId = idMatch ? idMatch[1] : "";
  const title = String(entry?.["im:name"]?.label || "").trim().slice(0, 140);
  const artist = String(entry?.["im:artist"]?.label || "").trim().slice(0, 140);
  const year = currentYearFromDate(entry?.["im:releaseDate"]?.label);
  const images = Array.isArray(entry?.["im:image"]) ? entry["im:image"] : [];
  const artwork = String(images[images.length - 1]?.label || "").replace(/\/\d+x\d+bb\.(png|jpg|jpeg)$/i, "/600x600bb.jpg");
  const cover = coverUrl(artwork);
  if (!sourceId || !title || !artist || !year || !cover || !listen) return null;
  return featuredCard({
    source: "apple",
    source_id: sourceId,
    title,
    artist,
    year,
    cover_url: cover,
    listen_url: listen,
    license: "Current release",
    genre: genreFromApple(entry?.category?.attributes?.label || entry?.category?.attributes?.term)
  });
}

export function cardFromJukebox(record, audioFile) {
  const sourceId = sourceIdFromUrl(record?.Id || record?.Url);
  const title = String(record?.Title || "").trim().slice(0, 140);
  const artist = artistFromContributors(record?.Contributors);
  const year = yearFromDate(record?.Date);
  const cover = coverFromPreviews(record?.Preview_url);
  const listen = httpsUrl(record?.Url || record?.Id);
  const audio = jukeboxAudioUrl(audioFile);
  if (!sourceId || !title || !artist || !year || !cover || !listen) return null;
  const label = String(record?.Recording_label || "").trim();
  return featuredCard({
    source: "loc-jukebox",
    source_id: sourceId,
    title,
    artist,
    year,
    label,
    cover_url: cover,
    listen_url: listen,
    audio_url: audio || null
  });
}

export function cardFromLocItem(record) {
  if (record?.access_restricted) return null;
  if (record?.digitized === false) return null;
  const sourceId = sourceIdFromUrl(record?.id || record?.url);
  const title = String(record?.title || "").trim().slice(0, 140);
  const artist = artistFromLocItem(record);
  const year = yearFromDate(record?.date || (Array.isArray(record?.dates) ? record.dates[0] : ""));
  const cover = coverFromPreviews(record?.image_url);
  const listen = httpsUrl(record?.url || record?.id);
  if (!sourceId || !title || !artist || !year || !cover || !listen) return null;
  return featuredCard({
    source: "loc-jukebox",
    source_id: sourceId,
    title,
    artist,
    year,
    cover_url: cover,
    listen_url: listen
  });
}

export function cardFromArchive(record) {
  const sourceId = String(record?.identifier || "").trim();
  if (!/^[A-Za-z0-9._-]{1,180}$/.test(sourceId)) return null;
  const license = String(record?.licenseurl || "").toLowerCase();
  if (!license.includes("publicdomain")) return null;
  const title = String(record?.title || "").trim().slice(0, 140);
  const artist = displayArtist(Array.isArray(record?.creator) ? record.creator[0] : record?.creator);
  const year = yearFromDate(record?.year || record?.date);
  if (!title || !artist || !year) return null;
  return featuredCard({
    source: "archive-78rpm",
    source_id: sourceId,
    title,
    artist,
    year,
    cover_url: `https://archive.org/services/img/${sourceId}`,
    listen_url: `https://archive.org/details/${sourceId}`
  });
}
