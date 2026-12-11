import { ElevenLabsClient } from "@elevenlabs/elevenlabs-js";

const DEFAULT_VOICE_ID = "JBFqnCBsd6RMkjVDRZzb";
const DEFAULT_MODEL_ID = "eleven_v4";
const MAX_AUDIO_BYTES = 10 * 1024 * 1024;

let cachedApiKey = "";
let cachedClient = null;

function getClient() {
  const apiKey = process.env.ELEVENLABS_API_KEY;
  if (!apiKey) throw new Error("ElevenLabs speech is not configured.");
  if (apiKey !== cachedApiKey) {
    cachedApiKey = apiKey;
    cachedClient = new ElevenLabsClient({
      apiKey,
      timeoutInSeconds: 30,
      maxRetries: 1
    });
  }
  return cachedClient;
}

export async function synthesizeSpeech(text, language) {
  const client = getClient();
  const stream = await client.textToSpeech.convert(
    process.env.ELEVENLABS_VOICE_ID || DEFAULT_VOICE_ID,
    {
      text,
      modelId: process.env.ELEVENLABS_MODEL_ID || DEFAULT_MODEL_ID,
      languageCode: language.split("-")[0].toLowerCase(),
      outputFormat: "mp3_44100_128",
      voiceSettings: {
        stability: 0.5,
        similarityBoost: 0.75
      }
    }
  );

  const chunks = [];
  let totalBytes = 0;
  for await (const chunk of stream) {
    totalBytes += chunk.byteLength;
    if (totalBytes > MAX_AUDIO_BYTES) {
      throw new Error("Generated speech exceeded the audio size limit.");
    }
    chunks.push(Buffer.from(chunk));
  }
  if (totalBytes === 0) throw new Error("ElevenLabs returned empty audio.");
  return Buffer.concat(chunks, totalBytes);
}
