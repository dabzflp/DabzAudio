import multer from "multer";
import { parseBuffer } from "music-metadata";
import { pool } from "./db.js";
import { requireAuth } from "./auth.js";
import { rateLimit } from "./rate-limit.js";
import { runMeteredLyricAI } from "./ai.js";
import { creditCost } from "./pricing.js";
import {
  listElevenLabsVoices,
  processVocalWithElevenLabs,
  VOCAL_PROVIDER_COST_USD_PER_MINUTE,
  VOICE_CONVERSION_MODEL_ID
} from "./elevenlabs-vocal.js";

const MAX_DURATION_SECONDS = 60;
const MAX_TITLE_CHARS = 120;
const MAX_UPLOAD_BYTES = 50 * 1024 * 1024;
const VOICE_CACHE_MS = 10 * 60 * 1000;
const MODES = {
  voice_conversion: "vocal_conversion",
  vocal_isolation: "vocal_isolation"
};
const AUDIO_TYPES = new Set([
  "audio/aac",
  "audio/aiff",
  "audio/flac",
  "audio/mp4",
  "audio/mpeg",
  "audio/ogg",
  "audio/opus",
  "audio/wav",
  "audio/webm",
  "audio/x-aac",
  "audio/x-aiff",
  "audio/x-flac",
  "audio/x-m4a",
  "audio/x-wav"
]);
const PUBLIC_VOCAL_ERROR_CODES = new Set([
  "VOCAL_API_ACCESS",
  "VOCAL_NOT_CONFIGURED",
  "VOCAL_TIMEOUT",
  "VOCAL_UPSTREAM",
  "VOCAL_PROVIDER_LIMIT",
  "VOCAL_INPUT_REJECTED",
  "VOCAL_PROVIDER_ERROR",
  "VOCAL_INVALID_AUDIO",
  "VOCAL_EMPTY_AUDIO",
  "VOCAL_TOO_LARGE",
  "VOCAL_VOICE_LIST"
]);

const upload = multer({
  storage: multer.memoryStorage(),
  limits: { files: 1, fileSize: MAX_UPLOAD_BYTES, fields: 4, fieldSize: 2048 },
  fileFilter: (req, file, callback) => {
    const accepted = file.fieldname === "audio" && AUDIO_TYPES.has(file.mimetype);
    callback(accepted ? null : new Error("Upload an audio file in a supported format."), accepted);
  }
});

let cachedVoices = null;
let voicesExpiresAt = 0;
let voicesRequest = null;

export function vocalProcessingCreditCost(durationSeconds, mode) {
  if (!Number.isInteger(durationSeconds) || durationSeconds < 1 || durationSeconds > MAX_DURATION_SECONDS) {
    return null;
  }
  const action = MODES[mode];
  if (!action) return null;
  return Math.ceil(durationSeconds / 10) * creditCost(action, "standard");
}

export async function inspectVocalAudio(buffer, mimeType) {
  const metadata = await parseBuffer(buffer, { mimeType, size: buffer.length });
  const duration = Number(metadata.format.duration);
  if (!Number.isFinite(duration) || duration <= 0) {
    throw Object.assign(new Error("Could not read the audio duration. Try a different audio file."), {
      status: 400,
      code: "VOCAL_INVALID_INPUT"
    });
  }
  if (duration > MAX_DURATION_SECONDS) {
    throw Object.assign(new Error("Vocal recordings must be 60 seconds or shorter."), {
      status: 400,
      code: "VOCAL_TOO_LONG"
    });
  }
  return Math.ceil(duration);
}

function generationSummary(row) {
  return {
    id: String(row.id),
    title: row.title,
    processingMode: row.processing_mode,
    voiceId: row.voice_id,
    voiceName: row.voice_name,
    pitchShiftSemitones: Number(row.pitch_shift_semitones || 0),
    durationSeconds: Number(row.duration_seconds),
    mimeType: row.audio_mime_type,
    fileSize: Number(row.file_size),
    creditsCharged: Number(row.credits_charged),
    createdAt: row.created_at
  };
}

async function getAvailableVoices() {
  if (cachedVoices && Date.now() < voicesExpiresAt) return cachedVoices;
  if (!voicesRequest) {
    voicesRequest = listElevenLabsVoices()
      .then((voices) => {
        cachedVoices = voices;
        voicesExpiresAt = Date.now() + VOICE_CACHE_MS;
        return voices;
      })
      .finally(() => { voicesRequest = null; });
  }
  return voicesRequest;
}

function uploadSingle(req, res, next) {
  upload.single("audio")(req, res, (err) => {
    if (!err) return next();
    if (err.code === "LIMIT_FILE_SIZE") {
      return res.status(413).json({ error: "Vocal recordings must be 50 MB or smaller." });
    }
    return res.status(400).json({ error: err.message || "Unsupported audio upload." });
  });
}

export function sendVocalError(res, err) {
  const refunded = err?.refunded === true;
  const suffix = refunded
    ? " Your Lyric Book credits were refunded."
    : err?.refundFailed
      ? " We could not confirm the credit refund. Refresh your balance and contact support if it was not restored."
      : "";
  const status = [400, 413, 429].includes(err?.status) ? err.status : 503;
  const message = PUBLIC_VOCAL_ERROR_CODES.has(err?.code)
    ? `${err.message}${suffix}`
    : `Vocal processing could not complete.${suffix}`;
  return res.status(status).json({
    error: message,
    ...(refunded && err?.balance ? { balance: err.balance } : {})
  });
}

function validGenerationId(id) {
  return /^[1-9]\d{0,18}$/.test(String(id || ""));
}

export function registerVocalEngineRoutes(app, { hasMonthlyAIAllowance = async () => false } = {}) {
  app.get("/api/vocal-engine/voices", requireAuth, async (req, res) => {
    if (!process.env.ELEVENLABS_API_KEY) {
      return res.status(503).json({ error: "Vocal processing is not configured on the server." });
    }
    try {
      res.json({ voices: await getAvailableVoices() });
    } catch (err) {
      console.error("Vocal voice list error:", err.code || err.status || "unknown");
      sendVocalError(res, err);
    }
  });

  app.get("/api/vocal-engine/generations", requireAuth, async (req, res) => {
    try {
      const { rows } = await pool.query(
        `SELECT id, title, processing_mode, voice_id, voice_name, pitch_shift_semitones,
                duration_seconds, audio_mime_type, file_size, credits_charged, created_at
           FROM lb_vocal_generations
          WHERE user_id = $1
          ORDER BY created_at DESC, id DESC`,
        [req.user.id]
      );
      res.json({ generations: rows.map(generationSummary) });
    } catch (err) {
      console.error("Vocal generations list error:", err.message);
      res.status(500).json({ error: "Could not load your private vocal library." });
    }
  });

  app.post(
    "/api/vocal-engine/generations",
    requireAuth,
    rateLimit({ windowMs: 15 * 60 * 1000, max: 5 }),
    uploadSingle,
    async (req, res) => {
      if (!process.env.ELEVENLABS_API_KEY) {
        return res.status(503).json({ error: "Vocal processing is not configured on the server." });
      }
      if (!req.file) return res.status(400).json({ error: "Choose an audio file to process." });

      const mode = typeof req.body?.processingMode === "string" ? req.body.processingMode : "";
      if (!Object.hasOwn(MODES, mode)) {
        return res.status(400).json({ error: "Choose voice conversion or vocal isolation." });
      }
      const titleInput = req.body?.title;
      if (titleInput !== undefined && typeof titleInput !== "string") {
        return res.status(400).json({ error: "Vocal take title must be text." });
      }
      const title = typeof titleInput === "string" ? titleInput.trim().slice(0, MAX_TITLE_CHARS) : "";

      const pitchInput = req.body?.pitchShiftSemitones;
      const pitchShiftSemitones = pitchInput === undefined ? 0 : Number(pitchInput);
      if (!Number.isInteger(pitchShiftSemitones) || pitchShiftSemitones < -12 || pitchShiftSemitones > 12) {
        return res.status(400).json({ error: "Pitch shift must be from -12 to +12 semitones." });
      }

      let durationSeconds;
      try {
        durationSeconds = await inspectVocalAudio(req.file.buffer, req.file.mimetype);
      } catch (err) {
        return res.status(err.status || 400).json({ error: err.message || "Could not read this audio file." });
      }

      let voice = null;
      if (mode === "voice_conversion") {
        const voiceId = typeof req.body?.voiceId === "string" ? req.body.voiceId : "";
        try {
          voice = (await getAvailableVoices()).find((item) => item.id === voiceId) || null;
        } catch (err) {
          console.error("Vocal voice validation error:", err.code || err.status || "unknown");
          return sendVocalError(res, err);
        }
        if (!voice) return res.status(400).json({ error: "Choose a voice from the available ElevenLabs voices." });
      }

      const action = MODES[mode];
      const credits = vocalProcessingCreditCost(durationSeconds, mode);
      try {
        const metered = await runMeteredLyricAI({
          userId: req.user.id,
          hasMonthlyAIAllowance,
          action,
          provider: mode === "voice_conversion" ? "elevenlabs_voice_changer" : "elevenlabs_voice_isolator",
          creditCostOverride: credits,
          run: async (onUsage) => {
            const processed = await processVocalWithElevenLabs({
              audio: req.file.buffer,
              filename: req.file.originalname,
              mimeType: req.file.mimetype,
              mode,
              voiceId: voice?.id,
              pitchShiftSemitones
            });
            onUsage({ input_tokens: 0, output_tokens: 0 });

            const providerCostEstimate = Number(
              (durationSeconds / 60 * VOCAL_PROVIDER_COST_USD_PER_MINUTE).toFixed(4)
            );
            const { rows } = await pool.query(
              `INSERT INTO lb_vocal_generations
                (user_id, title, processing_mode, voice_id, voice_name, pitch_shift_semitones,
                 duration_seconds, audio_data, audio_mime_type, file_size, credits_charged,
                 provider_cost_estimate_usd, model_id)
               VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13)
               RETURNING id, title, processing_mode, voice_id, voice_name, pitch_shift_semitones,
                         duration_seconds, audio_mime_type, file_size, credits_charged, created_at`,
              [
                req.user.id,
                title || "Vocal take",
                mode,
                voice?.id || null,
                voice?.name || null,
                mode === "voice_conversion" ? pitchShiftSemitones : 0,
                durationSeconds,
                processed.audio,
                processed.contentType,
                processed.audio.length,
                credits,
                providerCostEstimate,
                mode === "voice_conversion" ? VOICE_CONVERSION_MODEL_ID : "elevenlabs_voice_isolator"
              ]
            );
            return { generation: generationSummary(rows[0]) };
          }
        });
        if (metered.insufficient) return res.status(metered.status).json(metered.body);
        return res.status(201).json({
          ...metered.result,
          credits: metered.credits,
          balance: metered.balance
        });
      } catch (err) {
        console.error("Vocal processing error:", err.code || err.status || "unknown", err.message);
        return sendVocalError(res, err);
      }
    }
  );

  app.get("/api/vocal-engine/generations/:id/audio", requireAuth, async (req, res) => {
    if (!validGenerationId(req.params.id)) return res.status(404).json({ error: "Vocal take not found." });
    try {
      const { rows } = await pool.query(
        `SELECT audio_data, audio_mime_type
           FROM lb_vocal_generations
          WHERE id = $1 AND user_id = $2`,
        [req.params.id, req.user.id]
      );
      if (!rows.length) return res.status(404).json({ error: "Vocal take not found." });
      const audio = rows[0].audio_data;
      if (!audio?.length) return res.status(404).json({ error: "Processed audio is no longer available." });
      res.set({
        "Content-Type": rows[0].audio_mime_type || "audio/mpeg",
        "Content-Length": audio.length,
        "Content-Disposition": 'inline; filename="vocal-take.mp3"',
        "Cache-Control": "private, no-store",
        "X-Content-Type-Options": "nosniff"
      });
      return res.send(audio);
    } catch (err) {
      console.error("Vocal audio read error:", err.message);
      return res.status(500).json({ error: "Could not load this vocal take." });
    }
  });

  app.delete("/api/vocal-engine/generations/:id", requireAuth, async (req, res) => {
    if (!validGenerationId(req.params.id)) return res.status(404).json({ error: "Vocal take not found." });
    try {
      const { rowCount } = await pool.query(
        "DELETE FROM lb_vocal_generations WHERE id = $1 AND user_id = $2",
        [req.params.id, req.user.id]
      );
      if (!rowCount) return res.status(404).json({ error: "Vocal take not found." });
      return res.json({ deleted: true });
    } catch (err) {
      console.error("Vocal take delete error:", err.message);
      return res.status(500).json({ error: "Could not delete this vocal take." });
    }
  });
}
