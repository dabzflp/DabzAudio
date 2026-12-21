import assert from "node:assert/strict";
import test from "node:test";
import {
  genreFromApple,
  genreFromDeezerAlbum,
  genreOrOther,
  normalizeGenre
} from "../genres.js";

test("accepts album upload genres and maps DSP names", () => {
  assert.equal(normalizeGenre("Hip-Hop"), "Hip-Hop");
  assert.equal(normalizeGenre("Rap/Hip Hop"), "Hip-Hop");
  assert.equal(normalizeGenre("not-a-genre"), "");
  assert.equal(genreOrOther(""), "Other");
  assert.equal(genreFromDeezerAlbum({
    genre_id: 2,
    genres: { data: [{ id: 2, name: "African Music" }] }
  }), "Afrobeats");
  assert.equal(genreFromApple("R&B/Soul"), "R&B");
});
