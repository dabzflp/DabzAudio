import test from "node:test";
import assert from "node:assert/strict";
import { synthesizeSpeech } from "../elevenlabs-tts.js";

test("synthesizeSpeech requests ElevenLabs audio with server credentials and returns MP3 bytes", async () => {
  const previousKey = process.env.ELEVENLABS_API_KEY;
  const previousFetch = globalThis.fetch;
  let requestUrl;
  let requestOptions;
  process.env.ELEVENLABS_API_KEY = "test-api-key";
  globalThis.fetch = async (url, options) => {
    requestUrl = String(url);
    requestOptions = options;
    return new Response(new Uint8Array([1, 2, 3]), {
      status: 200,
      headers: { "content-type": "audio/mpeg" }
    });
  };

  try {
    const audio = await synthesizeSpeech("Hola", "es-ES");
    const payload = JSON.parse(requestOptions.body);

    assert.equal(requestUrl, "https://api.elevenlabs.io/v1/text-to-speech/JBFqnCBsd6RMkjVDRZzb?output_format=mp3_44100_128");
    assert.equal(requestOptions.method, "POST");
    assert.equal(requestOptions.headers.get("xi-api-key"), "test-api-key");
    assert.equal(payload.text, "Hola");
    assert.equal(payload.model_id, "eleven_v4");
    assert.equal(payload.language_code, "es");
    assert.deepEqual(audio, Buffer.from([1, 2, 3]));
  } finally {
    globalThis.fetch = previousFetch;
    if (previousKey === undefined) delete process.env.ELEVENLABS_API_KEY;
    else process.env.ELEVENLABS_API_KEY = previousKey;
  }
});
