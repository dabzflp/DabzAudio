import { normalizeGenre } from "./genres.js";

export const LISTEN_PLATFORMS = [
  { key: "spotify", label: "Spotify", hosts: ["open.spotify.com", "spotify.link"] },
  { key: "apple", label: "Apple Music", hosts: ["music.apple.com"] },
  { key: "youtube", label: "YouTube", hosts: ["youtube.com", "www.youtube.com", "m.youtube.com", "youtu.be"] },
  { key: "youtubeMusic", label: "YouTube Music", hosts: ["music.youtube.com"] },
  { key: "amazon", label: "Amazon Music", hosts: [] },
  { key: "deezer", label: "Deezer", hosts: ["deezer.com", "www.deezer.com", "deezer.page.link"] },
  { key: "tidal", label: "TIDAL", hosts: ["tidal.com", "www.tidal.com", "listen.tidal.com"] },
  { key: "soundcloud", label: "SoundCloud", hosts: ["soundcloud.com", "www.soundcloud.com", "on.soundcloud.com"] },
  { key: "audiomack", label: "Audiomack", hosts: ["audiomack.com", "www.audiomack.com"] },
  { key: "boomplay", label: "Boomplay", hosts: ["boomplay.com", "www.boomplay.com"] },
  { key: "bandcamp", label: "Bandcamp", hosts: ["bandcamp.com"] }
];

function httpError(status, message) {
  const error = new Error(message);
  error.status = status;
  return error;
}

function httpsUrl(raw) {
  try {
    const url = new URL(String(raw || "").trim());
    if (url.protocol !== "https:" || url.username || url.password) return null;
    return url;
  } catch {
    return null;
  }
}

function hostMatches(platform, hostname) {
  const host = String(hostname || "").toLowerCase().replace(/\.$/, "");
  if (platform.key === "amazon") return host.startsWith("music.amazon.");
  if (platform.key === "bandcamp") return host === "bandcamp.com" || host.endsWith(".bandcamp.com");
  return platform.hosts.includes(host);
}

function collectListenLinks(rawLinks) {
  const source = rawLinks && typeof rawLinks === "object" && !Array.isArray(rawLinks)
    ? rawLinks
    : {};
  const links = [];
  for (const platform of LISTEN_PLATFORMS) {
    const value = source[platform.key];
    if (value == null || String(value).trim() === "") continue;
    const url = httpsUrl(value);
    if (!url || !hostMatches(platform, url.hostname)) {
      throw httpError(400, `The ${platform.label} link must be a ${platform.label} URL.`);
    }
    links.push({ key: platform.key, url: url.href });
  }
  return links;
}

export function normalizeListenLinks(rawLinks) {
  const links = collectListenLinks(rawLinks);
  if (!links.length) throw httpError(400, "Add at least one listen link.");
  return links;
}

export function normalizeAlbumCard(input) {
  if (input == null || input === "") return null;
  if (typeof input !== "object" || Array.isArray(input)) {
    throw httpError(400, "Album card details are invalid.");
  }

  const kind = String(input.kind || "").trim().toLowerCase();
  if (!["single", "ep", "album"].includes(kind)) {
    throw httpError(400, "Choose Single, EP, or Album.");
  }

  const genre = normalizeGenre(input.genre);
  if (!genre) throw httpError(400, "Choose a genre.");

  const links = collectListenLinks(input.links);
  if (!links.length) throw httpError(400, "Add at least one listen link.");
  return { kind, genre, links };
}

export function httpsImageUrl(raw) {
  const url = httpsUrl(raw);
  if (!url || url.href.length > 500) return null;
  return url.href;
}
