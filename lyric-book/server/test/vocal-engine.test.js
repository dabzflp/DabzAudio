import test from "node:test";
import assert from "node:assert/strict";
import { pool } from "../db.js";
import {
  inspectVocalAudio,
  registerVocalEngineRoutes,
  sendVocalError,
  vocalProcessingCreditCost
} from "../vocal-engine.js";
import {
  listElevenLabsVoices,
  processVocalWithElevenLabs,
  VOICE_CONVERSION_MODEL_ID
} from "../elevenlabs-vocal.js";

function wavBuffer(durationSeconds) {
  const sampleRate = 8000;
  const dataLength = sampleRate * 2 * durationSeconds;
  const buffer = Buffer.alloc(44 + dataLength);
  buffer.write("RIFF", 0);
  buffer.writeUInt32LE(36 + dataLength, 4);
  buffer.write("WAVE", 8);
  buffer.write("fmt ", 12);
  buffer.writeUInt32LE(16, 16);
  buffer.writeUInt16LE(1, 20);
  buffer.writeUInt16LE(1, 22);
  buffer.writeUInt32LE(sampleRate, 24);
  buffer.writeUInt32LE(sampleRate * 2, 28);
  buffer.writeUInt16LE(2, 32);
  buffer.writeUInt16LE(16, 34);
  buffer.write("data", 36);
  buffer.writeUInt32LE(dataLength, 40);
  return buffer;
}

test("vocal processing cost rounds duration up to 10-second credits", () => {
  assert.equal(vocalProcessingCreditCost(10, "voice_conversion"), 3);
  assert.equal(vocalProcessingCreditCost(11, "voice_conversion"), 6);
  assert.equal(vocalProcessingCreditCost(60, "vocal_isolation"), 18);
  assert.equal(vocalProcessingCreditCost(61, "vocal_isolation"), null);
  assert.equal(vocalProcessingCreditCost(0, "voice_conversion"), null);
  assert.equal(vocalProcessingCreditCost(10, "unknown_mode"), null);
});

test("server-side duration inspection accepts 60 seconds and rejects longer recordings", async () => {
  const duration = await inspectVocalAudio(wavBuffer(60), "audio/wav");
  assert.equal(duration, 60);
  await assert.rejects(
    inspectVocalAudio(wavBuffer(61), "audio/wav"),
    (error) => error.status === 400 && error.code === "VOCAL_TOO_LONG"
  );
});

test("available voice listing uses the server key and returns safe voice metadata", async () => {
  let requestUrl;
  let requestOptions;
  const voices = await listElevenLabsVoices({
    apiKey: "test-api-key",
    fetchImpl: async (url, options) => {
      requestUrl = String(url);
      requestOptions = options;
      return new Response(JSON.stringify({
        voices: [{
          voice_id: "voice-1",
          name: "Premade Voice",
          labels: { accent: "british", gender: "female" },
          preview_url: "https://example.test/preview.mp3"
        }]
      }), { headers: { "content-type": "application/json" } });
    }
  });

  assert.match(requestUrl, /^https:\/\/api\.elevenlabs\.io\/v2\/voices\?/);
  assert.match(requestUrl, /voice_type=default/);
  assert.match(requestUrl, /category=premade/);
  assert.equal(requestOptions.headers["xi-api-key"], "test-api-key");
  assert.deepEqual(voices, [{ id: "voice-1", name: "Premade Voice", accent: "british", gender: "female" }]);
});

test("voice conversion uses Voice Changer v2 singing mode and submits the uploaded file", async () => {
  let requestUrl;
  let requestOptions;
  const result = await processVocalWithElevenLabs({
    audio: Buffer.from([1, 2, 3]),
    filename: "lead.wav",
    mimeType: "audio/wav",
    mode: "voice_conversion",
    voiceId: "voice-1",
    pitchShiftSemitones: 2,
    apiKey: "test-api-key",
    fetchImpl: async (url, options) => {
      requestUrl = String(url);
      requestOptions = options;
      return new Response(new Uint8Array([9, 8, 7]), {
        headers: { "content-type": "audio/mpeg" }
      });
    }
  });
  const form = requestOptions.body;
  const file = form.get("audio");

  assert.match(requestUrl, /\/v1\/voice-changer\/voice-1\?/);
  assert.equal(requestOptions.method, "POST");
  assert.equal(requestOptions.headers["xi-api-key"], "test-api-key");
  assert.equal(form.get("model_id"), VOICE_CONVERSION_MODEL_ID);
  assert.equal(form.get("voice_changer_mode"), "singing");
  assert.equal(form.get("pitch_shift_semitones"), "2");
  assert.equal(file.name, "lead.wav");
  assert.equal(file.type, "audio/wav");
  assert.deepEqual(result.audio, Buffer.from([9, 8, 7]));
  assert.equal(result.contentType, "audio/mpeg");
});

test("vocal isolation uses the Voice Isolator endpoint with the uploaded recording", async () => {
  let requestUrl;
  let requestOptions;
  await processVocalWithElevenLabs({
    audio: Buffer.from([4, 5, 6]),
    filename: "take.mp3",
    mimeType: "audio/mpeg",
    mode: "vocal_isolation",
    apiKey: "test-api-key",
    fetchImpl: async (url, options) => {
      requestUrl = String(url);
      requestOptions = options;
      return new Response(new Uint8Array([1]), { headers: { "content-type": "audio/mpeg" } });
    }
  });

  assert.equal(requestUrl, "https://api.elevenlabs.io/v1/audio-isolation");
  assert.equal(requestOptions.body.get("audio").name, "take.mp3");
  assert.equal(requestOptions.body.get("model_id"), null);
});

test("provider rate-limit and output-size errors are explicit", async () => {
  await assert.rejects(
    processVocalWithElevenLabs({
      audio: Buffer.from([1]),
      filename: "take.wav",
      mimeType: "audio/wav",
      mode: "vocal_isolation",
      apiKey: "test-api-key",
      fetchImpl: async () => new Response(null, { status: 429 })
    }),
    (error) => error.status === 429 && error.code === "VOCAL_PROVIDER_LIMIT"
  );

  await assert.rejects(
    processVocalWithElevenLabs({
      audio: Buffer.from([1]),
      filename: "take.wav",
      mimeType: "audio/wav",
      mode: "vocal_isolation",
      apiKey: "test-api-key",
      fetchImpl: async () => new Response(new Uint8Array([1]), {
        headers: {
          "content-type": "audio/mpeg",
          "content-length": String(50 * 1024 * 1024 + 1)
        }
      })
    }),
    (error) => error.status === 413 && error.code === "VOCAL_TOO_LARGE"
  );
});

test("vocal error responses preserve safe messages, refunds, and 413 status", () => {
  const res = {
    statusCode: 200,
    status(code) { this.statusCode = code; return this; },
    json(body) { this.body = body; return this; }
  };
  const balance = { total: 25 };

  sendVocalError(res, Object.assign(new Error("Processed audio exceeded the 50 MB limit."), {
    status: 413,
    code: "VOCAL_TOO_LARGE",
    refunded: true,
    balance
  }));
  assert.equal(res.statusCode, 413);
  assert.equal(res.body.error, "Processed audio exceeded the 50 MB limit. Your Lyric Book credits were refunded.");
  assert.deepEqual(res.body.balance, balance);

  const refundUnknown = {
    status(code) { this.statusCode = code; return this; },
    json(body) { this.body = body; return this; }
  };
  sendVocalError(refundUnknown, Object.assign(new Error("ElevenLabs could not complete vocal processing."), {
    status: 503,
    code: "VOCAL_PROVIDER_ERROR",
    refundFailed: true
  }));
  assert.match(refundUnknown.body.error, /could not confirm the credit refund/);
});

test("vocal library, audio, and delete queries are scoped to the authenticated owner", async () => {
  const routes = new Map();
  const calls = [];
  const originalQuery = pool.query;
  const app = {
    get(path, ...handlers) { routes.set(`GET ${path}`, handlers.at(-1)); },
    post(path, ...handlers) { routes.set(`POST ${path}`, handlers.at(-1)); },
    delete(path, ...handlers) { routes.set(`DELETE ${path}`, handlers.at(-1)); }
  };
  pool.query = async (sql, params) => {
    calls.push({ sql, params });
    if (sql.startsWith("DELETE")) return { rowCount: 0 };
    return { rows: [] };
  };

  function response() {
    return {
      statusCode: 200,
      status(code) { this.statusCode = code; return this; },
      json(body) { this.body = body; return this; }
    };
  }

  try {
    registerVocalEngineRoutes(app);
    const listResponse = response();
    await routes.get("GET /api/vocal-engine/generations")({ user: { id: 42 } }, listResponse);

    const audioResponse = response();
    await routes.get("GET /api/vocal-engine/generations/:id/audio")(
      { user: { id: 42 }, params: { id: "9" } },
      audioResponse
    );

    const deleteResponse = response();
    await routes.get("DELETE /api/vocal-engine/generations/:id")(
      { user: { id: 42 }, params: { id: "9" } },
      deleteResponse
    );

    assert.match(calls[0].sql, /FROM lb_vocal_generations\s+WHERE user_id = \$1/);
    assert.deepEqual(calls[0].params, [42]);
    assert.match(calls[1].sql, /WHERE id = \$1 AND user_id = \$2/);
    assert.deepEqual(calls[1].params, ["9", 42]);
    assert.match(calls[2].sql, /WHERE id = \$1 AND user_id = \$2/);
    assert.deepEqual(calls[2].params, ["9", 42]);
    assert.equal(audioResponse.statusCode, 404);
    assert.equal(deleteResponse.statusCode, 404);
  } finally {
    pool.query = originalQuery;
  }
});
