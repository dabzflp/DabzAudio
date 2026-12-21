import { createHash } from "crypto";

const TRACKING_PARAMS = new Set([
  "si",
  "feature",
  "fbclid",
  "gclid",
  "googsrc",
  "autoplay_ok"
]);

export function coverContentHash(dataUrl) {
  const value = String(dataUrl || "");
  const comma = value.indexOf(",");
  if (comma < 0) return "";
  const bytes = Buffer.from(value.slice(comma + 1).replace(/\s+/g, ""), "base64");
  if (!bytes.length) return "";
  return createHash("sha256").update(bytes).digest("hex");
}

export function listenUrlKey(raw) {
  try {
    const url = new URL(String(raw || "").trim());
    if (url.protocol !== "https:") return "";
    url.hash = "";
    url.hostname = url.hostname.toLowerCase().replace(/^www\./, "");
    for (const key of [...url.searchParams.keys()]) {
      const name = key.toLowerCase();
      if (TRACKING_PARAMS.has(name) || name.startsWith("utm_")) url.searchParams.delete(key);
    }
    let href = url.href;
    if (href.endsWith("/") && url.pathname !== "/") href = href.slice(0, -1);
    return href;
  } catch {
    return "";
  }
}

export function findDuplicateAlbumCard(posts, links) {
  const wanted = new Set((links || []).map((link) => listenUrlKey(link?.url)).filter(Boolean));
  if (!wanted.size) return null;
  for (const post of posts || []) {
    const cardLinks = post?.card?.links;
    if (!Array.isArray(cardLinks)) continue;
    for (const link of cardLinks) {
      const key = listenUrlKey(link?.url);
      if (key && wanted.has(key)) {
        return { id: post.id, title: String(post.title || "").trim() };
      }
    }
  }
  return null;
}

export function duplicateAlbumMessage(existing) {
  const title = String(existing?.title || "").trim();
  return title
    ? `This release is already on the forum as “${title}”.`
    : "This release is already on the forum.";
}
