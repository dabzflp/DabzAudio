import test from "node:test";
import assert from "node:assert/strict";
import {
  analyticsRange,
  isAnalyticsOrigin,
  loadAnalyticsSummary,
  normalizeAnalyticsEvent,
  registerAnalyticsRoutes
} from "../analytics.js";
import { pool } from "../db.js";

test("analytics events accept only allowlisted products, names, and visitor keys", () => {
  assert.deepEqual(
    normalizeAnalyticsEvent({
      product: "hub",
      event: "page_view",
      path: "/community-hub/?x=1",
      visitor: "visitor_01"
    }),
    { product: "hub", eventName: "page_view", path: "/community-hub/", visitorKey: "visitor_01" }
  );
  assert.equal(normalizeAnalyticsEvent({ product: "ads", event: "page_view", visitor: "visitor_01" }).error, "Unknown product.");
  assert.equal(normalizeAnalyticsEvent({ product: "site", event: "email", visitor: "visitor_01" }).error, "Unknown event.");
  assert.equal(normalizeAnalyticsEvent({ product: "site", event: "click", visitor: "no" }).error, "A valid visitor key is required.");
});

test("analytics ranges default to 30 days and keep invitation clicks separate from update clicks", () => {
  assert.equal(analyticsRange("7d").range, "7d");
  assert.equal(analyticsRange("all").range, "all");
  assert.equal(analyticsRange("nope").range, "30d");
  assert.equal(analyticsRange().days, 30);
});

test("analytics origins allow DabzAudio pages and reject unknown sites", () => {
  assert.equal(isAnalyticsOrigin("https://dabzaudio.com"), true);
  assert.equal(isAnalyticsOrigin("https://dabzflp.com"), true);
  assert.equal(isAnalyticsOrigin("http://localhost:3000"), true);
  assert.equal(isAnalyticsOrigin("https://evil.example"), false);
});

test("analytics routes register a public ingest and an admin summary", () => {
  const routes = new Map();
  const app = {
    get: (route, ...handlers) => routes.set("GET " + route, handlers),
    post: (route, ...handlers) => routes.set("POST " + route, handlers)
  };
  registerAnalyticsRoutes(app);
  assert.equal(routes.get("POST /api/analytics/event").length, 2);
  assert.equal(routes.get("GET /api/admin/creator-access/analytics").length, 3);
});

test("analytics admin summary rejects unsigned requests", async () => {
  const routes = new Map();
  const app = {
    get: (route, ...handlers) => routes.set("GET " + route, handlers),
    post: (route, ...handlers) => routes.set("POST " + route, handlers)
  };
  registerAnalyticsRoutes(app);
  const [requireAuth] = routes.get("GET /api/admin/creator-access/analytics");
  const result = await new Promise((resolve) => {
    const res = {
      statusCode: 200,
      status(code) { this.statusCode = code; return this; },
      json(body) { resolve({ status: this.statusCode, body }); },
      clearCookie() {}
    };
    requireAuth({ headers: {}, method: "GET", path: "/api/admin/creator-access/analytics" }, res, () => {
      resolve({ status: 200, next: true });
    });
  });
  assert.equal(result.status, 401);
});

test("analytics summary keeps invitation clicks separate from update clicks", async () => {
  try {
    const summary = await loadAnalyticsSummary("30d");
    const clickKeys = summary.clickBreakdown.map((row) => row.key);
    assert.equal(summary.range, "30d");
    assert.ok(clickKeys.includes("invite_clicks"));
    assert.ok(clickKeys.includes("update_clicks"));
    assert.equal(
      summary.clickBreakdown.find((row) => row.key === "invite_clicks").label,
      "Invitation clicks"
    );
    assert.equal(
      summary.clickBreakdown.find((row) => row.key === "update_clicks").label,
      "Update clicks"
    );
    const payload = JSON.stringify(summary);
    assert.equal(/[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}/i.test(payload), false);
    assert.equal(Object.hasOwn(summary, "email"), false);
    assert.equal(Object.hasOwn(summary, "usersList"), false);
  } finally {
    await pool.end();
  }
});
