import assert from "node:assert/strict";
import test from "node:test";
import { confirmAlbumLinks, confirmListenLink, listenFailureMessage } from "../listen-verify.js";

function mockRes(status, body, headers = {}) {
  return {
    status,
    headers: {
      get(name) {
        return headers[String(name).toLowerCase()] || headers[name] || null;
      }
    },
    body: null,
    async text() {
      return body;
    }
  };
}

function mockFetch(routes) {
  return async (url) => {
    const hit = routes[url];
    if (!hit) return mockRes(404, "missing");
    return mockRes(hit.status, hit.body, hit.headers || {});
  };
}

test("keeps a live Spotify link and drops a dead Apple Music link", async () => {
  const fetchImpl = mockFetch({
    "https://open.spotify.com/oembed?url=https%3A%2F%2Fopen.spotify.com%2Ftrack%2F4cOdK2wGLETKBW3PvgPWqT&format=json": {
      status: 200,
      body: JSON.stringify({ title: "Never Gonna Give You Up" })
    },
    "https://itunes.apple.com/lookup?id=1": {
      status: 200,
      body: JSON.stringify({ resultCount: 0, results: [] })
    }
  });
  const checked = await confirmAlbumLinks({
    kind: "single",
    links: [
      { key: "spotify", url: "https://open.spotify.com/track/4cOdK2wGLETKBW3PvgPWqT" },
      { key: "apple", url: "https://music.apple.com/us/album/missing/1" }
    ]
  }, fetchImpl);
  assert.deepEqual(checked.links.map((link) => link.key), ["spotify"]);
  assert.equal(checked.failed[0].key, "apple");
});

test("rejects a Deezer error payload and a missing Amazon embed", async () => {
  const fetchImpl = mockFetch({
    "https://api.deezer.com/track/1": {
      status: 200,
      body: JSON.stringify({ error: { code: 800, message: "no data" } })
    },
    "https://music.amazon.com/embed/B00FAKE000": {
      status: 404,
      body: ""
    }
  });
  const deezer = await confirmListenLink({ key: "deezer", url: "https://www.deezer.com/track/1" }, fetchImpl);
  const amazon = await confirmListenLink({ key: "amazon", url: "https://music.amazon.com/albums/B00FAKE000" }, fetchImpl);
  assert.equal(deezer.ok, false);
  assert.equal(amazon.ok, false);
});

test("confirms Amazon, Boomplay, TIDAL, and Bandcamp pages that name the release", async () => {
  const fetchImpl = mockFetch({
    "https://music.amazon.com/embed/B0064UPU4G": {
      status: 200,
      body: "<html><head><title>Amazon Music - Album Discovery</title></head></html>"
    },
    "https://www.boomplay.com/share/album/EQU3wcz8qDciYm3vgXUEFuDC": {
      status: 200,
      body: "<html><head><title>Omo Charlie Champagne Vol. I | Boomplay Music</title></head></html>"
    },
    "https://tidal.com/album/1550545": {
      status: 200,
      body: "<html><head><title>Discovery by Daft Punk on TIDAL</title></head></html>"
    },
    "https://c418.bandcamp.com/album/minecraft-volume-alpha": {
      status: 200,
      body: '<html><head><meta property="og:title" content="Minecraft - Volume Alpha | C418"></head></html>'
    }
  });
  const checked = await confirmAlbumLinks({
    kind: "album",
    links: [
      { key: "amazon", url: "https://music.amazon.com/albums/B0064UPU4G" },
      { key: "boomplay", url: "https://www.boomplay.com/albums/EQU3wcz8qDciYm3vgXUEFuDC" },
      { key: "tidal", url: "https://tidal.com/album/1550545" },
      { key: "bandcamp", url: "https://c418.bandcamp.com/album/minecraft-volume-alpha" }
    ]
  }, fetchImpl);
  assert.deepEqual(checked.links.map((link) => link.key), ["amazon", "boomplay", "tidal", "bandcamp"]);
});

test("does not follow a listen check onto an unlisted host", async () => {
  const fetchImpl = mockFetch({
    "https://spotify.link/live": {
      status: 302,
      body: "",
      headers: { location: "https://evil.example/steal" }
    }
  });
  const result = await confirmListenLink({ key: "spotify", url: "https://spotify.link/live" }, fetchImpl);
  assert.equal(result.ok, false);
  assert.match(result.error, /could not be checked/);
});

test("blocks a card when every listen link is dead", async () => {
  const fetchImpl = mockFetch({
    "https://open.spotify.com/oembed?url=https%3A%2F%2Fopen.spotify.com%2Ftrack%2F0000000000000000000000&format=json": {
      status: 404,
      body: ""
    }
  });
  const checked = await confirmAlbumLinks({
    kind: "single",
    links: [{ key: "spotify", url: "https://open.spotify.com/track/0000000000000000000000" }]
  }, fetchImpl);
  assert.equal(checked.links.length, 0);
  assert.match(listenFailureMessage(checked.failed), /Spotify/);
});
