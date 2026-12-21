(function () {
  const pageMsg = document.getElementById("pageMsg");
  const list = document.getElementById("releaseList");
  const createPanel = document.getElementById("createPanel");
  const releaseTemplate = document.getElementById("releaseTemplate");
  const searchBar = document.getElementById("playbackSearch");
  const searchInput = document.getElementById("playbackSearchInput");
  const searchClear = document.getElementById("playbackSearchClear");
  const searchMeta = document.getElementById("playbackSearchMeta");
  let releases = [];
  let searchQuery = "";
  let searchFrame = 0;
  const expandedReleaseIds = new Set();

  function normalizeQuery(value) {
    return String(value || "").trim().toLowerCase().replace(/\s+/g, " ");
  }

  function releaseHaystack(release) {
    return [
      release.title,
      release.description,
      release.releaseType === "album" ? "album" : "single",
      ...(release.tracks || []).map((track) => track.title)
    ].join(" ").toLowerCase();
  }

  function matchingReleases() {
    const query = normalizeQuery(searchQuery);
    if (!query) return releases;
    const parts = query.split(" ");
    return releases.filter((release) => {
      const haystack = releaseHaystack(release);
      return parts.every((part) => haystack.includes(part));
    });
  }

  function matchedTrackTitle(release) {
    const query = normalizeQuery(searchQuery);
    if (!query) return "";
    const title = String(release.title || "").toLowerCase();
    if (query.split(" ").every((part) => title.includes(part))) return "";
    const hit = (release.tracks || []).find((track) => {
      const trackTitle = String(track.title || "").toLowerCase();
      return query.split(" ").every((part) => trackTitle.includes(part) || title.includes(part) || String(release.description || "").toLowerCase().includes(part));
    });
    if (!hit) return "";
    const trackTitle = String(hit.title || "").toLowerCase();
    return query.split(" ").some((part) => trackTitle.includes(part)) ? hit.title : "";
  }

  function syncSearchChrome(visibleCount) {
    const hasLibrary = releases.length > 0;
    searchBar.hidden = !hasLibrary;
    const query = normalizeQuery(searchQuery);
    searchClear.hidden = !query;
    if (!hasLibrary) {
      searchMeta.textContent = "";
      return;
    }
    if (!query) {
      searchMeta.textContent = releases.length === 1 ? "1 release in your library" : releases.length + " releases in your library";
      return;
    }
    searchMeta.textContent = visibleCount === 1
      ? "1 match for “" + searchQuery.trim() + "”"
      : visibleCount + " matches for “" + searchQuery.trim() + "”";
  }

  function setSearchQuery(value, focusInput) {
    searchQuery = String(value || "");
    if (searchInput.value !== searchQuery) searchInput.value = searchQuery;
    render();
    if (focusInput) searchInput.focus();
  }

  function setMessage(text, error = false) {
    pageMsg.textContent = text || "";
    pageMsg.className = "msg" + (error ? " err" : " ok");
  }

  function upload(path, formData, method = "POST", onProgress) {
    return new Promise((resolve, reject) => {
      const request = new XMLHttpRequest();
      const startedAt = Date.now();
      const base = (window.LB_UPLOAD_API_BASE ?? window.LB_API_BASE ?? "").replace(/\/$/, "");
      request.open(method, base + path);
      request.withCredentials = true;
      const token = window.LB.getToken();
      if (token) request.setRequestHeader("Authorization", "Bearer " + token);
      request.upload.addEventListener("progress", (event) => {
        if (!event.lengthComputable || typeof onProgress !== "function") return;
        const elapsed = (Date.now() - startedAt) / 1000;
        const rate = event.loaded / Math.max(elapsed, 0.1);
        const remaining = rate ? Math.max(0, (event.total - event.loaded) / rate) : 0;
        onProgress({ percent: Math.round((event.loaded / event.total) * 100), remaining });
      });
      request.addEventListener("error", () => reject(new Error("Network error. Check your connection and try again.")));
      request.addEventListener("timeout", () => reject(new Error("Upload timed out. Please try again.")));
      request.timeout = 10 * 60 * 1000;
      request.addEventListener("load", () => {
        let data = {};
        try { data = JSON.parse(request.responseText || "{}"); } catch { /* non-JSON server error */ }
        if (request.status < 200 || request.status >= 300) {
          reject(new Error(data.error || "Upload failed. Please try again."));
          return;
        }
        resolve(data);
      });
      request.send(formData);
    });
  }

  function uploadLabel(progress) {
    if (progress.percent < 100) {
      const eta = progress.remaining > 1 ? " · about " + Math.ceil(progress.remaining) + "s left" : "";
      return "Uploading " + progress.percent + "%" + eta;
    }
    return "Upload received · processing...";
  }

  async function copyLink(text, input, button) {
    try {
      if (navigator.clipboard && window.isSecureContext) {
        await navigator.clipboard.writeText(text);
      } else {
        input.focus();
        input.select();
        if (!document.execCommand("copy")) throw new Error("Copy unavailable");
      }
      button.textContent = "Copied";
      setTimeout(() => { button.textContent = "Copy link"; }, 1800);
    } catch {
      input.focus();
      input.select();
      dabzPrompt("Press Ctrl/Cmd+C to copy this link.", text, { title: "Playback link", okText: "Done" });
    }
  }

  function formatDuration(seconds) {
    const value = Number(seconds || 0);
    if (!value) return "";
    return Math.floor(value / 60) + ":" + String(value % 60).padStart(2, "0");
  }

  function playLabel(count) {
    const value = Number(count || 0);
    return value + (value === 1 ? " play" : " plays");
  }

  document.addEventListener("play", (event) => {
    if (event.target.tagName !== "AUDIO") return;
    document.querySelectorAll("audio").forEach((audio) => {
      if (audio !== event.target) audio.pause();
    });
  }, true);

  function recordPlay(audio, track, countElement) {
    audio.addEventListener("play", () => {
      if (window.DabzAnalytics) window.DabzAnalytics.track("playback_play");
      fetch(track.playUrl, { method: "POST", credentials: "omit" })
        .then((response) => response.ok ? response.json() : null)
        .then((data) => {
          if (!data || data.playCount == null) return;
          track.playCount = data.playCount;
          countElement.textContent = formatDuration(track.durationSeconds) + " · " + playLabel(data.playCount);
        })
        .catch(() => {});
    });
  }

  function render() {
    list.innerHTML = "";
    const visible = matchingReleases();
    syncSearchChrome(visible.length);
    if (!releases.length) {
      list.innerHTML = '<div class="playback-empty"><div class="empty-note">Your Playback library is ready for its first release.</div><button class="btn small" id="emptyNewBtn" type="button">Create a release</button></div>';
      document.getElementById("emptyNewBtn").addEventListener("click", openCreate);
      return;
    }
    if (!visible.length) {
      list.innerHTML = '<div class="playback-empty"><div class="empty-note">No past releases match that search.</div><button class="btn small" id="emptyClearBtn" type="button">Clear search</button></div>';
      document.getElementById("emptyClearBtn").addEventListener("click", () => setSearchQuery("", true));
      return;
    }
    [
      ["Albums", visible.filter((release) => release.releaseType === "album")],
      ["Singles", visible.filter((release) => release.releaseType !== "album")]
    ].forEach(([label, items]) => {
      if (!items.length) return;
      const shelf = document.createElement("section");
      shelf.className = "release-shelf";
      const heading = document.createElement("div");
      heading.className = "release-shelf-heading";
      const title = document.createElement("h2");
      title.textContent = label;
      const count = document.createElement("span");
      count.textContent = `${items.length} ${items.length === 1 ? "release" : "releases"}`;
      heading.append(title, count);
      const grid = document.createElement("div");
      grid.className = "release-grid";
      items.forEach((release) => grid.appendChild(renderRelease(release)));
      shelf.append(heading, grid);
      list.appendChild(shelf);
    });
  }

  function renderRelease(release) {
    const card = releaseTemplate.content.firstElementChild.cloneNode(true);
    const image = card.querySelector(".release-art img");
    const mark = card.querySelector(".release-art-mark");
    const type = card.querySelector(".release-type");
    const title = card.querySelector(".release-title");
    const description = card.querySelector(".release-description");
    const share = card.querySelector(".share-btn");
    const preview = card.querySelector(".preview-release");
    const deleteRelease = card.querySelector(".delete-release");
    const editRelease = card.querySelector(".edit-release");
    const releaseEdit = card.querySelector(".release-edit");
    const releaseEditTitle = card.querySelector(".release-edit-title");
    const releaseEditDescription = card.querySelector(".release-edit-description");
    const releaseEditMsg = card.querySelector(".release-edit-msg");
    const shareBox = card.querySelector(".release-share");
    const shareInput = shareBox.querySelector("input");
    const coverInput = card.querySelector(".cover-input");
    const trackForm = card.querySelector(".track-form");
    const trackInput = card.querySelector(".track-input");
    const trackTitle = card.querySelector(".track-title");
    const trackList = card.querySelector(".track-list");
    const coverStatus = card.querySelector(".cover-status");
    const trackStatus = card.querySelector(".track-status");
    const trackCount = card.querySelector(".release-track-count");
    const management = card.querySelector(".release-management");
    let orderSaveInProgress = false;

    title.textContent = release.title;
    type.textContent = release.releaseType === "album" ? "Album" : "Single";
    const tracks = release.tracks || [];
    const trackHit = matchedTrackTitle(release);
    trackCount.textContent = `${tracks.length} ${tracks.length === 1 ? "track" : "tracks"}` + (trackHit ? " · Track match: " + trackHit : "");
    management.open = expandedReleaseIds.has(String(release.id));
    management.addEventListener("toggle", () => {
      if (management.open) expandedReleaseIds.add(String(release.id));
      else expandedReleaseIds.delete(String(release.id));
    });
    description.textContent = release.description || "";
    description.hidden = !release.description;
    shareInput.value = release.shareUrl;
    if (release.coverUrl) {
      image.src = release.coverUrl;
      image.hidden = false;
      mark.hidden = true;
    } else {
      image.hidden = true;
    }

    share.addEventListener("click", () => { shareBox.hidden = !shareBox.hidden; });
    preview.addEventListener("click", () => {
      window.open(release.shareUrl, "_blank", "noopener,noreferrer");
    });
    editRelease.addEventListener("click", () => {
      releaseEdit.hidden = !releaseEdit.hidden;
      releaseEditTitle.value = release.title;
      releaseEditDescription.value = release.description || "";
      if (!releaseEdit.hidden) releaseEditTitle.focus();
    });
    card.querySelector(".cancel-release-edit").addEventListener("click", () => { releaseEdit.hidden = true; });
    releaseEdit.addEventListener("submit", async (event) => {
      event.preventDefault();
      releaseEditMsg.textContent = "Saving...";
      try {
        const data = await window.LB.apiFetch("/api/playback/releases/" + release.id, {
          method: "PUT",
          body: JSON.stringify({ title: releaseEditTitle.value, description: releaseEditDescription.value })
        });
        Object.assign(release, data.release);
        render();
      } catch (err) { releaseEditMsg.textContent = err.message; releaseEditMsg.className = "msg err release-edit-msg"; }
    });
    deleteRelease.addEventListener("click", async () => {
      if (!(await dabzConfirm("This release and all its tracks will be permanently deleted. This cannot be undone.", { title: "Delete release?", okText: "Delete" }))) return;
      try {
        await window.LB.apiFetch("/api/playback/releases/" + release.id, { method: "DELETE" });
        expandedReleaseIds.delete(String(release.id));
        releases = releases.filter((entry) => entry.id !== release.id);
        render();
      } catch (err) { setMessage(err.message, true); }
    });
    shareBox.querySelector(".copy-btn").addEventListener("click", async () => {
      await copyLink(release.shareUrl, shareInput, shareBox.querySelector(".copy-btn"));
    });
    coverInput.addEventListener("change", async () => {
      const file = coverInput.files[0];
      if (!file) return;
      coverStatus.className = "upload-status is-loading";
      coverStatus.textContent = "Preparing cover upload...";
      try {
        const form = new FormData();
        form.append("cover", file);
        const data = await upload("/api/playback/releases/" + release.id + "/cover", form, "PUT", (progress) => {
          coverStatus.textContent = progress.percent < 100 ? uploadLabel(progress) : "Upload received · saving cover...";
        });
        Object.assign(release, data.release);
        render();
      } catch (err) {
        coverStatus.className = "upload-status is-error";
        coverStatus.textContent = err.message;
      }
    });
    trackInput.addEventListener("change", async () => {
      const file = trackInput.files[0];
      if (!file) return;
      trackForm.classList.add("is-uploading");
      trackStatus.className = "upload-status is-loading";
      trackStatus.textContent = "Preparing track upload...";
      try {
        const form = new FormData();
        form.append("audio", file);
        form.append("title", trackTitle.value.trim());
        const data = await upload("/api/playback/releases/" + release.id + "/tracks", form, "POST", (progress) => {
          trackStatus.textContent = uploadLabel(progress);
        });
        release.tracks.push(data.track);
        trackTitle.value = "";
        render();
      } catch (err) {
        trackStatus.className = "upload-status is-error";
        trackStatus.textContent = err.message;
      }
      finally { trackForm.classList.remove("is-uploading"); trackInput.value = ""; }
    });

    tracks.forEach((track) => {
      const item = document.createElement("li");
      item.className = "track-row";
      item.draggable = true;
      item.dataset.id = track.id;
      item.innerHTML = '<span class="drag-handle" title="Drag to reorder" aria-hidden="true">⠿</span><span class="track-number"></span><div class="track-meta"><b></b><small></small><span class="replace-status" aria-live="polite"></span></div><div class="track-order-controls"><button class="track-move-up" type="button" aria-label="Move track up" title="Move track up">↑</button><button class="track-move-down" type="button" aria-label="Move track down" title="Move track down">↓</button></div><button class="track-edit" type="button" title="Rename track">Edit</button><button class="track-mix-toggle" type="button" aria-expanded="false">Mix</button><label class="track-replace">Replace audio<input class="replace-audio-input" type="file" accept="audio/mpeg,audio/wav,audio/ogg,audio/flac,audio/mp4,audio/aac,audio/x-m4a" hidden /></label><div class="track-controls"><audio controls preload="none"></audio><button class="repeat-track" type="button" aria-pressed="false">Repeat</button></div><button class="track-delete" type="button" title="Delete track" aria-label="Delete track">&times;</button><section class="track-mix-panel" hidden><div class="track-mix-heading"><strong>Track EQ</strong><button class="track-mix-bypass" type="button" aria-pressed="false">Bypass</button></div><div class="track-mix-bands"><label>Low <output>0 dB</output><input class="mix-low" type="range" min="-12" max="12" step="0.5" value="0" /></label><label>Mid <output>0 dB</output><input class="mix-mid" type="range" min="-12" max="12" step="0.5" value="0" /></label><label>High <output>0 dB</output><input class="mix-high" type="range" min="-12" max="12" step="0.5" value="0" /></label></div><div class="track-mix-footer"><button class="track-mix-reset" type="button">Reset</button><button class="btn small track-mix-save" type="button">Save mix</button><span class="track-mix-status" aria-live="polite"></span></div></section>';
      item.querySelector(".track-number").textContent = track.trackNumber;
      item.querySelector("b").textContent = track.title;
      const moveUp = item.querySelector(".track-move-up");
      const moveDown = item.querySelector(".track-move-down");
      moveUp.setAttribute("aria-label", `Move ${track.title} up`);
      moveDown.setAttribute("aria-label", `Move ${track.title} down`);
      moveUp.disabled = Number(track.trackNumber) <= 1;
      moveDown.disabled = Number(track.trackNumber) >= tracks.length;
      const trackInfo = item.querySelector("small");
      const audio = item.querySelector("audio");
      const repeat = item.querySelector(".repeat-track");
      const replaceInput = item.querySelector(".replace-audio-input");
      const replaceStatus = item.querySelector(".replace-status");
      trackInfo.textContent = formatDuration(track.durationSeconds) + " · " + playLabel(track.playCount);
      audio.src = track.audioUrl;
      const player = window.LBPlaybackPlayer.mount(audio, {
        mixSettings: track.mixSettings,
        metadata: { title: track.title, album: release.title, artwork: release.coverUrl }
      });
      const mixToggle = item.querySelector(".track-mix-toggle");
      const mixPanel = item.querySelector(".track-mix-panel");
      const mixBypass = item.querySelector(".track-mix-bypass");
      const mixStatus = item.querySelector(".track-mix-status");
      const mixSave = item.querySelector(".track-mix-save");
      const mixControls = {
        lowDb: item.querySelector(".mix-low"),
        midDb: item.querySelector(".mix-mid"),
        highDb: item.querySelector(".mix-high")
      };
      let mixSettings = { lowDb: 0, midDb: 0, highDb: 0, bypass: false, ...(track.mixSettings || {}) };
      function renderMixControls() {
        Object.entries(mixControls).forEach(([key, input]) => {
          input.value = mixSettings[key];
          input.previousElementSibling.textContent = `${mixSettings[key]} dB`;
        });
        mixBypass.setAttribute("aria-pressed", String(mixSettings.bypass));
        mixBypass.classList.toggle("active", mixSettings.bypass);
      }
      function previewMix(unsaved = true) {
        player.mixer.setMixSettings(mixSettings);
        renderMixControls();
        if (unsaved) mixStatus.textContent = "Preview · not saved";
      }
      if (!player.mixer.supported) {
        mixToggle.disabled = true;
        mixToggle.title = "Web Audio EQ is not supported in this browser";
      }
      mixToggle.addEventListener("click", (event) => {
        event.stopPropagation();
        mixPanel.hidden = !mixPanel.hidden;
        mixToggle.setAttribute("aria-expanded", String(!mixPanel.hidden));
        if (!mixPanel.hidden) renderMixControls();
      });
      Object.entries(mixControls).forEach(([key, input]) => {
        input.addEventListener("input", () => {
          mixSettings[key] = Number(input.value);
          previewMix();
        });
      });
      mixBypass.addEventListener("click", () => {
        mixSettings.bypass = !mixSettings.bypass;
        previewMix();
      });
      item.querySelector(".track-mix-reset").addEventListener("click", () => {
        mixSettings = { lowDb: 0, midDb: 0, highDb: 0, bypass: false };
        previewMix();
      });
      mixSave.addEventListener("click", async () => {
        mixSave.disabled = true;
        mixStatus.textContent = "Saving…";
        try {
          const data = await window.LB.apiFetch(`/api/playback/releases/${release.id}/tracks/${track.id}/mix`, {
            method: "PUT",
            body: JSON.stringify({ mixSettings })
          });
          track.mixSettings = data.track.mixSettings;
          mixSettings = { ...track.mixSettings };
          previewMix(false);
          mixStatus.textContent = "Saved · shared listeners hear this mix";
        } catch (err) {
          mixStatus.textContent = err.message || "Could not save mix.";
        } finally {
          mixSave.disabled = false;
        }
      });
      renderMixControls();
      repeat.addEventListener("click", () => {
        audio.loop = !audio.loop;
        repeat.classList.toggle("active", audio.loop);
        repeat.setAttribute("aria-pressed", String(audio.loop));
      });
      recordPlay(audio, track, trackInfo);
      replaceInput.addEventListener("change", async () => {
        const file = replaceInput.files[0];
        if (!file) return;
        replaceStatus.className = "replace-status is-loading";
        replaceStatus.textContent = "Preparing replacement...";
        try {
          const form = new FormData();
          form.append("audio", file);
          const data = await upload("/api/playback/releases/" + release.id + "/tracks/" + track.id + "/audio", form, "PUT", (progress) => {
            replaceStatus.textContent = progress.percent < 100 ? uploadLabel(progress) : "Upload received · saving audio...";
          });
          Object.assign(track, data.track);
          render();
        } catch (err) {
          replaceStatus.className = "replace-status is-error";
          replaceStatus.textContent = err.message;
        } finally { replaceInput.value = ""; }
      });
      item.querySelector(".track-edit").addEventListener("click", async (event) => {
        event.stopPropagation();
        const title = await dabzPrompt("Track name", track.title, { title: "Rename track" });
        if (title == null || !title.trim() || title.trim() === track.title) return;
        try {
          const data = await window.LB.apiFetch("/api/playback/releases/" + release.id + "/tracks/" + track.id, {
            method: "PUT", body: JSON.stringify({ title: title.trim() })
          });
          Object.assign(track, data.track);
          render();
        } catch (err) { setMessage(err.message, true); }
      });
      item.querySelector(".track-delete").addEventListener("click", async (event) => {
        event.stopPropagation();
        if (!(await dabzConfirm('"' + track.title + '" will be removed from this release.', { title: "Delete track?", okText: "Delete" }))) return;
        try {
          await window.LB.apiFetch("/api/playback/releases/" + release.id + "/tracks/" + track.id, { method: "DELETE" });
          release.tracks = release.tracks.filter((entry) => entry.id !== track.id);
          release.tracks.forEach((entry, index) => { entry.trackNumber = index + 1; });
          render();
        } catch (err) { setMessage(err.message, true); }
      });
      item.addEventListener("pointerdown", (event) => {
        item.draggable = !event.target.closest(".track-mix-panel, .track-controls, input, button, audio, label");
      });
      item.addEventListener("pointerup", () => { item.draggable = true; });
      item.addEventListener("pointercancel", () => { item.draggable = true; });
      item.addEventListener("dragstart", (event) => {
        if (!item.draggable) { event.preventDefault(); return; }
        item.classList.add("dragging");
      });
      function syncTrackOrder() {
        const ids = [...trackList.children].map((row) => Number(row.dataset.id));
        release.tracks.sort((a, b) => ids.indexOf(a.id) - ids.indexOf(b.id));
        release.tracks.forEach((entry, index) => { entry.trackNumber = index + 1; });
        [...trackList.children].forEach((row, index, rows) => {
          row.querySelector(".track-number").textContent = index + 1;
          row.querySelector(".track-move-up").disabled = index === 0;
          row.querySelector(".track-move-down").disabled = index === rows.length - 1;
        });
      }
      async function saveTrackOrder(previousOrder) {
        const ids = [...trackList.children].map((row) => Number(row.dataset.id));
        orderSaveInProgress = true;
        [...trackList.children].forEach((row) => {
          row.draggable = false;
          row.querySelectorAll(".track-order-controls button").forEach((button) => { button.disabled = true; });
        });
        try {
          await window.LB.apiFetch("/api/playback/releases/" + release.id + "/tracks/order", {
            method: "PUT",
            body: JSON.stringify({ trackIds: ids })
          });
        } catch (err) {
          release.tracks.sort((a, b) => previousOrder.indexOf(a.id) - previousOrder.indexOf(b.id));
          release.tracks.forEach((entry, index) => { entry.trackNumber = index + 1; });
          render();
          setMessage(err.message || "Could not save the new track order.", true);
        } finally {
          orderSaveInProgress = false;
          [...trackList.children].forEach((row, index, rows) => {
            row.draggable = true;
            row.querySelector(".track-move-up").disabled = index === 0;
            row.querySelector(".track-move-down").disabled = index === rows.length - 1;
          });
        }
      }
      async function moveTrack(direction) {
        if (orderSaveInProgress) return;
        const previousOrder = release.tracks.map((entry) => entry.id);
        const rows = [...trackList.children];
        const currentIndex = rows.indexOf(item);
        const target = rows[currentIndex + direction];
        if (!target) return;
        if (direction < 0) trackList.insertBefore(item, target);
        else trackList.insertBefore(target, item);
        syncTrackOrder();
        await saveTrackOrder(previousOrder);
      }
      item.querySelector(".track-move-up").addEventListener("click", () => moveTrack(-1));
      item.querySelector(".track-move-down").addEventListener("click", () => moveTrack(1));
      item.addEventListener("dragend", async () => {
        item.classList.remove("dragging");
        if (orderSaveInProgress) return;
        const previousOrder = release.tracks.map((entry) => entry.id);
        syncTrackOrder();
        if (previousOrder.some((id, index) => release.tracks[index]?.id !== id)) {
          await saveTrackOrder(previousOrder);
        }
      });
      item.addEventListener("dragover", (event) => {
        event.preventDefault();
        const dragging = trackList.querySelector(".dragging");
        if (dragging && dragging !== item) trackList.insertBefore(dragging, item);
      });
      trackList.appendChild(item);
    });
    return card;
  }

  function openCreate() {
    createPanel.hidden = false;
    document.getElementById("releaseTitle").focus();
  }

  async function load() {
    if (!(await window.LB.ready())) { location.replace("login.html"); return; }
    try {
      releases = (await window.LB.apiFetch("/api/playback")).releases || [];
      render();
    } catch (err) {
      if (err.status === 401) { location.replace("login.html"); return; }
      setMessage(err.message, true);
    }
  }

  document.getElementById("newReleaseBtn").addEventListener("click", openCreate);
  document.getElementById("createClose").addEventListener("click", () => { createPanel.hidden = true; });
  searchInput.addEventListener("input", () => {
    searchQuery = searchInput.value;
    cancelAnimationFrame(searchFrame);
    searchFrame = requestAnimationFrame(render);
  });
  searchInput.addEventListener("keydown", (event) => {
    if (event.key === "Escape") {
      event.preventDefault();
      setSearchQuery("", true);
    }
  });
  searchClear.addEventListener("click", () => setSearchQuery("", true));
  document.getElementById("releaseForm").addEventListener("submit", async (event) => {
    event.preventDefault();
    const message = document.getElementById("createMsg");
    message.textContent = "Creating...";
    try {
      const data = await window.LB.apiFetch("/api/playback/releases", { method: "POST", body: JSON.stringify({
        title: document.getElementById("releaseTitle").value,
        description: document.getElementById("releaseDescription").value,
        releaseType: document.getElementById("releaseType").value
      }) });
      releases.unshift(data.release);
      event.target.reset();
      createPanel.hidden = true;
      setSearchQuery("");
    } catch (err) { message.textContent = err.message; message.className = "msg err"; }
  });

  const share = new URLSearchParams(location.search).get("share");
  if (share) {
    location.replace("playback-share.html?share=" + encodeURIComponent(share));
  } else {
    load();
  }
})();
