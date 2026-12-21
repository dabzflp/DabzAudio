(function () {
  const form = document.getElementById("vocalEngineForm");
  const titleInput = document.getElementById("vocalTitle");
  const modeInput = document.getElementById("processingMode");
  const voiceOptions = document.getElementById("voiceConversionOptions");
  const voiceSelect = document.getElementById("voiceSelect");
  const pitchInput = document.getElementById("pitchShift");
  const pitchLabel = document.getElementById("pitchShiftLabel");
  const fileInput = document.getElementById("vocalAudio");
  const fileStatus = document.getElementById("vocalFileStatus");
  const modeDescription = document.getElementById("vocalModeDescription");
  const processButton = document.getElementById("processVocalButton");
  const formStatus = document.getElementById("vocalFormStatus");
  const costEstimate = document.getElementById("vocalCostEstimate");
  const creditBalance = document.getElementById("vocalCreditBalance");
  const libraryStatus = document.getElementById("vocalLibraryStatus");
  const generationList = document.getElementById("vocalGenerationList");
  const refreshButton = document.getElementById("refreshVocalTakesButton");
  const MAX_FILE_BYTES = 50 * 1024 * 1024;
  const MODES = {
    voice_conversion: {
      action: "vocal_conversion",
      description: "Convert the vocals in your uploaded song to a target voice while keeping its melody. Results vary by voice and singing style."
    },
    vocal_isolation: {
      action: "vocal_isolation",
      description: "Remove background noise from a vocal recording. This is not designed to separate vocals from a full instrumental mix."
    }
  };

  let creditCatalog = null;
  let currentBalance = null;
  let fileDuration = null;
  let fileIsValid = false;
  let processing = false;
  let fileSelectionVersion = 0;
  let previewUrl = null;
  const audioUrls = new Map();
  const directBase = (window.LB_DIRECT_API_BASE ?? window.LB_API_BASE ?? "").replace(/\/$/, "");

  function setFormStatus(message, { error = false, topUp = false, kind = "general" } = {}) {
    formStatus.replaceChildren();
    formStatus.classList.toggle("is-error", error);
    formStatus.dataset.kind = kind;
    if (message) formStatus.append(document.createTextNode(message));
    if (topUp) {
      if (message) formStatus.append(document.createTextNode(" "));
      const link = document.createElement("a");
      link.href = "subscription.html#aiCreditsPanel";
      link.textContent = "View or top up credits";
      formStatus.append(link);
    }
  }

  function selectedMode() {
    return MODES[modeInput.value] ? modeInput.value : "";
  }

  function formatBytes(bytes) {
    return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
  }

  function updatePitchLabel() {
    const semitones = Number(pitchInput.value);
    pitchLabel.textContent = `${semitones > 0 ? "+" : ""}${semitones} semitone${Math.abs(semitones) === 1 ? "" : "s"}`;
  }

  function updateMode() {
    const mode = selectedMode();
    voiceOptions.hidden = mode !== "voice_conversion";
    voiceSelect.required = mode === "voice_conversion";
    modeDescription.textContent = MODES[mode]?.description || "";
    updateCostEstimate();
  }

  function updateCreditBalance(balance) {
    if (!balance || !Number.isFinite(Number(balance.total))) return;
    currentBalance = Number(balance.total);
    creditBalance.textContent = `${currentBalance} available`;
    updateCostEstimate();
  }

  function costForCurrentFile() {
    if (!fileIsValid || fileDuration === null || !creditCatalog) return null;
    const action = MODES[selectedMode()]?.action;
    const creditsPerTenSeconds = Number(creditCatalog.costs?.[action]?.standard);
    if (!Number.isSafeInteger(creditsPerTenSeconds) || creditsPerTenSeconds < 1) return null;
    return Math.ceil(fileDuration / 10) * creditsPerTenSeconds;
  }

  function updateCostEstimate() {
    const cost = costForCurrentFile();
    if (cost === null) {
      costEstimate.textContent = fileIsValid
        ? "Credit cost is unavailable. Refresh your credits to try again."
        : "Choose a supported recording to see the credit estimate.";
      processButton.disabled = true;
      return;
    }
    const affordable = currentBalance !== null && currentBalance >= cost;
    const roundedSeconds = Math.ceil(fileDuration / 10) * 10;
    costEstimate.textContent = `Estimated cost: ${cost} credits for up to ${roundedSeconds} seconds.`;
    const voiceReady = selectedMode() !== "voice_conversion" || Boolean(voiceSelect.value);
    processButton.disabled = processing || !affordable || !voiceReady;
    if (!affordable && !processing) {
      setFormStatus("Not enough credits for this take.", { error: true, topUp: true, kind: "credits" });
    } else if (formStatus.dataset.kind === "credits") {
      setFormStatus("");
    }
  }

  function setFileError(message) {
    fileStatus.textContent = message;
    fileStatus.classList.add("is-error");
    fileIsValid = false;
    fileDuration = null;
    updateCostEstimate();
  }

  function resetFilePreview() {
    fileSelectionVersion += 1;
    fileIsValid = false;
    fileDuration = null;
    if (previewUrl) URL.revokeObjectURL(previewUrl);
    previewUrl = null;
    fileStatus.classList.remove("is-error");
  }

  function inspectSelectedFile() {
    resetFilePreview();
    const version = fileSelectionVersion;
    const file = fileInput.files?.[0];
    if (!file) {
      fileStatus.textContent = "Choose a recording to see its duration and credit estimate.";
      updateCostEstimate();
      return;
    }
    if (file.size > MAX_FILE_BYTES) {
      setFileError("Choose an audio file that is 50 MB or smaller.");
      return;
    }

    fileStatus.textContent = "Reading audio duration…";
    previewUrl = URL.createObjectURL(file);
    const probe = new Audio();
    probe.preload = "metadata";
    probe.onloadedmetadata = () => {
      if (version !== fileSelectionVersion) return;
      const duration = Number(probe.duration);
      if (previewUrl) URL.revokeObjectURL(previewUrl);
      previewUrl = null;
      if (!Number.isFinite(duration) || duration <= 0) {
        setFileError("Could not read this recording's duration. Try an MP3 or WAV file.");
        return;
      }
      if (duration > 60) {
        setFileError("Vocal recordings must be 60 seconds or shorter.");
        return;
      }
      fileDuration = duration;
      fileIsValid = true;
      fileStatus.textContent = `${file.name} · ${Math.ceil(duration)} seconds · ${formatBytes(file.size)}`;
      fileStatus.classList.remove("is-error");
      updateCostEstimate();
    };
    probe.onerror = () => {
      if (version !== fileSelectionVersion) return;
      if (previewUrl) URL.revokeObjectURL(previewUrl);
      previewUrl = null;
      setFileError("Could not read this recording's duration. Try an MP3 or WAV file.");
    };
    probe.src = previewUrl;
    updateCostEstimate();
  }

  function redirectForAuthError(error) {
    if (error?.status === 401) {
      window.LB.clearToken();
      location.assign("login.html");
      return true;
    }
    if (error?.status === 402 && error?.code === "SUBSCRIPTION_REQUIRED") {
      location.assign("subscription.html");
      return true;
    }
    if (error?.status === 428 && error?.code === "COUNTRY_REQUIRED") {
      location.assign("country.html?returnTo=vocal-engine.html");
      return true;
    }
    return false;
  }

  async function responseData(response) {
    const text = await response.text();
    if (!text) return {};
    try {
      return JSON.parse(text);
    } catch {
      return { error: text };
    }
  }

  async function uploadVocal(formData) {
    const headers = {};
    const token = window.LB.getToken();
    if (token) headers.Authorization = `Bearer ${token}`;
    const response = await fetch(`${directBase}/api/vocal-engine/generations`, {
      method: "POST",
      headers,
      body: formData,
      credentials: "include"
    });
    const data = await responseData(response);
    if (data.balance) updateCreditBalance(data.balance);
    if (!response.ok) {
      const error = new Error(data.error || `Request failed (${response.status})`);
      error.status = response.status;
      error.code = data.code || null;
      error.data = data;
      throw error;
    }
    return data;
  }

  async function loadCredits() {
    try {
      creditCatalog = await window.LB.apiFetch("/api/credits");
      updateCreditBalance(creditCatalog.balance);
      updateCostEstimate();
    } catch (error) {
      if (redirectForAuthError(error)) return;
      creditBalance.textContent = "Unavailable";
      costEstimate.textContent = "Could not load your credit cost. Refresh the page to try again.";
      processButton.disabled = true;
      setFormStatus(error.message || "Could not load your credits.", { error: true });
    }
  }

  async function loadVoices() {
    try {
      const data = await window.LB.apiFetch("/api/vocal-engine/voices");
      const voices = Array.isArray(data.voices) ? data.voices : [];
      voiceSelect.replaceChildren();
      const placeholder = document.createElement("option");
      placeholder.value = "";
      placeholder.textContent = voices.length ? "Choose a target voice" : "No available voices";
      placeholder.disabled = true;
      placeholder.selected = true;
      voiceSelect.append(placeholder);
      for (const voice of voices) {
        const option = document.createElement("option");
        option.value = voice.id;
        const labels = [voice.gender, voice.accent].filter(Boolean).join(" · ");
        option.textContent = labels ? `${voice.name} · ${labels}` : voice.name;
        voiceSelect.append(option);
      }
      voiceSelect.disabled = voices.length === 0;
      updateCostEstimate();
    } catch (error) {
      if (redirectForAuthError(error)) return;
      voiceSelect.replaceChildren(new Option("Voices unavailable", ""));
      voiceSelect.disabled = true;
      modeDescription.textContent = `${MODES.voice_conversion.description} ${error.message || "Voice list is unavailable."}`;
      updateCostEstimate();
    }
  }

  function releaseAudioUrl(id) {
    const url = audioUrls.get(id);
    if (url) URL.revokeObjectURL(url);
    audioUrls.delete(id);
  }

  async function loadGenerationAudio(generation, audio, downloadLink, status, button) {
    status.textContent = "";
    status.classList.remove("is-error");
    try {
      let url = audioUrls.get(generation.id);
      if (!url) {
        button.disabled = true;
        button.textContent = "Loading…";
        const token = window.LB.getToken();
        const response = await fetch(
          `${directBase}/api/vocal-engine/generations/${encodeURIComponent(generation.id)}/audio`,
          {
            headers: token ? { Authorization: `Bearer ${token}` } : {},
            credentials: "include"
          }
        );
        if (!response.ok) {
          const data = await responseData(response);
          const error = new Error(data.error || `Could not load audio (${response.status})`);
          error.status = response.status;
          error.code = data.code || null;
          throw error;
        }
        url = URL.createObjectURL(await response.blob());
        audioUrls.set(generation.id, url);
      }
      if (audio.src !== url) {
        audio.src = url;
        audio.hidden = false;
        downloadLink.href = url;
        downloadLink.download = `${downloadFileName(generation.title)}.mp3`;
        downloadLink.hidden = false;
        button.textContent = "Play";
        status.textContent = "Ready to play or download.";
        return;
      }
      if (audio.paused) {
        await audio.play();
        button.textContent = "Pause";
      } else {
        audio.pause();
        button.textContent = "Play";
      }
    } catch (error) {
      if (redirectForAuthError(error)) return;
      status.textContent = error.message || "Could not load this vocal take.";
      status.classList.add("is-error");
      button.textContent = "Try again";
    } finally {
      button.disabled = false;
    }
  }

  function downloadFileName(title) {
    const base = String(title || "vocal-take")
      .normalize("NFKD")
      .replace(/[^a-zA-Z0-9]+/g, "-")
      .replace(/^-+|-+$/g, "")
      .slice(0, 80);
    return base || "vocal-take";
  }

  async function deleteGeneration(generation, card) {
    if (!window.confirm(`Delete "${generation.title}"? This cannot be undone.`)) return;
    try {
      await window.LB.apiFetch(`/api/vocal-engine/generations/${encodeURIComponent(generation.id)}`, {
        method: "DELETE"
      });
      releaseAudioUrl(generation.id);
      card.remove();
      if (!generationList.children.length) {
        libraryStatus.textContent = "No saved takes yet. Process a vocal above and it will appear here.";
      }
    } catch (error) {
      if (redirectForAuthError(error)) return;
      const status = card.querySelector(".vocal-player-status");
      status.textContent = error.message || "Could not delete this take.";
      status.classList.add("is-error");
    }
  }

  function generationCard(generation) {
    const card = document.createElement("article");
    card.className = "vocal-generation-card";

    const header = document.createElement("div");
    header.className = "vocal-generation-header";
    const titleArea = document.createElement("div");
    const title = document.createElement("h3");
    title.textContent = generation.title || "Vocal take";
    const meta = document.createElement("p");
    meta.className = "vocal-generation-meta";
    const date = new Date(generation.createdAt);
    const dateText = Number.isNaN(date.getTime()) ? "" : ` · ${date.toLocaleString()}`;
    const modeText = generation.processingMode === "voice_conversion"
      ? `Converted to ${generation.voiceName || "selected voice"}`
      : "Background noise removed";
    const pitchText = generation.processingMode === "voice_conversion" && generation.pitchShiftSemitones
      ? ` · ${generation.pitchShiftSemitones > 0 ? "+" : ""}${generation.pitchShiftSemitones} semitones`
      : "";
    meta.textContent = `${modeText}${pitchText} · ${generation.durationSeconds}s · ${generation.creditsCharged} credits${dateText}`;
    titleArea.append(title, meta);

    const actions = document.createElement("div");
    actions.className = "vocal-generation-actions";
    const audio = document.createElement("audio");
    audio.className = "vocal-generation-audio";
    audio.controls = true;
    audio.preload = "none";
    audio.hidden = true;
    const status = document.createElement("p");
    status.className = "vocal-player-status";
    const downloadLink = document.createElement("a");
    downloadLink.className = "btn subtle small vocal-download-link";
    downloadLink.textContent = "Download";
    downloadLink.hidden = true;
    const playButton = document.createElement("button");
    playButton.type = "button";
    playButton.className = "btn subtle small";
    playButton.textContent = "Load audio";
    playButton.addEventListener("click", () =>
      loadGenerationAudio(generation, audio, downloadLink, status, playButton)
    );
    audio.addEventListener("play", () => { playButton.textContent = "Pause"; });
    audio.addEventListener("pause", () => { playButton.textContent = "Play"; });
    const deleteButton = document.createElement("button");
    deleteButton.type = "button";
    deleteButton.className = "btn danger small";
    deleteButton.textContent = "Delete";
    deleteButton.addEventListener("click", () => deleteGeneration(generation, card));
    actions.append(playButton, downloadLink, deleteButton);
    header.append(titleArea, actions);
    card.append(header, audio, status);
    return card;
  }

  async function loadGenerations() {
    libraryStatus.textContent = "Loading your saved takes…";
    libraryStatus.classList.remove("is-error");
    refreshButton.disabled = true;
    try {
      const data = await window.LB.apiFetch("/api/vocal-engine/generations");
      const generations = Array.isArray(data.generations) ? data.generations : [];
      generationList.replaceChildren(...generations.map(generationCard));
      libraryStatus.textContent = generations.length
        ? ""
        : "No saved takes yet. Process a vocal above and it will appear here.";
    } catch (error) {
      if (redirectForAuthError(error)) return;
      libraryStatus.textContent = error.message || "Could not load your private vocal library.";
      libraryStatus.classList.add("is-error");
    } finally {
      refreshButton.disabled = false;
    }
  }

  async function processVocal(event) {
    event.preventDefault();
    if (processing) return;
    const file = fileInput.files?.[0];
    const mode = selectedMode();
    const cost = costForCurrentFile();
    if (!file || !fileIsValid || cost === null) {
      setFormStatus("Choose a supported vocal recording before processing.", { error: true });
      return;
    }
    if (currentBalance === null || cost > currentBalance) {
      updateCostEstimate();
      return;
    }
    if (mode === "voice_conversion" && !voiceSelect.value) {
      setFormStatus("Choose a target voice for singing conversion.", { error: true });
      voiceSelect.focus();
      return;
    }

    const formData = new FormData();
    formData.append("audio", file);
    formData.append("title", titleInput.value.trim());
    formData.append("processingMode", mode);
    if (mode === "voice_conversion") {
      formData.append("voiceId", voiceSelect.value);
      formData.append("pitchShiftSemitones", pitchInput.value);
    }

    processing = true;
    processButton.textContent = "Processing…";
    setFormStatus("Uploading and processing your vocal. Keep this page open; processing may take a little while.");
    updateCostEstimate();
    try {
      const result = await uploadVocal(formData);
      if (result.balance) updateCreditBalance(result.balance);
      setFormStatus(`Saved privately. ${result.credits} credits used.`);
      await loadGenerations();
    } catch (error) {
      if (redirectForAuthError(error)) return;
      const insufficient = error.code === "INSUFFICIENT_CREDITS";
      setFormStatus(error.message || "Vocal processing failed.", {
        error: true,
        topUp: insufficient,
        kind: insufficient ? "credits" : "general"
      });
    } finally {
      processing = false;
      processButton.textContent = "Process vocal";
      updateCostEstimate();
    }
  }

  modeInput.addEventListener("change", updateMode);
  voiceSelect.addEventListener("change", updateCostEstimate);
  pitchInput.addEventListener("input", updatePitchLabel);
  fileInput.addEventListener("change", inspectSelectedFile);
  form.addEventListener("submit", processVocal);
  refreshButton.addEventListener("click", loadGenerations);
  window.addEventListener("beforeunload", () => {
    if (previewUrl) URL.revokeObjectURL(previewUrl);
    for (const url of audioUrls.values()) URL.revokeObjectURL(url);
  });

  updatePitchLabel();
  updateMode();
  window.LB.ready().then((signedIn) => {
    if (!signedIn) {
      location.assign("login.html");
      return;
    }
    loadCredits();
    loadVoices();
    loadGenerations();
  });
})();
