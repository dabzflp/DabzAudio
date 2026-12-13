import assert from "node:assert/strict";
import test from "node:test";
import { pool } from "../db.js";
import { registerPlaybackRoutes } from "../playback.js";

test("Playback listing omits audio bytes and orders new releases first", async () => {
  const release = {
    id: 4,
    title: "Latest release",
    description: "",
    release_type: "album",
    cover_url: "",
    share_token: "share-token",
    created_at: new Date().toISOString(),
    track_rows: [{
      id: 9,
      title: "Track one",
      track_number: 1,
      audio_url: "",
      duration_seconds: 120,
      mix_settings: {},
      play_count: 0,
      created_at: new Date().toISOString()
    }]
  };
  const originalQuery = pool.query;
  let listQuery = "";
  pool.query = async (sql) => {
    listQuery = sql;
    return { rows: [release] };
  };

  try {
    const routes = new Map();
    const app = {
      get: (path, ...handlers) => routes.set("GET " + path, handlers.at(-1)),
      post: (path, ...handlers) => routes.set("POST " + path, handlers.at(-1)),
      put: (path, ...handlers) => routes.set("PUT " + path, handlers.at(-1)),
      delete: (path, ...handlers) => routes.set("DELETE " + path, handlers.at(-1))
    };
    registerPlaybackRoutes(app);

    const response = {
      statusCode: 200,
      status(code) { this.statusCode = code; return this; },
      json(payload) { this.payload = payload; return this; }
    };
    await routes.get("GET /api/playback")({ user: { id: "owner-1" } }, response);

    assert.match(listQuery, /jsonb_build_object/);
    assert.doesNotMatch(listQuery, /audio_data|json_agg\(t\b/);
    assert.match(listQuery, /ORDER BY r\.created_at DESC, r\.id DESC/);
    assert.equal(response.statusCode, 200);
    assert.equal(response.payload.releases[0].tracks[0].title, "Track one");
    assert.equal("audio_data" in response.payload.releases[0].tracks[0], false);
  } finally {
    pool.query = originalQuery;
  }
});
