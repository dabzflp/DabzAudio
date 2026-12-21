import assert from "node:assert/strict";
import test from "node:test";
import {
  coverContentHash,
  duplicateAlbumMessage,
  findDuplicateAlbumCard,
  listenUrlKey
} from "../duplicate-guard.js";

const PNG = "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==";

test("hashes the same cover bytes to the same value", () => {
  const first = coverContentHash(PNG);
  const second = coverContentHash(`data:image/png;base64,${PNG.split(",")[1]}`);
  assert.equal(first.length, 64);
  assert.equal(first, second);
  assert.notEqual(first, coverContentHash("data:image/png;base64,aaaa"));
});

test("treats tracking params and www as the same listen link", () => {
  assert.equal(
    listenUrlKey("https://open.spotify.com/track/3dohpHgwPY9vrJ7fpPvPfB?si=abc&autoplay_ok=1"),
    listenUrlKey("https://open.spotify.com/track/3dohpHgwPY9vrJ7fpPvPfB")
  );
  assert.equal(
    listenUrlKey("https://www.youtube.com/watch?v=sP1CwiWCMEM&feature=share"),
    listenUrlKey("https://youtube.com/watch?v=sP1CwiWCMEM")
  );
  assert.equal(
    listenUrlKey("https://www.deezer.com/pt/album/1160160201?googsrc=ai-uk"),
    listenUrlKey("https://deezer.com/pt/album/1160160201")
  );
});

test("finds an existing album card that already uses a live listen link", () => {
  const existing = findDuplicateAlbumCard(
    [
      {
        id: 2,
        title: "feeling",
        card: {
          links: [
            { key: "spotify", url: "https://open.spotify.com/track/3dohpHgwPY9vrJ7fpPvPfB?autoplay_ok=1" }
          ]
        }
      }
    ],
    [{ key: "spotify", url: "https://open.spotify.com/track/3dohpHgwPY9vrJ7fpPvPfB?si=share" }]
  );
  assert.deepEqual(existing, { id: 2, title: "feeling" });
  assert.equal(duplicateAlbumMessage(existing), "This release is already on the forum as “feeling”.");
  assert.equal(
    findDuplicateAlbumCard(
      [{ id: 2, title: "feeling", card: { links: [{ key: "youtube", url: "https://www.youtube.com/watch?v=sP1CwiWCMEM" }] } }],
      [{ key: "youtube", url: "https://www.youtube.com/watch?v=aaaaaaaaaaa" }]
    ),
    null
  );
});
