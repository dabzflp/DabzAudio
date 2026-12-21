import assert from "node:assert/strict";
import test from "node:test";
import {
  artistFromContributors,
  cardFromAppleRss,
  cardFromArchive,
  cardFromDeezer,
  cardFromJukebox,
  cardFromLocItem,
  coverFromPreviews,
  currentYearFromDate,
  toFeaturedPost,
  yearFromDate
} from "../featured.js";

test("reads a performer and a public-domain year from a Jukebox record", () => {
  assert.equal(
    artistFromContributors([
      { Name: "Orlob, Harold", Role: "Composer" },
      { Name: "Joseph C. Smith's Orchestra", Role: "Musical Group" }
    ]),
    "Joseph C. Smith's Orchestra"
  );
  assert.equal(yearFromDate("1919-08-12"), 1919);
  assert.equal(yearFromDate("1925-12-31"), 1925);
  assert.equal(yearFromDate("1926-01-01"), null);
});

test("builds a featured card from a listen page and cover", () => {
  const card = cardFromJukebox({
    Title: "Waiting",
    Date: "1919-08-12",
    Id: "http://www.loc.gov/item/jukebox-33811/",
    Url: "https://www.loc.gov/item/jukebox-33811/",
    Recording_label: "Victor",
    Contributors: [{ Name: "Joseph C. Smith's Orchestra", Role: "Musical Group" }],
    Preview_url: [
      "https://tile.loc.gov/image-services/iiif/example/full/pct:25/0/default.jpg#h=1",
      "https://tile.loc.gov/image-services/iiif/example/full/pct:50/0/default.jpg#h=2"
    ]
  });
  assert.equal(card.source_id, "jukebox-33811");
  assert.equal(card.artist, "Joseph C. Smith's Orchestra");
  assert.match(card.cover_url, /pct:50/);
  assert.equal(card.listen_url, "https://www.loc.gov/item/jukebox-33811/");
  assert.equal(cardFromJukebox({ Title: "Waiting" }), null);
});

test("builds a Jukebox card from the collection JSON shape", () => {
  const card = cardFromLocItem({
    id: "http://www.loc.gov/item/jukebox-17878/",
    url: "https://www.loc.gov/item/jukebox-17878/",
    title: "Hvarfór skall man tvinga mig att sjunga",
    date: "1916-05-25",
    digitized: true,
    access_restricted: false,
    contributor_musical_group: ["king's orchestra"],
    image_url: [
      "https://tile.loc.gov/image-services/iiif/example/full/pct:50/0/default.jpg#h=2"
    ]
  });
  assert.equal(card.source_id, "jukebox-17878");
  assert.equal(card.artist, "King's Orchestra");
  assert.equal(card.year, 1916);
});

test("builds an Archive card only for a public-domain recording through 1925", () => {
  const card = cardFromArchive({
    identifier: "50164-bela-noch-und-noch",
    title: "Noch und noch und noch...",
    creator: "Künstler-Kapelle Dajos BELA",
    year: 1925,
    licenseurl: "https://creativecommons.org/publicdomain/mark/1.0/"
  });
  assert.equal(card.source, "archive-78rpm");
  assert.equal(card.listen_url, "https://archive.org/details/50164-bela-noch-und-noch");
  assert.equal(card.cover_url, "https://archive.org/services/img/50164-bela-noch-und-noch");
  assert.equal(cardFromArchive({
    identifier: "later-song",
    title: "Later",
    creator: "Someone",
    year: 1926,
    licenseurl: "https://creativecommons.org/publicdomain/mark/1.0/"
  }), null);
});

test("maps a stored featured row onto the album-card shape", () => {
  const post = toFeaturedPost({
    id: 7,
    title: "Waiting",
    artist: "Joseph C. Smith's Orchestra",
    year: 1919,
    note: "1919 · Public domain",
    cover_url: "https://tile.loc.gov/cover.jpg",
    listen_url: "https://www.loc.gov/item/jukebox-33811/",
    audio_url: "https://data.labs.loc.gov/jukebox/sample-data/audio/jukebox-33811_1.mp3",
    license: "Public domain",
    kind: "single",
    views: 2,
    created_at: "2026-12-20T00:00:00.000Z"
  });
  assert.equal(post.featured, true);
  assert.equal(post.card.links.length, 1);
  assert.equal(post.card.links[0].key, "loc");
  assert.equal(post.card.links[0].url, "https://www.loc.gov/item/jukebox-33811/");
  assert.equal(post.audio_url, undefined);
  const archive = toFeaturedPost({
    id: 8,
    source: "archive-78rpm",
    title: "Noch und noch und noch...",
    artist: "Künstler-Kapelle Dajos Bela",
    year: 1925,
    cover_url: "https://archive.org/services/img/50164-bela-noch-und-noch",
    listen_url: "https://archive.org/details/50164-bela-noch-und-noch",
    license: "Public domain",
    kind: "single",
    views: 0,
    created_at: "2026-12-20T00:00:00.000Z"
  });
  assert.equal(archive.card.links[0].key, "archive");
  assert.equal(coverFromPreviews([]), "");
});

test("builds a current Deezer card with a listen link only", () => {
  assert.equal(currentYearFromDate("2001-03-12"), 2001);
  assert.equal(currentYearFromDate("2026-12-04"), 2026);
  assert.equal(currentYearFromDate("1999-12-31"), null);
  const card = cardFromDeezer({
    id: 3135556,
    title: "Harder, Better, Faster, Stronger",
    link: "https://www.deezer.com/track/3135556",
    release_date: "2001-03-12",
    preview: "https://cdnt-preview.dzcdn.net/api/1/example.mp3",
    artist: { name: "Daft Punk" },
    album: {
      cover_xl: "https://cdn-images.dzcdn.net/images/cover/5718f7c81c27e0b2417e2a4c45224f8a/1000x1000-000000-80-0-0.jpg",
      genre_id: 113,
      genres: { data: [{ id: 113, name: "Dance" }] }
    }
  });
  assert.equal(card.source, "deezer");
  assert.equal(card.year, 2001);
  assert.equal(card.genre, "Dance");
  assert.equal(card.license, "Current release");
  assert.equal(card.listen_url, "https://www.deezer.com/track/3135556");
  assert.equal(card.audio_url, null);
  assert.match(card.note, /Deezer/);
  assert.equal(cardFromDeezer({
    id: 1,
    title: "Old",
    artist: { name: "Someone" },
    release_date: "1998-01-01",
    link: "https://www.deezer.com/track/1",
    album: { cover_xl: "https://cdn-images.dzcdn.net/images/cover/example/1000x1000-000000-80-0-0.jpg" }
  }), null);
});

test("maps a current featured row onto a Deezer listen card", () => {
  const post = toFeaturedPost({
    id: 9,
    source: "deezer",
    title: "Harder, Better, Faster, Stronger",
    artist: "Daft Punk",
    year: 2001,
    note: "2001 · Deezer",
    cover_url: "https://cdn-images.dzcdn.net/images/cover/example/1000x1000-000000-80-0-0.jpg",
    listen_url: "https://www.deezer.com/track/3135556",
    audio_url: "https://cdnt-preview.dzcdn.net/api/1/example.mp3",
    license: "Current release",
    genre: "Dance",
    kind: "single",
    views: 0,
    created_at: "2026-12-20T00:00:00.000Z"
  });
  assert.equal(post.card.links[0].key, "deezer");
  assert.equal(post.card.genre, "Dance");
  assert.equal(post.card.license, "Current release");
  assert.equal(post.audio_url, undefined);
  const apple = cardFromAppleRss({
    "im:name": { label: "Feeling" },
    "im:artist": { label: "Dabz Flp" },
    "im:releaseDate": { label: "2026-12-04T00:00:00-07:00" },
    id: { label: "https://music.apple.com/us/album/feeling/1?i=6823001722&uo=2" },
    "im:image": [{ label: "https://is1-ssl.mzstatic.com/image/thumb/example/170x170bb.png" }]
  });
  assert.equal(apple.source, "apple");
  assert.equal(apple.listen_url, "https://music.apple.com/us/album/feeling/1?i=6823001722&uo=2");
  assert.match(apple.cover_url, /600x600bb/);
});
