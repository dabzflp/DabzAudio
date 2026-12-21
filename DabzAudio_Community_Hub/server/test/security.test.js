import test from "node:test";
import assert from "node:assert/strict";
import { allowedHubOrigins, hubCorsOrigin, safeImageUrl } from "../security.js";

test("hub image URLs must be https and short enough to store", () => {
  assert.equal(safeImageUrl("https://res.cloudinary.com/demo/image/upload/cover.jpg"), "https://res.cloudinary.com/demo/image/upload/cover.jpg");
  assert.equal(safeImageUrl("http://example.com/cover.jpg"), null);
  assert.equal(safeImageUrl("javascript:alert(1)"), null);
  assert.equal(safeImageUrl(""), null);
});

test("hub CORS allows the public sites and local Creator Access", async () => {
  const check = hubCorsOrigin(allowedHubOrigins(""));
  const allowed = (origin) => new Promise((resolve) => check(origin, (_err, ok) => resolve(ok)));
  assert.equal(await allowed("https://dabzaudio.com"), true);
  assert.equal(await allowed("https://dabzflp.com"), true);
  assert.equal(await allowed("http://localhost:4000"), true);
  assert.equal(await allowed(undefined), true);
  assert.equal(await allowed("https://evil.example"), false);
});
