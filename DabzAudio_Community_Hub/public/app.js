/**
 * public/app.js
 * Blog is READ + COMMENT only.
 * - The "Create Forum Post" panel is hidden when you click Blog.
 * - Forum posting remains available in Forum tab.
 */

// Allow overriding API base from a global (e.g., set in browser console or config.js)
const API_BASE = typeof window !== "undefined" && window.API_BASE ? window.API_BASE : "";

const CATEGORIES = ["General","Mixing","Mastering","DAWs","Errors","Plugins","Hardware","Recording","Business"];
const ALBUM_GENRES = ["Hip-Hop","R&B","Pop","Afrobeats","Dance","Electronic","Rock","Alternative","Country","Jazz","Soul","Gospel","Latin","Reggae","Classical","Folk","Blues","Metal","Soundtrack","Other"];

let currentTab = "forum";
const layoutEl = document.querySelector(".layout");
let currentCategory = "";
let albumFeed = false;
let albumGenre = "";
let albumSeed = "";
let searchTerm = "";
const limit = 10;
let offset = 0;

const el = (id) => document.getElementById(id);

function fmt(ts){ return new Date(ts).toLocaleString(); }

function setActiveTab(tab){
  currentTab = tab;
  offset = 0;

  document.querySelectorAll(".tab").forEach(b => b.classList.toggle("active", b.dataset.tab === tab));
  el("feedTitle").textContent = tab === "blog" ? "Blog" : (albumFeed ? "Album cards" : "Forum");
  renderCategories();

  // Hide create panel for Blog (read/comment only)
  const panel = el("createPanel");
  panel.style.display = (tab === "forum") ? "block" : "none";

  // Expand feed to full width when sidebar is hidden (Blog)
  if (layoutEl) {
    layoutEl.classList.toggle("no-sidebar", tab === "blog");
  }

  loadPosts();
}

function renderCategories(){
  const chips = el("categoryChips");
  chips.innerHTML = "";

  const addChip = (label, active, onClick) => {
    const b = document.createElement("button");
    b.type = "button";
    b.className = "chip" + (active ? " active" : "");
    b.textContent = label;
    b.onclick = onClick;
    chips.appendChild(b);
  };

  addChip("All", !albumFeed && currentCategory === "", () => {
    albumFeed = false;
    albumGenre = "";
    currentCategory = "";
    offset = 0;
    el("feedTitle").textContent = currentTab === "blog" ? "Blog" : "Forum";
    renderCategories();
    loadPosts();
  });

  if (currentTab === "forum") {
    addChip("Album cards", albumFeed && !albumGenre, () => {
      albumFeed = true;
      albumGenre = "";
      currentCategory = "";
      offset = 0;
      freshAlbumSeed();
      el("feedTitle").textContent = "Album cards";
      renderCategories();
      loadPosts();
    });
  }

  if (currentTab === "forum" && albumFeed) {
    ALBUM_GENRES.forEach(genre => {
      addChip(genre, albumGenre === genre, () => {
        albumFeed = true;
        albumGenre = albumGenre === genre ? "" : genre;
        currentCategory = "";
        offset = 0;
        el("feedTitle").textContent = "Album cards";
        renderCategories();
        loadPosts();
      });
    });
    return;
  }

  CATEGORIES.forEach(cat => {
    addChip(cat, !albumFeed && currentCategory === cat, () => {
      albumFeed = false;
      albumGenre = "";
      currentCategory = cat;
      offset = 0;
      el("feedTitle").textContent = currentTab === "blog" ? "Blog" : "Forum";
      renderCategories();
      loadPosts();
    });
  });
}

function fillGenreSelect(){
  const select = el("albumGenre");
  if (!select || select.options.length) return;
  const placeholder = document.createElement("option");
  placeholder.value = "";
  placeholder.textContent = "Choose a genre";
  select.appendChild(placeholder);
  ALBUM_GENRES.forEach(genre => {
    const o = document.createElement("option");
    o.value = genre;
    o.textContent = genre;
    select.appendChild(o);
  });
}

function fillCategorySelect(){
  const select = el("postCategory");
  if (!select || select.options.length) return;
  CATEGORIES.forEach(cat => {
    const o = document.createElement("option");
    o.value = cat;
    o.textContent = cat;
    select.appendChild(o);
  });
}

async function createForumPost(){
  const type = "forum";
  const category = el("postCategory").value;
  const title = el("postTitle").value.trim();
  const content = el("postContent").value.trim();
  const author = (el("postAuthor").value.trim() || "Anonymous");

  if(!title || !content) return alert("Please add a title and content.");

  const res = await fetch(`${API_BASE}/api/posts`, {
    method: "POST",
    headers: { "Content-Type":"application/json" },
    body: JSON.stringify({ type, category, title, content, author })
  });

  if(!res.ok) {
    const data = await res.json().catch(() => ({}));
    return alert(data.error || "Could not publish. Check server logs.");
  }

  el("postTitle").value = "";
  el("postContent").value = "";
  el("postAuthor").value = "";

  setActiveTab("forum");
}

async function addComment(postId, textarea, parentId){
  const content = textarea.value.trim();
  if(!content) return;

  const name = await dabzPrompt("Leave this blank to reply as Anonymous.", "", { title: "Your name", okText: "Post reply" });
  if (name == null) return;
  const author = name.trim().slice(0, 80) || "Anonymous";

  const res = await fetch(`${API_BASE}/api/comments`, {
    method: "POST",
    headers: { "Content-Type":"application/json" },
    body: JSON.stringify({ post_id: postId, content, author, parent_id: parentId || null })
  });

  if(!res.ok) {
    const data = await res.json().catch(() => ({}));
    return alert(data.error || "Could not reply. Check server logs.");
  }

  textarea.value = "";
  const panel = document.querySelector(`[data-thread-panel="${postId}"]`);
  if (panel) {
    panel.dataset.open = "1";
    panel.classList.remove("hidden");
  }
  await loadComments(postId);
}

function commentLabel(count, open) {
  if (open) return "Hide comments";
  if (!count) return "Add a comment";
  return count === 1 ? "1 comment" : `${count} comments`;
}

function commentThreads(comments) {
  const nodes = new Map();
  comments.forEach(comment => nodes.set(String(comment.id), { ...comment, replies: [] }));
  const roots = [];
  nodes.forEach(node => {
    const parent = node.parent_id ? nodes.get(String(node.parent_id)) : null;
    if (parent && parent !== node) parent.replies.push(node);
    else roots.push(node);
  });
  const byTime = (a, b) => new Date(a.created_at) - new Date(b.created_at);
  const sortTree = (list) => {
    list.sort(byTime);
    list.forEach(item => sortTree(item.replies));
  };
  sortTree(roots);
  return roots;
}

function renderComment(node, container) {
  const postId = container.dataset.comments;
  const depth = Number(node._depth) || 0;
  const item = document.createElement("div");
  item.className = depth ? "comment comment-reply" : "comment";

  const meta = document.createElement("div");
  meta.className = "meta";
  const author = document.createElement("span");
  author.className = "badge violet";
  author.textContent = node.author;
  const time = document.createElement("span");
  time.textContent = fmt(node.created_at);
  meta.append(author, time);

  const body = document.createElement("div");
  body.textContent = node.content;

  const reply = document.createElement("button");
  reply.type = "button";
  reply.className = "comment-reply-btn";
  reply.textContent = "Reply";
  reply.onclick = () => openInlineReply(item, postId, node.id);

  item.append(meta, body, reply);

  if (node.replies.length) {
    const thread = document.createElement("div");
    thread.className = "comment-replies";
    const open = container._openReplies && container._openReplies.has(String(node.id));
    const visible = open ? node.replies : node.replies.slice(-1);
    const hidden = node.replies.length - visible.length;
    if (hidden > 0) {
      const more = document.createElement("button");
      more.type = "button";
      more.className = "comment-reply-btn";
      more.textContent = hidden === 1 ? "View 1 reply" : `View ${hidden} replies`;
      more.onclick = () => {
        container._openReplies.add(String(node.id));
        paintComments(container);
      };
      thread.append(more);
    }
    visible.forEach(child => {
      child._depth = Math.min(depth + 1, 4);
      thread.append(renderComment(child, container));
    });
    item.append(thread);
  }
  return item;
}

function openInlineReply(host, postId, parentId) {
  const current = host.querySelector(":scope > .comment-inline");
  if (current) {
    current.remove();
    return;
  }
  const form = document.createElement("div");
  form.className = "comment-inline";
  const area = document.createElement("textarea");
  area.className = "input";
  area.rows = 1;
  area.placeholder = "Reply";
  const button = document.createElement("button");
  button.type = "button";
  button.className = "btn";
  button.textContent = "Reply";
  button.onclick = () => addComment(postId, area, parentId);
  form.append(area, button);
  const thread = host.querySelector(":scope > .comment-replies");
  host.insertBefore(form, thread);
}

function paintComments(container) {
  const comments = Array.isArray(container._comments) ? container._comments : [];
  const roots = commentThreads(comments);
  const preview = 2;
  const showAll = container._showAll || roots.length <= preview;
  const visible = showAll ? roots : roots.slice(-preview);
  const earlier = roots.length - visible.length;
  if (!container._openReplies) container._openReplies = new Set();
  container.innerHTML = "";
  if (earlier > 0) {
    const more = document.createElement("button");
    more.type = "button";
    more.className = "comment-more";
    more.textContent = earlier === 1 ? "View 1 earlier comment" : `View ${earlier} earlier comments`;
    more.onclick = () => {
      container._showAll = true;
      paintComments(container);
    };
    container.appendChild(more);
  }
  visible.forEach(root => {
    root._depth = 0;
    container.appendChild(renderComment(root, container));
  });
}

function syncThreadToggle(postId) {
  const toggle = document.querySelector(`[data-thread="${postId}"]`);
  const panel = document.querySelector(`[data-thread-panel="${postId}"]`);
  const container = document.querySelector(`[data-comments="${postId}"]`);
  if (!toggle || !container) return;
  const open = Boolean(panel && panel.dataset.open === "1");
  const count = Array.isArray(container._comments) ? container._comments.length : 0;
  toggle.textContent = commentLabel(count, open);
  toggle.setAttribute("aria-expanded", open ? "true" : "false");
}

async function loadComments(postId){
  const res = await fetch(`${API_BASE}/api/comments?post_id=${encodeURIComponent(postId)}`);
  const data = await res.json();
  const comments = Array.isArray(data) ? data : [];

  const container = document.querySelector(`[data-comments="${postId}"]`);
  if(!container) return;

  container._comments = comments;
  if (!container._showAll) container._showAll = false;
  const albumThread = document.querySelector(`[data-thread="${postId}"]`);
  if (albumThread) {
    paintComments(container);
    syncThreadToggle(postId);
    return;
  }

  container._showAll = true;
  paintComments(container);
}

async function loadPosts(){
  const params = new URLSearchParams();
  params.set("type", currentTab);
  params.set("limit", String(limit));
  params.set("offset", String(offset));
  const query = searchTerm.trim();
  const forumAlbums = currentTab === "forum" && albumFeed;
  const forumQuestions = currentTab === "forum" && !albumFeed;
  if(currentCategory && !forumAlbums) params.set("category", currentCategory);
  if(forumAlbums) params.set("card", "1");
  else if(forumQuestions && !query) params.set("card", "0");
  if(forumAlbums && albumGenre) params.set("genre", albumGenre);
  if(query) params.set("q", query);
  if (window.HubAlbum && HubAlbum.viewerKey) params.set("viewer", HubAlbum.viewerKey());
  if (forumAlbums && !query) {
    if (!albumSeed) freshAlbumSeed();
    params.set("seed", albumSeed);
  }

  const res = await fetch(`${API_BASE}/api/posts?${params.toString()}`);
  const posts = await res.json();

  const container = el("posts");
  container.innerHTML = "";

  const rows = Array.isArray(posts) ? posts : [];
  const needle = query.toLowerCase();
  const filtered = rows.filter(p => {
    const album = window.HubAlbum && HubAlbum.isAlbum(p);
    if (forumAlbums && !album) return false;
    if (forumQuestions && !query && album) return false;
    if (!needle) return true;
    const title = (p.title || "").toLowerCase();
    const name = (p.author || "").toLowerCase();
    return title.includes(needle) || name.includes(needle);
  });

  if (!filtered.length) {
    const empty = document.createElement("p");
    empty.className = "hint";
    empty.textContent = "No posts yet.";
    container.appendChild(empty);
    el("pageInfo").textContent = "Showing 0";
    return;
  }

  filtered.forEach(p => {
    const card = document.createElement("div");
    const album = window.HubAlbum && HubAlbum.isAlbum(p);
    card.className = album ? "post album-post" : "post";

    const body = album
      ? `<div data-album="${p.id}"></div>`
      : `<div class="meta">
        <span class="badge">${p.type.toUpperCase()}</span>
        <span class="badge violet">${escapeHtml(p.category)}</span>
        <span class="badge pink">${escapeHtml(p.author)}</span>
        <span>${fmt(p.created_at)}</span>
      </div>
      <h3>${escapeHtml(p.title)}</h3>
      <p>${p.type === "blog" ? renderContentWithLinks(p.content) : escapeHtml(p.content).replace(/\n/g,"<br>")}</p>`;

    card.innerHTML = album ? body : `${body}
      <div class="replyBox">
        <textarea class="input" rows="2" maxlength="2000" placeholder="Reply… (timestamped)"></textarea>
        <button class="btn" data-reply="${p.id}">Reply</button>
      </div>
      <div class="comments" data-comments="${p.id}"></div>`;

    if (album) card.querySelector(`[data-album="${p.id}"]`).append(HubAlbum.mount(p));
    else appendSafeImage(card, p.image_url);
    container.appendChild(card);

    if (!album) {
      const btn = card.querySelector(`[data-reply="${p.id}"]`);
      const ta = card.querySelector("textarea");
      btn.onclick = () => addComment(p.id, ta);
      loadComments(p.id);
    }
  });

  el("pageInfo").textContent = `Showing ${offset + 1}–${offset + filtered.length}`;
}

function safeHttpsUrl(value){
  try {
    const url = new URL(String(value || "").trim());
    if (url.protocol !== "https:" || url.username || url.password) return "";
    return url.href;
  } catch {
    return "";
  }
}

function appendSafeImage(card, imageUrl){
  const src = safeHttpsUrl(imageUrl);
  if (!src) return;
  const hero = document.createElement("div");
  hero.className = "hero";
  const img = document.createElement("img");
  img.src = src;
  img.alt = "";
  img.loading = "lazy";
  img.decoding = "async";
  hero.appendChild(img);
  const heading = card.querySelector("h3");
  if (heading) heading.after(hero);
  else card.appendChild(hero);
}

function escapeHtml(s){
  return String(s)
    .replaceAll("&","&amp;")
    .replaceAll("<","&lt;")
    .replaceAll(">","&gt;")
    .replaceAll('"',"&quot;")
    .replaceAll("'","&#039;");
}

function sanitizeHttpUrl(rawUrl){
  try{
    const parsed = new URL(rawUrl);
    if(parsed.protocol !== "http:" && parsed.protocol !== "https:") return null;
    return parsed.href;
  }catch(e){
    return null;
  }
}

function renderContentWithLinks(text){
  const source = String(text || "");
  const tokenRegex = /\[([^\]]+)\]\((https?:\/\/[^\s)]+)\)|(https?:\/\/[^\s<\]\["']+)/gi;
  const parts = [];
  let lastIndex = 0;

  function pushEscaped(chunk){
    if(!chunk) return;
    parts.push(escapeHtml(chunk).replace(/\n/g, "<br>"));
  }

  let m;
  while((m = tokenRegex.exec(source)) !== null){
    pushEscaped(source.slice(lastIndex, m.index));

    if(m[1] && m[2]){
      const linkText = escapeHtml(m[1]);
      const safeUrl = sanitizeHttpUrl(m[2]);
      if(safeUrl){
        parts.push(`<a href="${escapeHtml(safeUrl)}" target="_blank" rel="noopener noreferrer">${linkText}</a>`);
      }else{
        pushEscaped(m[0]);
      }
      lastIndex = tokenRegex.lastIndex;
      continue;
    }

    const fullUrl = m[3] || "";
    const trimmedUrl = fullUrl.replace(/[),.!?;:]+$/g, "");
    const trailing = fullUrl.slice(trimmedUrl.length);
    const safeUrl = sanitizeHttpUrl(trimmedUrl);

    if(safeUrl){
      const safeHref = escapeHtml(safeUrl);
      const safeLabel = escapeHtml(trimmedUrl);
      parts.push(`<a href="${safeHref}" target="_blank" rel="noopener noreferrer">${safeLabel}</a>`);
      pushEscaped(trailing);
    }else{
      pushEscaped(fullUrl);
    }

    lastIndex = tokenRegex.lastIndex;
  }

  pushEscaped(source.slice(lastIndex));
  return parts.join("");
}

// wire UI
document.querySelectorAll(".tab").forEach(b => b.onclick = () => setActiveTab(b.dataset.tab));
el("publishBtn").onclick = createForumPost;
el("publishAlbumBtn").onclick = createAlbumCard;
el("albumUpload").onclick = uploadAlbumCover;
el("albumImageFile").addEventListener("change", syncAlbumFileName);
el("albumFields").querySelectorAll("[data-listen]").forEach((input) => {
  input.addEventListener("input", scheduleListenCheck);
});
el("modeQuestion").onclick = () => setComposerMode("question");
el("modeAlbum").onclick = () => setComposerMode("album");
el("refreshBtn").onclick = () => {
  if (albumFeed) freshAlbumSeed();
  loadPosts();
};

let searchTimer = 0;
el("search").addEventListener("input", (e) => {
  searchTerm = e.target.value;
  offset = 0;
  clearTimeout(searchTimer);
  searchTimer = setTimeout(loadPosts, 250);
});

el("prevBtn").onclick = () => { offset = Math.max(0, offset - limit); loadPosts(); };
el("nextBtn").onclick = () => { offset += limit; loadPosts(); };

fillCategorySelect();
fillGenreSelect();
setActiveTab("forum");
syncComposer();
window.matchMedia("(max-width: 920px)").addEventListener("change", syncComposer);
el("createPanel").querySelector(".composer-summary").addEventListener("click", () => {
  el("createPanel").dataset.touched = "1";
});

try{
  localStorage.removeItem("dabz_admin_token");
}catch(e){ /* public pages no longer keep an admin token */ }

function syncComposer() {
  const panel = el("createPanel");
  if (!panel) return;
  const mobile = window.matchMedia("(max-width: 920px)").matches;
  if (!mobile) panel.open = true;
  else if (!panel.dataset.touched) panel.open = false;
}

function freshAlbumSeed() {
  albumSeed = `${Date.now().toString(36)}${Math.random().toString(36).slice(2, 10)}`;
}

function setComposerMode(mode) {
  const album = mode === "album";
  el("questionFields").classList.toggle("hidden", album);
  el("albumFields").classList.toggle("hidden", !album);
  el("modeQuestion").classList.toggle("active", !album);
  el("modeAlbum").classList.toggle("active", album);
  el("categoryField").classList.toggle("hidden", album);
}

function albumLinks() {
  return {
    spotify: el("linkSpotify").value.trim(),
    apple: el("linkApple").value.trim(),
    youtube: el("linkYoutube").value.trim(),
    youtubeMusic: el("linkYoutubeMusic").value.trim(),
    amazon: el("linkAmazon").value.trim(),
    deezer: el("linkDeezer").value.trim(),
    tidal: el("linkTidal").value.trim(),
    soundcloud: el("linkSoundcloud").value.trim(),
    audiomack: el("linkAudiomack").value.trim(),
    boomplay: el("linkBoomplay").value.trim(),
    bandcamp: el("linkBandcamp").value.trim()
  };
}

let listenCheckTimer = 0;
let listenCheckSeq = 0;

function listenStatusEl(key) {
  return document.querySelector(`[data-listen-status="${key}"]`);
}

function setListenCheck(key, state, message) {
  const node = listenStatusEl(key);
  if (!node) return;
  node.className = `listen-check${state ? ` ${state}` : ""}`;
  node.textContent = message || "";
}

function clearListenChecks() {
  for (const node of document.querySelectorAll("[data-listen-status]")) {
    node.className = "listen-check";
    node.textContent = "";
  }
}

function filledListenLinks() {
  const links = albumLinks();
  return Object.fromEntries(Object.entries(links).filter(([, value]) => value));
}

async function checkListenLinks() {
  const links = filledListenLinks();
  const keys = Object.keys(links);
  for (const input of document.querySelectorAll("[data-listen]")) {
    const key = input.dataset.listen;
    if (!links[key]) setListenCheck(key, "", "");
    else setListenCheck(key, "wait", "Checking…");
  }
  if (!keys.length) return;
  const seq = ++listenCheckSeq;
  try {
    const res = await fetch(`${API_BASE}/api/forum/listen-check`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ links })
    });
    const data = await res.json().catch(() => ({}));
    if (seq !== listenCheckSeq) return;
    if (!res.ok) {
      for (const key of keys) setListenCheck(key, "bad", data.error || "Could not check this link.");
      return;
    }
    const byKey = new Map((data.results || []).map((result) => [result.key, result]));
    let live = 0;
    for (const key of keys) {
      const result = byKey.get(key);
      if (result && result.ok) {
        live += 1;
        setListenCheck(key, "live", "Live");
      } else {
        setListenCheck(key, "bad", (result && result.error) || "Not found");
      }
    }
    if (live) setAlbumStatus("A listen link is live. You can post this card.");
    else setAlbumStatus("None of the listen links could be confirmed yet.");
  } catch (err) {
    console.error(err);
    if (seq !== listenCheckSeq) return;
    for (const key of keys) setListenCheck(key, "bad", "Could not check this link.");
  }
}

function scheduleListenCheck() {
  clearTimeout(listenCheckTimer);
  listenCheckTimer = setTimeout(checkListenLinks, 700);
}

function setAlbumStatus(message, existingId) {
  const status = el("albumStatus");
  status.textContent = message;
  if (!existingId) return;
  status.append(" ");
  const link = document.createElement("a");
  link.href = `card.html?id=${existingId}`;
  link.target = "_blank";
  link.rel = "noopener noreferrer";
  link.textContent = "Open the existing card";
  status.append(link);
}

function syncAlbumFileName() {
  const file = el("albumImageFile").files[0];
  el("albumImageFileName").textContent = file ? file.name : "No file chosen";
}

let uploadedCover = { key: "", url: "" };
let coverUploadBusy = false;

function coverFileKey(file) {
  return `${file.name}:${file.size}:${file.lastModified}`;
}

async function uploadAlbumCover() {
  const file = el("albumImageFile").files[0];
  if (!file) return setAlbumStatus("Choose a cover image.");
  if (file.size > 6 * 1024 * 1024) return setAlbumStatus("Cover must be 6 MB or smaller.");
  const key = coverFileKey(file);
  if (uploadedCover.key === key && uploadedCover.url && el("albumImage").value.trim() === uploadedCover.url) {
    return setAlbumStatus("Cover ready.");
  }
  if (coverUploadBusy) return;
  const button = el("albumUpload");
  coverUploadBusy = true;
  button.disabled = true;
  setAlbumStatus("Uploading cover…");
  try {
    const image_base64 = await new Promise((resolve, reject) => {
      const reader = new FileReader();
      reader.onload = () => resolve(reader.result);
      reader.onerror = () => reject(reader.error);
      reader.readAsDataURL(file);
    });
    const res = await fetch(`${API_BASE}/api/forum/cover`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ image_base64 })
    });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) return setAlbumStatus(data.error || "Cover upload failed.");
    uploadedCover = { key, url: data.url || "" };
    el("albumImage").value = uploadedCover.url;
    setAlbumStatus("Cover ready.");
  } catch (err) {
    console.error(err);
    setAlbumStatus("Cover upload failed.");
  } finally {
    coverUploadBusy = false;
    button.disabled = false;
  }
}

async function createAlbumCard() {
  const title = el("albumTitle").value.trim();
  const author = el("albumArtist").value.trim();
  const content = el("albumNote").value.trim();
  const image_url = el("albumImage").value.trim();
  const genre = el("albumGenre").value;
  if (!title || !author || !content) return setAlbumStatus("Add a title, artist, and a short note.");
  if (!genre) return setAlbumStatus("Choose a genre.");
  if (!image_url) return setAlbumStatus("Add a cover image.");
  if (!Object.keys(filledListenLinks()).length) return setAlbumStatus("Add at least one listen link.");
  const button = el("publishAlbumBtn");
  if (button.disabled) return;
  button.disabled = true;
  setAlbumStatus("Checking listen links…");
  try {
    const res = await fetch(`${API_BASE}/api/posts`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        type: "forum",
        category: "Releases",
        title,
        content,
        author,
        image_url,
        card: { kind: el("albumKind").value, genre, links: albumLinks() }
      })
    });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) return setAlbumStatus(data.error || "Could not post the album card.", data.existing_id);
    el("albumTitle").value = "";
    el("albumGenre").value = "";
    el("albumNote").value = "";
    el("albumImage").value = "";
    el("albumImageFile").value = "";
    uploadedCover = { key: "", url: "" };
    syncAlbumFileName();
    for (const input of el("albumFields").querySelectorAll(".listen-fields input")) input.value = "";
    clearListenChecks();
    setAlbumStatus("Posted to the forum.");
    albumFeed = true;
    albumGenre = genre;
    currentCategory = "";
    freshAlbumSeed();
    setActiveTab("forum");
  } catch (err) {
    console.error(err);
    setAlbumStatus("Could not post the album card.");
  } finally {
    button.disabled = false;
  }
}
