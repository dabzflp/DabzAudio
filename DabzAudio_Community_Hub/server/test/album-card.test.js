import assert from "node:assert/strict";
import test from "node:test";
import { httpsImageUrl, normalizeAlbumCard, normalizeListenLinks } from "../album-card.js";

test("keeps only listen links whose host matches the service", () => {
  const card = normalizeAlbumCard({
    kind: "ep",
    genre: "Hip-Hop",
    links: {
      spotify: "https://open.spotify.com/album/abc",
      apple: "https://music.apple.com/us/album/night/123",
      youtube: "",
      bandcamp: "https://artist.bandcamp.com/album/night",
      amazon: "https://music.amazon.co.uk/albums/1"
    }
  });
  assert.equal(card.kind, "ep");
  assert.equal(card.genre, "Hip-Hop");
  assert.deepEqual(card.links.map((link) => link.key), ["spotify", "apple", "amazon", "bandcamp"]);
});

test("rejects a link pasted into the wrong service", () => {
  assert.throws(
    () => normalizeAlbumCard({
      kind: "single",
      genre: "Pop",
      links: { spotify: "https://music.apple.com/album/1" }
    }),
    /Spotify URL/
  );
});

test("requires one real listen link and an https cover", () => {
  assert.throws(() => normalizeAlbumCard({ kind: "album", genre: "Pop", links: {} }), /at least one/);
  assert.throws(() => normalizeAlbumCard({
    kind: "single",
    links: { spotify: "https://open.spotify.com/track/abc" }
  }), /genre/);
  assert.equal(httpsImageUrl("https://res.cloudinary.com/demo/image/upload/cover.jpg"), "https://res.cloudinary.com/demo/image/upload/cover.jpg");
  assert.equal(httpsImageUrl("http://example.com/cover.jpg"), null);
  assert.equal(normalizeAlbumCard(null), null);
  assert.deepEqual(
    normalizeListenLinks({ spotify: "https://open.spotify.com/track/abc" }).map((link) => link.key),
    ["spotify"]
  );
});
