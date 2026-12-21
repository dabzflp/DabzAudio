/**
 * Music genres for album cards. Artist uploads pick one of these names.
 * Featured catalog rows store the same names after DSP genre mapping.
 */

export const ALBUM_GENRES = [
  "Hip-Hop",
  "R&B",
  "Pop",
  "Afrobeats",
  "Dance",
  "Electronic",
  "Rock",
  "Alternative",
  "Country",
  "Jazz",
  "Soul",
  "Gospel",
  "Latin",
  "Reggae",
  "Classical",
  "Folk",
  "Blues",
  "Metal",
  "Soundtrack",
  "Other"
];

const GENRE_SET = new Set(ALBUM_GENRES);

const DEEZER_ID_MAP = {
  132: "Pop",
  116: "Hip-Hop",
  122: "Latin",
  152: "Rock",
  113: "Dance",
  165: "R&B",
  85: "Alternative",
  186: "Gospel",
  106: "Electronic",
  466: "Folk",
  144: "Reggae",
  129: "Jazz",
  84: "Country",
  67: "Latin",
  65: "Latin",
  98: "Classical",
  173: "Soundtrack",
  464: "Metal",
  169: "Soul",
  2: "Afrobeats",
  16: "Other",
  153: "Blues",
  75: "Latin",
  71: "Latin",
  81: "Other",
  95: "Other",
  197: "Latin"
};

const NAME_MAP = {
  "hip hop": "Hip-Hop",
  "hip-hop": "Hip-Hop",
  "rap/hip hop": "Hip-Hop",
  "rap/hip-hop": "Hip-Hop",
  rap: "Hip-Hop",
  "r&b": "R&B",
  "r&b/soul": "R&B",
  "rhythm and blues": "R&B",
  pop: "Pop",
  "african music": "Afrobeats",
  afrobeats: "Afrobeats",
  "afro beat": "Afrobeats",
  "afro-beat": "Afrobeats",
  afrobeat: "Afrobeats",
  afropop: "Afrobeats",
  dance: "Dance",
  electro: "Electronic",
  electronic: "Electronic",
  electronica: "Electronic",
  rock: "Rock",
  alternative: "Alternative",
  country: "Country",
  jazz: "Jazz",
  "soul & funk": "Soul",
  soul: "Soul",
  funk: "Soul",
  christian: "Gospel",
  gospel: "Gospel",
  "christian & gospel": "Gospel",
  latin: "Latin",
  "latin music": "Latin",
  reggaeton: "Latin",
  salsa: "Latin",
  cumbia: "Latin",
  "traditional mexicano": "Latin",
  "brazilian music": "Latin",
  reggae: "Reggae",
  classical: "Classical",
  folk: "Folk",
  blues: "Blues",
  metal: "Metal",
  "films/games": "Soundtrack",
  soundtrack: "Soundtrack",
  "tv soundtrack": "Soundtrack"
};

export function normalizeGenre(raw) {
  const text = String(raw || "").replace(/\s+/g, " ").trim();
  if (!text) return "";
  if (GENRE_SET.has(text)) return text;
  return NAME_MAP[text.toLowerCase()] || "";
}

export function genreOrOther(raw) {
  return normalizeGenre(raw) || "Other";
}

export function genreFromDeezerAlbum(album) {
  const named = album?.genres?.data?.[0]?.name;
  if (named) return genreOrOther(named);
  const id = Number(album?.genre_id);
  return DEEZER_ID_MAP[id] || "Other";
}

export function genreFromApple(raw) {
  return genreOrOther(raw);
}

export function genreSortSql(column) {
  const cases = ALBUM_GENRES.map((genre, index) => `WHEN '${genre.replace(/'/g, "''")}' THEN ${index + 1}`);
  return `CASE ${column} ${cases.join(" ")} ELSE ${ALBUM_GENRES.length + 1} END`;
}
