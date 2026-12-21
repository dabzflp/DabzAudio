import test from "node:test";
import assert from "node:assert/strict";
import { createOriginCheck } from "../origin-check.js";

function run(middleware, req) {
  return new Promise((resolve) => {
    const res = {
      statusCode: 200,
      status(code) {
        this.statusCode = code;
        return this;
      },
      json(body) {
        resolve({ status: this.statusCode, body, next: false });
      }
    };
    middleware(req, res, () => resolve({ status: 200, next: true }));
  });
}

test("state-changing requests from an unknown origin are rejected", async () => {
  const check = createOriginCheck({
    isAllowedOrigin: (origin) => origin === "https://dabzaudio.com",
    nodeEnv: "production"
  });
  const blocked = await run(check, {
    method: "POST",
    path: "/api/playback/releases",
    headers: { origin: "https://evil.example" },
    get(name) { return this.headers[name]; }
  });
  assert.equal(blocked.status, 403);

  const allowed = await run(check, {
    method: "POST",
    path: "/api/playback/releases",
    headers: { origin: "https://dabzaudio.com" },
    get(name) { return this.headers[name]; }
  });
  assert.equal(allowed.next, true);
});

test("analytics posts from a Hub origin are allowed", async () => {
  const check = createOriginCheck({
    isAllowedOrigin: () => false,
    isAnalyticsOrigin: (origin) => origin === "https://dabzflp.com",
    nodeEnv: "production"
  });
  const allowed = await run(check, {
    method: "POST",
    path: "/api/analytics/event",
    headers: { origin: "https://dabzflp.com" },
    get(name) { return this.headers[name]; }
  });
  assert.equal(allowed.next, true);
});

test("webhooks and safe reads skip the origin check", async () => {
  const check = createOriginCheck({
    isAllowedOrigin: () => false,
    nodeEnv: "production"
  });
  const webhook = await run(check, {
    method: "POST",
    path: "/api/stripe/webhook",
    headers: { origin: "https://evil.example" },
    get(name) { return this.headers[name]; }
  });
  assert.equal(webhook.next, true);
  const unsubscribe = await run(check, {
    method: "POST",
    path: "/api/marketing/unsubscribe",
    headers: { origin: "https://evil.example" },
    get(name) { return this.headers[name]; }
  });
  assert.equal(unsubscribe.next, true);
  const read = await run(check, {
    method: "GET",
    path: "/api/auth/me",
    headers: { origin: "https://evil.example" },
    get(name) { return this.headers[name]; }
  });
  assert.equal(read.next, true);
});
