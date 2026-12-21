/**
 * Confirm album-card listen links against each DSP.
 * One live release is enough to post. Dead links are dropped.
 */
import { LISTEN_PLATFORMS } from "./album-card.js";

const TIMEOUT_MS = 8000;
const MAX_BYTES = 256 * 1024;
const MAX_HOPS = 5;
const USER_AGENT = "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36";

const FETCH_HOSTS = new Set([
  "open.spotify.com",
  "spotify.link",
  "music.apple.com",
  "itunes.apple.com",
  "youtube.com",
  "www.youtube.com",
  "m.youtube.com",
  "youtu.be",
  "music.youtube.com",
  "consent.youtube.com",
  "consent.google.com",
  "deezer.com",
  "www.deezer.com",
  "deezer.page.link",
  "api.deezer.com",
  "tidal.com",
  "www.tidal.com",
  "listen.tidal.com",
  "embed.tidal.com",
  "soundcloud.com",
  "www.soundcloud.com",
  "on.soundcloud.com",
  "audiomack.com",
  "www.audiomack.com",
  "creators.audiomack.com",
  "boomplay.com",
  "www.boomplay.com"
]);

const LABELS = Object.fromEntries(LISTEN_PLATFORMS.map((platform) => [platform.key, platform.label]));

function httpError(status, message) {
  const error = new Error(message);
  error.status = status;
  return error;
}

function hostAllowed(hostname) {
  const host = String(hostname || "").toLowerCase().replace(/\.$/, "");
  if (host.startsWith("music.amazon.")) return true;
  if (host === "bandcamp.com" || host.endsWith(".bandcamp.com")) return true;
  return FETCH_HOSTS.has(host);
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

async function readBody(res, maxBytes) {
  if (res.body && typeof res.body.getReader === "function") {
    const reader = res.body.getReader();
    const chunks = [];
    let size = 0;
    while (size < maxBytes) {
      const { done, value } = await reader.read();
      if (done) break;
      chunks.push(Buffer.from(value));
      size += value.length;
    }
    try { await reader.cancel(); } catch { /* the DSP body can already be closed */ }
    return Buffer.concat(chunks).subarray(0, maxBytes).toString("utf8");
  }
  const text = typeof res.text === "function" ? await res.text() : "";
  return String(text || "").slice(0, maxBytes);
}

async function safeFetch(rawUrl, fetchImpl, userAgent = USER_AGENT) {
  let current = String(rawUrl);
  for (let hop = 0; hop < MAX_HOPS; hop += 1) {
    const url = httpsUrl(current);
    if (!url || !hostAllowed(url.hostname)) {
      throw new Error("Listen check left the allowed music sites.");
    }
    const res = await fetchImpl(url.href, {
      method: "GET",
      redirect: "manual",
      headers: {
        "User-Agent": userAgent,
        Accept: "text/html,application/json;q=0.9,*/*;q=0.8"
      },
      signal: AbortSignal.timeout(TIMEOUT_MS)
    });
    if (res.status >= 300 && res.status < 400) {
      const location = res.headers?.get?.("location");
      if (!location) throw new Error("Listen check redirect was empty.");
      current = new URL(location, url.href).href;
      continue;
    }
    const body = await readBody(res, MAX_BYTES);
    return { status: res.status, url: url.href, body };
  }
  throw new Error("Listen check followed too many redirects.");
}

function parseJson(body) {
  try {
    return JSON.parse(body);
  } catch {
    return null;
  }
}

function htmlTitle(body) {
  const match = String(body || "").match(/<title[^>]*>([\s\S]*?)<\/title>/i);
  return match ? match[1].replace(/\s+/g, " ").trim() : "";
}

function metaContent(body, property) {
  const pattern = new RegExp(`<meta[^>]+(?:property|name)=["']${property}["'][^>]+content=["']([^"']*)["']`, "i");
  const match = String(body || "").match(pattern);
  if (match) return match[1].trim();
  const swapped = new RegExp(`<meta[^>]+content=["']([^"']*)["'][^>]+(?:property|name)=["']${property}["']`, "i");
  const second = String(body || "").match(swapped);
  return second ? second[1].trim() : "";
}

function pathParts(url) {
  return url.pathname.split("/").filter(Boolean);
}

function oembedUrl(endpoint, pageUrl) {
  const url = new URL(endpoint);
  url.searchParams.set("url", pageUrl);
  url.searchParams.set("format", "json");
  return url.href;
}

async function resolveShortLink(pageUrl, fetchImpl) {
  const fetched = await safeFetch(pageUrl, fetchImpl);
  const resolved = httpsUrl(fetched.url);
  if (!resolved) return null;
  return resolved;
}

async function confirmOembed(endpoint, pageUrl, fetchImpl) {
  const fetched = await safeFetch(oembedUrl(endpoint, pageUrl), fetchImpl);
  if (fetched.status !== 200) return false;
  const data = parseJson(fetched.body);
  return Boolean(data && String(data.title || "").trim());
}

async function confirmSpotify(pageUrl, fetchImpl) {
  let url = httpsUrl(pageUrl);
  if (!url) return false;
  if (url.hostname === "spotify.link") {
    url = await resolveShortLink(url.href, fetchImpl);
    if (!url || url.hostname !== "open.spotify.com") return false;
  }
  const parts = pathParts(url).filter((part) => !/^intl-[a-z]{2}$/i.test(part));
  if (!["track", "album", "playlist", "episode"].includes(parts[0])) return false;
  return confirmOembed("https://open.spotify.com/oembed", url.href, fetchImpl);
}

function appleLookupId(url) {
  const track = url.searchParams.get("i");
  if (track && /^\d+$/.test(track)) return track;
  const parts = pathParts(url);
  for (let i = parts.length - 1; i >= 0; i -= 1) {
    if (/^\d+$/.test(parts[i])) return parts[i];
  }
  return "";
}

async function confirmApple(pageUrl, fetchImpl) {
  const url = httpsUrl(pageUrl);
  if (!url) return false;
  const parts = pathParts(url);
  const kind = parts.find((part) => ["album", "song", "playlist"].includes(part));
  if (!kind) return false;
  const id = appleLookupId(url);
  if (!id) return false;
  const fetched = await safeFetch(`https://itunes.apple.com/lookup?id=${id}`, fetchImpl);
  if (fetched.status !== 200) return false;
  const data = parseJson(fetched.body);
  return Boolean(data && Number(data.resultCount) > 0);
}

function youtubeId(url) {
  if (url.hostname === "youtu.be") return pathParts(url)[0] || "";
  if (url.searchParams.get("v")) return url.searchParams.get("v");
  const parts = pathParts(url);
  if (parts[0] === "shorts" || parts[0] === "embed" || parts[0] === "live") return parts[1] || "";
  return "";
}

async function confirmYoutube(pageUrl, fetchImpl) {
  const url = httpsUrl(pageUrl);
  if (!url) return false;
  const video = youtubeId(url);
  const list = url.searchParams.get("list");
  if (!video && !list) return false;
  return confirmOembed("https://www.youtube.com/oembed", url.href, fetchImpl);
}

async function confirmYoutubeMusic(pageUrl, fetchImpl) {
  const url = httpsUrl(pageUrl);
  if (!url) return false;
  const parts = pathParts(url);
  if (url.searchParams.get("v") || url.searchParams.get("list") || parts[0] === "watch" || parts[0] === "playlist") {
    return confirmOembed("https://www.youtube.com/oembed", url.href, fetchImpl);
  }
  if (parts[0] !== "browse" || !parts[1]) return false;
  const fetched = await safeFetch(url.href, fetchImpl);
  if (fetched.status !== 200) return false;
  const title = metaContent(fetched.body, "og:title") || htmlTitle(fetched.body);
  const kind = metaContent(fetched.body, "og:type");
  if (!title || title.toLowerCase() === "undefined") return false;
  return !kind || kind.toLowerCase() !== "undefined";
}

function amazonId(url) {
  const track = url.searchParams.get("trackAsin");
  if (track && /^[A-Z0-9]{10,}$/i.test(track)) return track.toUpperCase();
  const parts = pathParts(url);
  const kinds = new Set(["albums", "tracks", "playlists", "user-playlists"]);
  const index = parts.findIndex((part) => kinds.has(part));
  if (index < 0 || !parts[index + 1]) return "";
  return parts[index + 1];
}

async function confirmAmazon(pageUrl, fetchImpl) {
  const url = httpsUrl(pageUrl);
  if (!url) return false;
  const id = amazonId(url);
  if (!id) return false;
  const fetched = await safeFetch(`https://music.amazon.com/embed/${encodeURIComponent(id)}`, fetchImpl);
  if (fetched.status !== 200) return false;
  const title = htmlTitle(fetched.body);
  return /^Amazon Music\s+-\s+\S/i.test(title);
}

function deezerTarget(url) {
  const parts = pathParts(url).filter((part) => !/^[a-z]{2}$/i.test(part));
  const kind = parts[0];
  const id = parts[1];
  if (!["track", "album", "playlist"].includes(kind) || !/^\d+$/.test(id || "")) return null;
  return { kind, id };
}

async function confirmDeezer(pageUrl, fetchImpl) {
  let url = httpsUrl(pageUrl);
  if (!url) return false;
  if (url.hostname === "deezer.page.link") {
    url = await resolveShortLink(url.href, fetchImpl);
    if (!url || !/(^|\.)deezer\.com$/.test(url.hostname)) return false;
  }
  const target = deezerTarget(url);
  if (!target) return false;
  const fetched = await safeFetch(`https://api.deezer.com/${target.kind}/${target.id}`, fetchImpl);
  if (fetched.status !== 200) return false;
  const data = parseJson(fetched.body);
  return Boolean(data && data.id && !data.error);
}

function tidalId(value) {
  return /^\d+$/.test(value || "") || /^[0-9a-f-]{8,}$/i.test(value || "");
}

function tidalTarget(url) {
  const parts = pathParts(url);
  const kinds = new Set(["track", "album", "playlist", "video", "mix"]);
  for (let i = 0; i < parts.length; i += 1) {
    if (!kinds.has(parts[i])) continue;
    if (tidalId(parts[i + 1])) return { kind: parts[i], id: parts[i + 1] };
    if (tidalId(parts[i + 2])) return { kind: parts[i], id: parts[i + 2] };
  }
  return null;
}

async function confirmTidal(pageUrl, fetchImpl) {
  const url = httpsUrl(pageUrl);
  if (!url) return false;
  const target = tidalTarget(url);
  if (!target) return false;
  const fetched = await safeFetch(url.href, fetchImpl);
  if (fetched.status !== 200) return false;
  const title = htmlTitle(fetched.body) || metaContent(fetched.body, "og:title");
  return Boolean(title && !/not found/i.test(title));
}

async function confirmSoundcloud(pageUrl, fetchImpl) {
  let url = httpsUrl(pageUrl);
  if (!url) return false;
  if (url.hostname === "on.soundcloud.com") {
    url = await resolveShortLink(url.href, fetchImpl);
    if (!url || !/(^|\.)soundcloud\.com$/.test(url.hostname)) return false;
  }
  const parts = pathParts(url);
  if (parts.length < 2) return false;
  return confirmOembed("https://soundcloud.com/oembed", url.href, fetchImpl);
}

async function confirmAudiomack(pageUrl, fetchImpl) {
  const url = httpsUrl(pageUrl);
  if (!url) return false;
  const parts = pathParts(url);
  if (parts.length < 3 || !["song", "album", "playlist"].includes(parts[1])) return false;
  return confirmOembed("https://audiomack.com/oembed", url.href, fetchImpl);
}

function boomplayShare(url) {
  const parts = pathParts(url);
  const map = {
    albums: "album",
    album: "album",
    songs: "music",
    music: "music",
    playlists: "playlist",
    playlist: "playlist"
  };
  if (parts[0] === "share" && map[parts[1]] && parts[2]) {
    return `https://www.boomplay.com/share/${map[parts[1]]}/${parts[2]}`;
  }
  if (map[parts[0]] && parts[1]) {
    return `https://www.boomplay.com/share/${map[parts[0]]}/${parts[1]}`;
  }
  return "";
}

async function confirmBoomplay(pageUrl, fetchImpl) {
  const url = httpsUrl(pageUrl);
  if (!url) return false;
  const share = boomplayShare(url);
  if (!share) return false;
  const fetched = await safeFetch(share, fetchImpl);
  if (fetched.status !== 200) return false;
  const title = htmlTitle(fetched.body) || metaContent(fetched.body, "og:title");
  if (!title) return false;
  if (/^boomplay music$/i.test(title)) return false;
  if (/^404\b/i.test(title) || /just a moment/i.test(title)) return false;
  return true;
}

async function confirmBandcamp(pageUrl, fetchImpl) {
  const url = httpsUrl(pageUrl);
  if (!url) return false;
  const parts = pathParts(url);
  if (!parts.includes("album") && !parts.includes("track")) return false;
  const fetched = await safeFetch(url.href, fetchImpl, "DabzAudioHub/1.0");
  if (fetched.status !== 200) return false;
  const title = metaContent(fetched.body, "og:title") || htmlTitle(fetched.body);
  if (!title || /client challenge/i.test(title)) return false;
  return true;
}

const CHECKERS = {
  spotify: confirmSpotify,
  apple: confirmApple,
  youtube: confirmYoutube,
  youtubeMusic: confirmYoutubeMusic,
  amazon: confirmAmazon,
  deezer: confirmDeezer,
  tidal: confirmTidal,
  soundcloud: confirmSoundcloud,
  audiomack: confirmAudiomack,
  boomplay: confirmBoomplay,
  bandcamp: confirmBandcamp
};

export async function confirmListenLink(link, fetchImpl = fetch) {
  const label = LABELS[link.key] || "Listen";
  const checker = CHECKERS[link.key];
  if (!checker) return { key: link.key, ok: false, error: `The ${label} link could not be checked.` };
  try {
    const ok = await checker(link.url, fetchImpl);
    if (ok) return { key: link.key, ok: true, url: link.url };
    return { key: link.key, ok: false, error: `That ${label} release was not found.` };
  } catch {
    return { key: link.key, ok: false, error: `The ${label} link could not be checked.` };
  }
}

export async function confirmAlbumLinks(card, fetchImpl = fetch) {
  const results = await Promise.all(card.links.map((link) => confirmListenLink(link, fetchImpl)));
  return {
    links: results.filter((result) => result.ok).map((result) => ({ key: result.key, url: result.url })),
    failed: results.filter((result) => !result.ok).map((result) => ({
      key: result.key,
      label: LABELS[result.key] || result.key,
      error: result.error
    })),
    results
  };
}

export function listenFailureMessage(failed) {
  const details = (failed || [])
    .map((item) => `${item.label}: ${String(item.error || "not found").replace(/\.$/, "")}`)
    .join(". ");
  return details
    ? `None of the listen links could be confirmed. ${details}.`
    : "None of the listen links could be confirmed.";
}

export function requireConfirmedLinks(checked) {
  if (!checked.links.length) throw httpError(400, listenFailureMessage(checked.failed));
  return checked.links;
}
