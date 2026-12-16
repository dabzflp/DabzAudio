import assert from "node:assert/strict";
import crypto from "node:crypto";
import test from "node:test";

process.env.CREATOR_ACCESS_ADMIN_EMAILS = "admin@example.com";
process.env.CREATOR_ACCESS_EMAIL_HASH_KEY = "creator-access-test-key-".padEnd(32, "x");
process.env.APP_BASE_URL = "https://dabzaudio.test";
process.env.RESEND_API_KEY = "";

const { pool } = await import("../db.js");
const { parseCreatorAccessCsv, redeemCreatorAccessInvite, registerCreatorAccessRoutes } = await import("../creator-access.js");

test("parses recipient CSVs, normalizes addresses, and reports invalid and duplicate rows", () => {
  const parsed = parseCreatorAccessCsv(
    "\uFEFFEmail Address,Name\r\nArtist@Example.com,\"A, B\"\r\nartist@example.com,duplicate\r\ninvalid,skip\r\njosé@example.com,non-ascii\r\nartist\u200B@example.com,zero-width\r\n,blank\r\nsecond@example.com,Second"
  );

  assert.deepEqual(parsed, {
    emails: ["artist@example.com", "second@example.com"],
    invalidCount: 3,
    duplicateCount: 1
  });
  assert.throws(() => parseCreatorAccessCsv(""), /Choose a CSV/);
  assert.throws(() => parseCreatorAccessCsv('email,name\n"unfinished'), /unfinished quoted field/);
});

test("creates one-time links for only eligible accounts and stores hashes, not invite tokens", async () => {
  const originalConnect = pool.connect;
  const queries = [];
  const client = {
    async query(sql, params = []) {
      queries.push({ sql, params });
      if (sql === "BEGIN" || sql === "COMMIT" || sql === "ROLLBACK") return { rows: [] };
      if (sql.includes("SELECT LOWER(email) AS email")) {
        return { rows: [{ email: "existing@example.com" }] };
      }
      if (sql.includes("SELECT email_hash")) {
        return {
          rows: [{
            email_hash: crypto.createHmac("sha256", process.env.CREATOR_ACCESS_EMAIL_HASH_KEY)
              .update("already-invited@example.com")
              .digest("hex")
          }]
        };
      }
      if (sql.includes("INSERT INTO lb_creator_access_campaigns")) {
        return { rows: [{ id: 17, expires_at: new Date("2026-12-01T00:00:00.000Z") }] };
      }
      if (sql.includes("INSERT INTO lb_creator_access_invites")) return { rows: [] };
      throw new Error("Unexpected database query: " + sql);
    },
    release() {}
  };
  pool.connect = async () => client;

  try {
    const routes = new Map();
    const app = {
      get: (route, ...handlers) => routes.set("GET " + route, handlers),
      post: (route, ...handlers) => routes.set("POST " + route, handlers)
    };
    registerCreatorAccessRoutes(app);
    const handler = routes.get("POST /api/admin/creator-access/campaigns").at(-1);
    const response = {
      statusCode: 200,
      status(code) { this.statusCode = code; return this; },
      json(value) { this.payload = value; return this; }
    };

    await handler({
      body: {
        name: "December Creator Access",
        csv: "email,name\nnew@example.com,New\nexisting@example.com,Existing\nNEW@example.com,Duplicate\nbad-email,Invalid\nsecond@example.com,Second\nalready-invited@example.com,Already invited"
      },
      user: { id: 4 },
      protocol: "https",
      get: () => "dabzaudio.test"
    }, response);

    assert.equal(response.statusCode, 201);
    assert.equal(response.payload.issuedCount, 2);
    assert.equal(response.payload.skippedExistingCount, 1);
    assert.equal(response.payload.skippedAlreadyInvitedCount, 1);
    assert.equal(response.payload.duplicateCount, 1);
    assert.equal(response.payload.invalidCount, 1);
    assert.deepEqual(response.payload.invites.map(({ email }) => email), [
      "new@example.com",
      "second@example.com"
    ]);

    const insert = queries.find(({ sql }) => sql.includes("INSERT INTO lb_creator_access_invites"));
    assert.ok(insert);
    assert.equal(insert.params.length, 9);
    assert.equal(insert.params.at(-1).toISOString(), "2026-12-01T00:00:00.000Z");
    assert.deepEqual(insert.params.filter((_, index) => index % 4 === 0).slice(0, 2), [17, 17]);
    assert.ok(insert.params.filter((_, index) => [1, 2].includes(index % 4) && index < 8)
      .every((value) => /^[a-f0-9]{64}$/.test(value)));
    assert.ok(insert.params.filter((_, index) => index % 4 === 3)
      .every((value) => typeof value === "string" && !value.includes("@")));
    assert.equal(JSON.stringify(insert.params).includes("creator-access"), false);
    assert.equal(queries.some(({ sql }) => sql === "COMMIT"), true);

    const tokens = response.payload.invites.map(({ url }) => {
      const parsed = new URL(url);
      assert.equal(parsed.origin, "https://dabzaudio.test");
      assert.equal(parsed.pathname, "/lyric-book/signup.html");
      assert.equal(parsed.search, "");
      return new URLSearchParams(parsed.hash.slice(1)).get("creatorAccess");
    });
    assert.ok(tokens.every((token) => token?.length === 43));
    assert.equal(new Set(tokens).size, tokens.length);
    assert.equal(JSON.stringify(insert.params).includes(tokens[0]), false);
  } finally {
    pool.connect = originalConnect;
  }
});

test("restricts Creator Access administration to configured account emails", () => {
  const routes = new Map();
  registerCreatorAccessRoutes({
    get: (route, ...handlers) => routes.set("GET " + route, handlers),
    post: (route, ...handlers) => routes.set("POST " + route, handlers)
  });
  const adminGate = routes.get("POST /api/admin/creator-access/campaigns").at(-3);
  const response = {
    statusCode: 200,
    status(code) { this.statusCode = code; return this; },
    json(value) { this.payload = value; return this; }
  };
  let nextCalled = false;

  adminGate({ user: { email: "other@example.com" } }, response, () => { nextCalled = true; });
  assert.equal(response.statusCode, 403);
  assert.equal(nextCalled, false);

  adminGate({ user: { email: "ADMIN@example.com" } }, response, () => { nextCalled = true; });
  assert.equal(nextCalled, true);
});

test("does not create an individual invitation when email delivery is unavailable", async () => {
  const originalConnect = pool.connect;
  pool.connect = async () => { throw new Error("Database should not be reached"); };
  try {
    const routes = new Map();
    registerCreatorAccessRoutes({
      get: (route, ...handlers) => routes.set("GET " + route, handlers),
      post: (route, ...handlers) => routes.set("POST " + route, handlers)
    });
    const handler = routes.get("POST /api/admin/creator-access/invites").at(-1);
    const response = {
      statusCode: 200,
      status(code) { this.statusCode = code; return this; },
      json(value) { this.payload = value; return this; }
    };

    await handler({ body: { email: "recipient@example.com" } }, response);
    assert.equal(response.statusCode, 503);
    assert.match(response.payload.error, /RESEND_API_KEY/);
  } finally {
    pool.connect = originalConnect;
  }
});

test("redeems an invitation only for its matching email and only once", async () => {
  const token = "one-time-token";
  let queries = 0;
  const client = {
    async query(sql, params) {
      queries++;
      assert.match(sql, /token_hash = \$1/);
      assert.match(sql, /email_hash = \$2/);
      assert.match(sql, /expires_at > NOW\(\)/);
      assert.match(sql, /redeemed_at IS NULL/);
      assert.equal(params[0], crypto.createHash("sha256").update(token).digest("hex"));
      assert.equal(
        params[1],
        crypto.createHmac("sha256", process.env.CREATOR_ACCESS_EMAIL_HASH_KEY)
          .update("artist@example.com")
          .digest("hex")
      );
      return { rows: queries === 1 ? [{ id: 29 }] : [] };
    }
  };

  assert.deepEqual(await redeemCreatorAccessInvite(client, {
    token,
    email: "Artist@Example.com",
    userId: 88
  }), { id: 29 });
  await assert.rejects(
    redeemCreatorAccessInvite(client, { token, email: "artist@example.com", userId: 89 }),
    /expired, already used, or belongs to a different email/
  );
});
