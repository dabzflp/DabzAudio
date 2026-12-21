/**
 * Forum album cards. Icons render only for listen links the server accepted.
 */
const PLATFORMS = [
  { key: "spotify", label: "Spotify" },
  { key: "apple", label: "Apple Music" },
  { key: "youtube", label: "YouTube" },
  { key: "youtubeMusic", label: "YouTube Music" },
  { key: "amazon", label: "Amazon Music" },
  { key: "deezer", label: "Deezer" },
  { key: "tidal", label: "TIDAL" },
  { key: "soundcloud", label: "SoundCloud" },
  { key: "audiomack", label: "Audiomack" },
  { key: "boomplay", label: "Boomplay" },
  { key: "bandcamp", label: "Bandcamp" },
  { key: "loc", label: "Library of Congress" },
  { key: "archive", label: "Internet Archive" },
  { key: "commons", label: "Wikimedia Commons" }
];

const ICONS = {
  spotify: `<svg viewBox="0 0 24 24" aria-hidden="true"><circle cx="12" cy="12" r="12" fill="#1DB954"/><path fill="#191414" d="M17.1 16.4a.7.7 0 0 1-.9.2c-2.5-1.5-5.6-1.9-9.3-1-.4.1-.7-.1-.8-.5s.1-.7.5-.8c4-.9 7.5-.5 10.3 1.2.3.2.4.6.2.9zm1.3-2.8a.8.8 0 0 1-1.1.3c-2.8-1.7-7.1-2.2-10.4-1.2-.5.1-.9-.1-1.1-.6-.1-.4.1-.9.6-1.1 3.8-1.1 8.5-.6 11.7 1.4.4.2.5.7.3 1.2zM19.6 10.8c-.3.5-.9.6-1.4.3-3.2-2-8.1-2.1-11-.2-.5.2-1.1 0-1.2-.6-.2-.5 0-1.1.6-1.3 3.3-2.2 8.8-1.8 12.4.3.4.3.6.9.4 1.5z"/></svg>`,
  apple: `<svg viewBox="0 0 24 24" aria-hidden="true"><rect width="24" height="24" rx="6" fill="#FA2D48"/><path fill="#fff" d="M16.6 6.4v7.8a2.2 2.2 0 1 1-1.3-2V8.2l-5 1v6.2a2.2 2.2 0 1 1-1.3-2V8.6l7.6-1.6z"/></svg>`,
  youtube: `<svg viewBox="0 0 24 24" aria-hidden="true"><rect width="24" height="24" rx="6" fill="#FF0033"/><path fill="#fff" d="M10 8.4v7.2l6.2-3.6L10 8.4z"/></svg>`,
  youtubeMusic: `<svg viewBox="0 0 24 24" aria-hidden="true"><circle cx="12" cy="12" r="12" fill="#FF0033"/><circle cx="12" cy="12" r="8.2" fill="none" stroke="#fff" stroke-width="1.2"/><path fill="#fff" d="M10.2 8.7v6.6l5.6-3.3-5.6-3.3z"/></svg>`,
  amazon: `<svg viewBox="0 0 24 24" aria-hidden="true"><rect width="24" height="24" rx="6" fill="#232F3E"/><path d="M6.2 14.6c3.4 2.4 8.4 2.4 11.8 0" fill="none" stroke="#FF9900" stroke-width="1.6" stroke-linecap="round"/><path d="M16.2 12.8l2.2 2.3" fill="none" stroke="#FF9900" stroke-width="1.6" stroke-linecap="round"/></svg>`,
  deezer: `<svg viewBox="0 0 24 24" aria-hidden="true"><rect width="24" height="24" rx="6" fill="#111"/><rect x="3.5" y="14" width="3.2" height="6" rx=".4" fill="#A238FF"/><rect x="8.1" y="10" width="3.2" height="10" rx=".4" fill="#FF0062"/><rect x="12.7" y="6.5" width="3.2" height="13.5" rx=".4" fill="#FF6A00"/><rect x="17.3" y="11" width="3.2" height="9" rx=".4" fill="#00C7F2"/></svg>`,
  tidal: `<svg viewBox="0 0 24 24" aria-hidden="true"><rect width="24" height="24" rx="4" fill="#000"/><circle cx="8" cy="12" r="2.1" fill="#fff"/><circle cx="12" cy="8" r="2.1" fill="#fff"/><circle cx="12" cy="16" r="2.1" fill="#fff"/><circle cx="16" cy="12" r="2.1" fill="#fff"/></svg>`,
  soundcloud: `<svg viewBox="0 0 24 24" aria-hidden="true"><rect width="24" height="24" rx="6" fill="#FF5500"/><path fill="#fff" d="M7.2 16.2h8.8a2.5 2.5 0 0 0 .4-5 4 4 0 0 0-7.7-1.1 3 3 0 0 0-1.5 6.1z"/></svg>`,
  audiomack: `<svg viewBox="0 0 24 24" aria-hidden="true"><rect width="24" height="24" rx="6" fill="#FFA200"/><path d="M6 14.5v-3M9.5 16.5V8M13 17.5V6.5M16.5 16.5V8M20 14.5v-3" fill="none" stroke="#1a1207" stroke-width="1.7" stroke-linecap="round"/></svg>`,
  boomplay: `<svg viewBox="0 0 24 24" aria-hidden="true"><circle cx="12" cy="12" r="12" fill="#E10600"/><circle cx="12" cy="12" r="7.4" fill="none" stroke="#fff" stroke-width="1.3"/><path fill="#fff" d="M10.4 9v6l5.2-3-5.2-3z"/></svg>`,
  bandcamp: `<svg viewBox="0 0 24 24" aria-hidden="true"><circle cx="12" cy="12" r="11" fill="#1DA0C3"/><path fill="#fff" d="M8.2 16.6 10.6 7.2h2.2l-2.4 9.4H8.2zm4.4 0 2.3-9.4h2.2l-2.3 9.4h-2.2z"/></svg>`,
  loc: `<svg viewBox="0 0 24 24" aria-hidden="true"><rect width="24" height="24" rx="6" fill="#1f4e79"/><path fill="#fff" d="M7 7.5h10v1.6H7zm0 3.4h10v1.6H7zm0 3.4h7v1.6H7z"/></svg>`,
  archive: `<svg viewBox="0 0 24 24" aria-hidden="true"><rect width="24" height="24" rx="6" fill="#111"/><path fill="#fff" d="M6.5 8.2h11v1.5h-11zm1.2 2.6h8.6V18H7.7z"/></svg>`,
  commons: `<svg viewBox="0 0 24 24" aria-hidden="true"><circle cx="12" cy="12" r="12" fill="#069"/><path fill="#fff" d="M8.2 8.4h7.6v1.5H8.2zm0 3.1h7.6v1.5H8.2zm0 3.1h5.2v1.5H8.2z"/></svg>`
};

const KIND_LABELS = { single: "Single", ep: "EP", album: "Album" };

function isAlbum(post) {
  return Boolean(
    post
    && post.type === "forum"
    && post.card
    && Array.isArray(post.card.links)
    && post.card.links.length
  );
}

function shareUrl(id, featured) {
  const url = new URL("card.html", window.location.href);
  url.search = "";
  url.hash = "";
  url.searchParams.set(featured ? "featured" : "id", String(id));
  return url.href;
}

function apiBase() {
  return window.API_BASE || "";
}

function viewerKey() {
  const storage = window.localStorage;
  let key = "";
  try { key = storage.getItem("dabz_viewer") || ""; } catch { key = ""; }
  if (!/^[a-zA-Z0-9_-]{8,80}$/.test(key)) {
    key = (window.crypto && crypto.randomUUID ? crypto.randomUUID() : `dabz${Date.now()}${Math.random().toString(16).slice(2)}`).replace(/[^a-zA-Z0-9_-]/g, "").slice(0, 80);
    try { storage.setItem("dabz_viewer", key); } catch { /* private mode still sends this key once */ }
  }
  return key;
}

function compactCount(value) {
  const count = Number(value) || 0;
  if (count < 1000) return String(count);
  if (count < 1000000) {
    const digits = count < 10000 ? 1 : 0;
    return `${(count / 1000).toFixed(digits).replace(/\.0$/, "")}k`;
  }
  return `${(count / 1000000).toFixed(1).replace(/\.0$/, "")}m`;
}

const VIEW_GAP_MS = 30 * 60 * 1000;

async function rememberView(post, renderStats) {
  const featured = Boolean(post.featured || post.card?.featured);
  const mark = featured ? `dabz_view_featured_${post.id}` : `dabz_view_${post.id}`;
  try {
    const last = Number(localStorage.getItem(mark) || 0);
    if (last && Date.now() - last < VIEW_GAP_MS) return;
  } catch { /* the server still decides */ }
  try {
    const path = featured ? "featured" : "posts";
    const res = await fetch(`${apiBase()}/api/${path}/${encodeURIComponent(post.id)}/view`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ client_key: viewerKey() })
    });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) return;
    post.views = data.views;
    renderStats(post);
    try { localStorage.setItem(mark, String(Date.now())); } catch { /* the server still blocks a second count */ }
  } catch { /* the card still shows the last known count */ }
}

function ago(ts) {
  const then = new Date(ts).getTime();
  if (!Number.isFinite(then)) return "";
  const seconds = Math.max(1, Math.round((Date.now() - then) / 1000));
  const units = [
    ["year", 31536000],
    ["month", 2592000],
    ["week", 604800],
    ["day", 86400],
    ["hour", 3600],
    ["minute", 60]
  ];
  for (const [name, size] of units) {
    if (seconds >= size) {
      const count = Math.floor(seconds / size);
      return `${count} ${name}${count === 1 ? "" : "s"} ago`;
    }
  }
  return "Just now";
}

function mount(post, options = {}) {
  const card = document.createElement("article");
  card.className = options.publicPage ? "album-card album-card-public" : "album-card";

  const media = document.createElement("div");
  media.className = "album-media";
  const cover = document.createElement("img");
  cover.className = "album-cover";
  cover.alt = `${post.title} cover`;
  cover.loading = "lazy";
  cover.decoding = "async";
  cover.src = /^https:\/\//i.test(String(post.image_url || "")) ? post.image_url : "";
  media.append(cover);
  const kind = document.createElement("span");
  kind.className = "album-kind";
  kind.textContent = KIND_LABELS[post.card.kind] || "Release";
  media.append(kind);
  card.append(media);

  const row = document.createElement("div");
  row.className = "album-row";

  const avatar = document.createElement("div");
  avatar.className = "album-avatar";
  avatar.setAttribute("aria-hidden", "true");
  avatar.textContent = String(post.author || "?").trim().charAt(0).toUpperCase() || "?";
  row.append(avatar);

  const copy = document.createElement("div");
  copy.className = "album-copy";

  const title = document.createElement("h3");
  title.textContent = post.title;
  copy.append(title);

  const byline = document.createElement("p");
  byline.className = "album-byline";
  const featured = Boolean(post.featured || post.card?.featured);
  if (featured) {
    const year = post.year || post.card?.year;
    const license = post.card?.license || "";
    const publicDomain = license === "Public domain" || (!license && Number(year) > 0 && Number(year) <= 1925);
    if (publicDomain) {
      byline.textContent = year ? `${post.author} · ${year} · Public domain` : `${post.author} · Public domain`;
    } else {
      byline.textContent = year ? `${post.author} · ${year}` : post.author;
    }
  } else {
    const when = ago(post.created_at);
    byline.textContent = when ? `${post.author} · ${when}` : post.author;
  }
  copy.append(byline);

  const views = document.createElement("p");
  views.className = "album-views";
  function renderStats(next) {
    const seen = Number(next.views) || 0;
    views.textContent = seen === 1 ? "1 view" : `${compactCount(seen)} views`;
  }
  renderStats(post);
  copy.append(views);
  rememberView(post, renderStats);

  if (post.content) {
    const note = document.createElement("p");
    note.className = options.publicPage ? "album-note" : "album-note album-note-clip";
    note.textContent = post.content;
    copy.append(note);
  }

  const links = document.createElement("div");
  links.className = "listen-row";
  const byKey = new Map(post.card.links.map((link) => [link.key, link.url]));
  for (const platform of PLATFORMS) {
    const href = byKey.get(platform.key);
    if (!href || !/^https:\/\//i.test(href)) continue;
    const link = document.createElement("a");
    link.className = "listen-link";
    link.href = href;
    link.target = "_blank";
    link.rel = "noopener noreferrer";
    link.title = platform.label;
    link.setAttribute("aria-label", `Listen on ${platform.label}`);
    link.innerHTML = ICONS[platform.key] || "";
    links.append(link);
  }
  copy.append(links);
  row.append(copy);

  const share = document.createElement("button");
  share.type = "button";
  share.className = "album-share";
  share.setAttribute("aria-label", "Copy public link");
  share.innerHTML = `<svg viewBox="0 0 24 24" aria-hidden="true"><path fill="currentColor" d="M14 4.5v2h3.1L9.8 13.8l1.4 1.4L18.5 8v3.1h2V4.5H14z"/><path fill="currentColor" d="M19 19H6.5V6.5H11v-2H6.5A1.5 1.5 0 0 0 5 6v13a1.5 1.5 0 0 0 1.5 1.5H19A1.5 1.5 0 0 0 20.5 19v-4.5h-2V19z"/></svg>`;
  share.addEventListener("click", async () => {
    const url = shareUrl(post.id, featured);
    share.classList.add("copied");
    try {
      await navigator.clipboard.writeText(url);
      share.setAttribute("aria-label", "Link copied");
    } catch {
      share.setAttribute("aria-label", url);
    }
    setTimeout(() => {
      share.classList.remove("copied");
      share.setAttribute("aria-label", "Copy public link");
    }, 1800);
  });
  row.append(share);
  card.append(row);
  return card;
}

window.HubAlbum = { isAlbum, mount, shareUrl, platforms: PLATFORMS, viewerKey };
