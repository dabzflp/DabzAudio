export const VOICE_CONVERSION_MODEL_ID = "eleven_voice_changer_v2";
export const VOCAL_PROVIDER_COST_USD_PER_MINUTE = 0.12;

const API_BASE = "https://api.elevenlabs.io";
const MAX_OUTPUT_BYTES = 50 * 1024 * 1024;
const OUTPUT_FORMAT = "mp3_44100_128";

function providerError(message, status, code) {
  return Object.assign(new Error(message), { status, code });
}

async function readAudio(response) {
  const declaredLength = Number(response.headers.get("content-length") || 0);
  if (declaredLength > MAX_OUTPUT_BYTES) {
    if (response.body) await response.body.cancel().catch(() => {});
    throw providerError("Processed audio exceeded the 50 MB limit.", 413, "VOCAL_TOO_LARGE");
  }

  const reader = response.body?.getReader?.();
  if (!reader) {
    const audio = Buffer.from(await response.arrayBuffer());
    if (audio.length > MAX_OUTPUT_BYTES) {
      throw providerError("Processed audio exceeded the 50 MB limit.", 413, "VOCAL_TOO_LARGE");
    }
    return audio;
  }

  const chunks = [];
  let totalBytes = 0;
  while (true) {
    const { done, value } = await reader.read();
    if (done) break;
    totalBytes += value.byteLength;
    if (totalBytes > MAX_OUTPUT_BYTES) {
      await reader.cancel().catch(() => {});
      throw providerError("Processed audio exceeded the 50 MB limit.", 413, "VOCAL_TOO_LARGE");
    }
    chunks.push(Buffer.from(value));
  }

  if (!totalBytes) {
    throw providerError("ElevenLabs returned an empty audio file.", 503, "VOCAL_EMPTY_AUDIO");
  }
  return Buffer.concat(chunks, totalBytes);
}

async function requestAudio(url, formData, apiKey, fetchImpl) {
  let response;
  try {
    response = await fetchImpl(url, {
      method: "POST",
      headers: { "xi-api-key": apiKey, Accept: "audio/mpeg" },
      body: formData,
      signal: AbortSignal.timeout(180_000)
    });
  } catch (err) {
    const timedOut = err?.name === "TimeoutError" || err?.name === "AbortError";
    throw providerError(
      timedOut ? "Vocal processing took too long. Please try again." : "Could not reach ElevenLabs audio processing.",
      503,
      timedOut ? "VOCAL_TIMEOUT" : "VOCAL_UPSTREAM"
    );
  }

  if (response.status === 401 || response.status === 403) {
    throw providerError("Vocal processing is not enabled for this ElevenLabs API key.", 503, "VOCAL_API_ACCESS");
  }
  if (response.status === 429) {
    throw providerError("ElevenLabs audio processing is temporarily unavailable. Check your account quota and try again.", 429, "VOCAL_PROVIDER_LIMIT");
  }
  if (response.status === 422) {
    throw providerError("ElevenLabs could not process this file. Try a clean vocal recording in a supported audio format.", 400, "VOCAL_INPUT_REJECTED");
  }
  if (!response.ok) {
    throw providerError("ElevenLabs could not complete vocal processing.", 503, "VOCAL_PROVIDER_ERROR");
  }

  const contentType = (response.headers.get("content-type") || "audio/mpeg").split(";")[0].trim();
  if (!contentType.startsWith("audio/") && contentType !== "application/octet-stream") {
    throw providerError("ElevenLabs returned an unsupported audio format.", 503, "VOCAL_INVALID_AUDIO");
  }

  const audio = await readAudio(response);
  return { audio, contentType };
}

function createAudioForm(audio, filename, mimeType, fields = {}) {
  const form = new FormData();
  form.set("audio", new Blob([audio], { type: mimeType }), filename);
  for (const [key, value] of Object.entries(fields)) form.set(key, String(value));
  return form;
}

export async function listElevenLabsVoices({
  apiKey = process.env.ELEVENLABS_API_KEY,
  fetchImpl = fetch
} = {}) {
  if (!apiKey) {
    throw providerError("Vocal processing is not configured on the server.", 503, "VOCAL_NOT_CONFIGURED");
  }

  let response;
  try {
    const params = new URLSearchParams({
      voice_type: "default",
      category: "premade",
      page_size: "100",
      include_total_count: "false"
    });
    response = await fetchImpl(`${API_BASE}/v2/voices?${params}`, {
      headers: { "xi-api-key": apiKey, Accept: "application/json" },
      signal: AbortSignal.timeout(15_000)
    });
  } catch {
    throw providerError("Could not load ElevenLabs voices right now.", 503, "VOCAL_VOICE_LIST");
  }

  if (response.status === 401 || response.status === 403) {
    throw providerError("Vocal processing is not enabled for this ElevenLabs API key.", 503, "VOCAL_API_ACCESS");
  }
  if (response.status === 429) {
    throw providerError("ElevenLabs voice list is temporarily unavailable. Try again shortly.", 429, "VOCAL_PROVIDER_LIMIT");
  }
  if (!response.ok) {
    throw providerError("Could not load ElevenLabs voices right now.", 503, "VOCAL_VOICE_LIST");
  }

  const data = await response.json();
  if (!Array.isArray(data?.voices)) {
    throw providerError("ElevenLabs returned an invalid voice list.", 503, "VOCAL_VOICE_LIST");
  }
  return data.voices
    .filter((voice) => typeof voice.voice_id === "string" && voice.voice_id && typeof voice.name === "string")
    .map((voice) => ({
      id: voice.voice_id,
      name: voice.name,
      accent: typeof voice.labels?.accent === "string" ? voice.labels.accent : "",
      gender: typeof voice.labels?.gender === "string" ? voice.labels.gender : ""
    }));
}

export async function processVocalWithElevenLabs({
  audio,
  filename,
  mimeType,
  mode,
  voiceId,
  pitchShiftSemitones = 0,
  apiKey = process.env.ELEVENLABS_API_KEY,
  fetchImpl = fetch
}) {
  if (!apiKey) {
    throw providerError("Vocal processing is not configured on the server.", 503, "VOCAL_NOT_CONFIGURED");
  }

  if (mode === "voice_conversion") {
    const url = `${API_BASE}/v1/voice-changer/${encodeURIComponent(voiceId)}?output_format=${OUTPUT_FORMAT}`;
    const form = createAudioForm(audio, filename, mimeType, {
      model_id: VOICE_CONVERSION_MODEL_ID,
      voice_changer_mode: "singing",
      pitch_shift_semitones: pitchShiftSemitones
    });
    return requestAudio(url, form, apiKey, fetchImpl);
  }

  if (mode === "vocal_isolation") {
    const form = createAudioForm(audio, filename, mimeType);
    return requestAudio(`${API_BASE}/v1/audio-isolation`, form, apiKey, fetchImpl);
  }

  throw providerError("Choose a supported vocal processing mode.", 400, "VOCAL_INVALID_MODE");
}
