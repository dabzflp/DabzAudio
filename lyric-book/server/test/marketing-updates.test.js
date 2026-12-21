import assert from "node:assert/strict";
import crypto from "node:crypto";
import { Readable, Writable } from "node:stream";
import test from "node:test";
import { v2 as cloudinary } from "cloudinary";

process.env.CREATOR_ACCESS_ADMIN_EMAILS = "admin@example.com";
process.env.CREATOR_ACCESS_EMAIL_HASH_KEY = "creator-access-email-test-key".padEnd(32, "x");
process.env.APP_BASE_URL = "https://dabzaudio.test";
process.env.RESEND_API_KEY = "re_marketing_update_test_key";
process.env.RESEND_WEBHOOK_SECRET = `whsec_${Buffer.alloc(32, "w").toString("base64")}`;

const requests = [];
let nextStatus = 200;
const originalFetch = globalThis.fetch;
globalThis.fetch = async (url, options) => {
  requests.push({ url, options });
  const status = nextStatus;
  nextStatus = 200;
  const body = status === 200
    ? { id: `email-${requests.length}` }
    : { name: "application_error", message: "provider unavailable" };
  return new Response(JSON.stringify(body), {
    status,
    headers: { "Content-Type": "application/json" }
  });
};

const { pool } = await import("../db.js");
const { Webhook } = await import("standardwebhooks");
const { handleCreatorAccessResendWebhook } = await import("../creator-access.js");
const { registerMarketingUpdateRoutes } = await import("../marketing-updates.js");

function hashEmail(email) {
  return crypto.createHmac("sha256", process.env.CREATOR_ACCESS_EMAIL_HASH_KEY)
    .update(email)
    .digest("hex");
}

function response() {
  return {
    statusCode: 200,
    status(code) { this.statusCode = code; return this; },
    json(value) { this.payload = value; return this; }
  };
}

test("creator updates use a separate Resend tag and do not write invitations", async (t) => {
  const routes = new Map();
  registerMarketingUpdateRoutes({
    get: (route, ...handlers) => routes.set("GET " + route, handlers),
    post: (route, ...handlers) => routes.set("POST " + route, handlers)
  });
  const sendHandler = routes.get("POST /api/admin/creator-access/marketing/sends").at(-1);
  const campaignHandler = routes.get("POST /api/admin/creator-access/marketing/campaigns").at(-1);
  const progressHandler = routes.get("GET /api/admin/creator-access/marketing/campaigns/:id/progress").at(-1);
  const summaryHandler = routes.get("GET /api/admin/creator-access/marketing/summary").at(-1);
  const originalConnect = pool.connect;
  const originalQuery = pool.query;

  function restore() {
    pool.connect = originalConnect;
    pool.query = originalQuery;
    nextStatus = 200;
  }

  async function callSend(body, file, files) {
    const res = response();
    await sendHandler({ body, file, files, user: { id: 8, email: "admin@example.com" } }, res);
    return res;
  }

  async function callCampaign(body, file, files) {
    const res = response();
    await campaignHandler({ body, file, files, user: { id: 8, email: "admin@example.com" } }, res);
    return res;
  }

  function mockCloudinaryImage(url) {
    cloudinary.config({ cloud_name: "test-cloud", api_key: "test-key", api_secret: "test-secret" });
    cloudinary.uploader.upload_stream = (options, callback) => {
      assert.equal(options.folder, "lyricbook/marketing");
      assert.equal(options.transformation[0].crop, "limit");
      assert.equal(options.transformation[0].width, 1200);
      return new Writable({
        write(_chunk, _encoding, next) { next(); },
        final(next) {
          callback(null, { secure_url: url });
          next();
        }
      });
    };
  }

  function mockWrites({ blockedEmail = "" } = {}) {
    const queries = [];
    pool.connect = async () => ({
      async query(sql, params = []) {
        queries.push({ sql, params });
        if (sql === "BEGIN" || sql === "COMMIT" || sql === "ROLLBACK") return { rows: [] };
        if (sql.includes("email.complained")) {
          const blocked = blockedEmail ? hashEmail(blockedEmail) : "";
          const hashes = params[0] || [];
          return { rows: blocked && hashes.includes(blocked) ? [{ email_hash: blocked }] : [] };
        }
        if (sql.includes("INSERT INTO lb_marketing_campaigns")) return { rows: [{ id: 7 }] };
        if (sql.includes("INSERT INTO lb_marketing_recipients")) {
          const rows = [];
          for (let index = 0; index < params.length; index += 3) {
            rows.push({ id: 70 + rows.length, email_hash: params[index + 1] });
          }
          return { rows };
        }
        throw new Error("Unexpected database query: " + sql);
      },
      release() {}
    });
    pool.query = async (sql, params = []) => {
      queries.push({ sql, params });
      if (sql.includes("UPDATE lb_marketing_recipients")) return { rows: [] };
      throw new Error("Unexpected database query: " + sql);
    };
    return queries;
  }

  try {
    await t.test("sends one update with a pdf and escapes the message", async () => {
      requests.length = 0;
      const queries = mockWrites();
      const sent = await callSend({
        email: "Artist@Example.com",
        kind: "artist_of_week",
        artistName: "A & B",
        featureTitle: "Night Drive",
        body: "<script>alert(1)</script>",
        ctaUrl: "https://dabzaudio.test/listen",
        ctaLabel: "Listen <now>"
      }, {
        originalname: "one-sheet.pdf",
        buffer: Buffer.from("%PDF-1.7\nOne sheet")
      });
      assert.equal(sent.statusCode, 201);
      assert.equal(sent.payload.sent, true);
      assert.equal(sent.payload.subject, "Artist of the week: A & B");
      const message = JSON.parse(requests[0].options.body);
      assert.equal(message.to, "artist@example.com");
      assert.equal(message.subject, "Artist of the week: A & B");
      assert.deepEqual(message.tags, [{ name: "marketing_recipient_id", value: "70" }]);
      assert.equal(message.attachments[0].filename, "one-sheet.pdf");
      assert.match(message.html, /Artist of the week/);
      assert.match(message.html, /A &amp; B/);
      assert.match(message.html, /&lt;script&gt;alert\(1\)&lt;\/script&gt;/);
      assert.match(message.html, /Listen &lt;now&gt;/);
      assert.doesNotMatch(message.html, /<script>/);
      assert.doesNotMatch(message.html, /Accept your invitation/);
      assert.doesNotMatch(message.html, /creatorAccess=/);
      assert.match(message.html, /Unsubscribe/);
      assert.match(message.html, /unsubscribe\.html\?token=/);
      assert.doesNotMatch(message.html, /Reply to this email/);
      assert.match(message.headers["List-Unsubscribe"], /\/api\/marketing\/unsubscribe\?token=/);
      assert.equal(message.headers["List-Unsubscribe-Post"], "List-Unsubscribe=One-Click");
      assert.equal(queries.some(({ sql }) => sql.includes("INSERT INTO lb_creator_access")), false);
      assert.equal(queries.some(({ sql }) => sql.includes("lb_users")), false);
      assert.equal(JSON.stringify(queries).includes("artist@example.com"), false);
    });

    await t.test("skips an opted-out address and still mails the rest of a csv", async () => {
      requests.length = 0;
      const queries = mockWrites({ blockedEmail: "blocked@example.com" });
      const sent = await callCampaign({
        kind: "new_release",
        artistName: "Dabz",
        featureTitle: "OTW",
        body: "The record is on the way.",
        csv: "Email Address\nartist@example.com\nblocked@example.com\nartist@example.com\nnot-an-email"
      });
      assert.equal(sent.statusCode, 201);
      assert.equal(sent.payload.sentCount, 1);
      assert.equal(sent.payload.skippedSuppressedCount, 1);
      assert.equal(sent.payload.duplicateCount, 1);
      assert.equal(sent.payload.invalidCount, 1);
      assert.equal(requests.length, 1);
      assert.equal(JSON.parse(requests[0].options.body).to, "artist@example.com");
      assert.equal(JSON.parse(requests[0].options.body).subject, "New release on the way: OTW");
      assert.equal(queries.some(({ sql }) => sql.includes("INSERT INTO lb_creator_access")), false);
      assert.equal(queries.some(({ sql }) => sql.includes("FROM lb_users")), false);
    });

    await t.test("refuses a single opted-out address", async () => {
      requests.length = 0;
      mockWrites({ blockedEmail: "blocked@example.com" });
      const sent = await callSend({
        email: "blocked@example.com",
        kind: "custom",
        subject: "Studio note",
        body: "Hello from the studio."
      });
      assert.equal(sent.statusCode, 422);
      assert.match(sent.payload.error, /opted out/);
      assert.equal(requests.length, 0);
    });

    await t.test("does not open a database transaction for an incomplete update", async () => {
      pool.connect = async () => { throw new Error("database should not be reached"); };
      const sent = await callSend({
        email: "artist@example.com",
        kind: "artist_of_week",
        body: "Hello"
      });
      assert.equal(sent.statusCode, 400);
      assert.match(sent.payload.error, /artist name/);
    });

    await t.test("keeps update summary counts off the invitation funnel", async () => {
      const queries = [];
      pool.query = async (sql) => {
        queries.push(sql);
        if (sql.includes("COUNT(*) AS recipients")) {
          return {
            rows: [{
              recipients: "4", sent: "3", delivered: "2", opened: "1", clicked: "0",
              delayed: "0", failed: "1", bounced: "0", complained: "0", suppressed: "0"
            }]
          };
        }
        if (sql.includes("FROM lb_marketing_recipients r")) return { rows: [] };
        throw new Error("Unexpected database query: " + sql);
      };
      const res = response();
      await summaryHandler({}, res);
      assert.equal(res.statusCode, 200);
      assert.equal(res.payload.summary.recipients, "4");
      assert.equal("redeemed" in res.payload.summary, false);
      assert.equal("issued" in res.payload.summary, false);
      assert.match(queries[0], /FROM lb_marketing_recipients r/);
      assert.doesNotMatch(queries.join("\n"), /lb_creator_access_invites|redeemed_at/);
    });

    await t.test("sends a csv in the background and reports separate progress", async () => {
      requests.length = 0;
      mockWrites();
      const accepted = await callCampaign({
        async: "true",
        kind: "custom",
        subject: "Friday note",
        body: "See you in the room.",
        csv: "artist@example.com"
      });
      assert.equal(accepted.statusCode, 202);
      assert.equal(accepted.payload.status, "sending");
      const started = Date.now();
      let done;
      while (Date.now() - started < 2000) {
        const progress = response();
        await progressHandler({ params: { id: String(accepted.payload.campaignId) } }, progress);
        if (progress.payload.status === "completed") {
          done = progress;
          break;
        }
        await new Promise((resolve) => setTimeout(resolve, 20));
      }
      assert.equal(done.payload.sentCount, 1);
      assert.equal(done.payload.recipients[0].email, "artist@example.com");
      assert.equal(done.payload.recipients[0].emailStatus, "sent");
      assert.deepEqual(JSON.parse(requests[0].options.body).tags, [
        { name: "marketing_recipient_id", value: "70" }
      ]);
    });

    await t.test("stores marketing webhook events without touching invitation rows", async () => {
      const queries = [];
      pool.connect = async () => ({
        async query(sql, params = []) {
          queries.push({ sql, params });
          if (sql === "BEGIN" || sql === "COMMIT" || sql === "ROLLBACK") return { rows: [] };
          if (sql.includes("lb_creator_access")) throw new Error("Invitation table used for a creator update: " + sql);
          if (sql.includes("FROM lb_marketing_recipients")) {
            return { rows: [{ id: "9", resend_email_id: null }] };
          }
          if (sql.includes("INSERT INTO lb_marketing_email_events")) return { rows: [{ id: 1 }] };
          if (sql.includes("UPDATE lb_marketing_recipients")) return { rows: [] };
          throw new Error("Unexpected database query: " + sql);
        },
        release() {}
      });
      const webhook = new Webhook(process.env.RESEND_WEBHOOK_SECRET);
      const eventId = "evt-marketing-1";
      const timestamp = new Date();
      const payload = {
        type: "email.delivered",
        created_at: timestamp.toISOString(),
        data: { email_id: "email-9", tags: { marketing_recipient_id: "9" } }
      };
      const body = Buffer.from(JSON.stringify(payload));
      const res = response();
      await handleCreatorAccessResendWebhook({
        body,
        get(name) {
          return {
            "svix-id": eventId,
            "svix-timestamp": String(Math.floor(timestamp.getTime() / 1000)),
            "svix-signature": webhook.sign(eventId, timestamp, body)
          }[name];
        }
      }, res);
      assert.equal(res.statusCode, 200);
      assert.equal(res.payload.received, true);
      assert.equal(queries.some(({ sql }) => sql.includes("INSERT INTO lb_marketing_email_events")), true);
      assert.equal(queries.some(({ sql }) => sql.includes("lb_creator_access")), false);
    });

    await t.test("keeps an invitation webhook on the invitation tables", async () => {
      const queries = [];
      pool.connect = async () => ({
        async query(sql, params = []) {
          queries.push({ sql, params });
          if (sql === "BEGIN" || sql === "COMMIT" || sql === "ROLLBACK") return { rows: [] };
          if (sql.includes("lb_marketing_")) throw new Error("Marketing table used for an invitation: " + sql);
          if (sql.includes("SELECT id, resend_email_id FROM lb_creator_access_invites")) {
            return { rows: [{ id: "400", resend_email_id: null }] };
          }
          if (sql.includes("INSERT INTO lb_creator_access_email_events")) return { rows: [{ id: 1 }] };
          if (sql.includes("UPDATE lb_creator_access_invites")) return { rows: [] };
          throw new Error("Unexpected database query: " + sql);
        },
        release() {}
      });
      const webhook = new Webhook(process.env.RESEND_WEBHOOK_SECRET);
      const eventId = "evt-invite-still-works";
      const timestamp = new Date();
      const payload = {
        type: "email.delivered",
        created_at: timestamp.toISOString(),
        data: { email_id: "email-1", tags: { creator_access_invite_id: "400" } }
      };
      const body = Buffer.from(JSON.stringify(payload));
      const res = response();
      await handleCreatorAccessResendWebhook({
        body,
        get(name) {
          return {
            "svix-id": eventId,
            "svix-timestamp": String(Math.floor(timestamp.getTime() / 1000)),
            "svix-signature": webhook.sign(eventId, timestamp, body)
          }[name];
        }
      }, res);
      assert.equal(res.statusCode, 200);
      assert.equal(res.payload.duplicate, false);
      assert.equal(queries.some(({ sql }) => sql.includes("INSERT INTO lb_creator_access_email_events")), true);
    });

    await t.test("restricts creator updates to the same admin allowlist", () => {
      const adminGate = routes.get("POST /api/admin/creator-access/marketing/campaigns").at(-3);
      const res = response();
      let nextCalled = false;
      adminGate({ user: { email: "other@example.com" } }, res, () => { nextCalled = true; });
      assert.equal(res.statusCode, 403);
      assert.equal(nextCalled, false);
      adminGate({ user: { email: "ADMIN@example.com" } }, res, () => { nextCalled = true; });
      assert.equal(nextCalled, true);
    });

    await t.test("puts one Cloudinary image in a single update and a csv update", async () => {
      const imageUrl = "https://res.cloudinary.com/test-cloud/image/upload/c_limit,w_1200/v1/lyricbook/marketing/cover.jpg";
      mockCloudinaryImage(imageUrl);
      const image = {
        originalname: "cover.jpg",
        mimetype: "image/jpeg",
        buffer: Buffer.from([0xff, 0xd8, 0xff, 0xd9])
      };

      requests.length = 0;
      const singleQueries = mockWrites();
      const single = await callSend({
        email: "artist@example.com",
        kind: "new_release",
        artistName: "Dabz",
        featureTitle: "Night Drive",
        body: "The cover is out."
      }, undefined, { image: [image] });
      assert.equal(single.statusCode, 201);
      const singleMessage = JSON.parse(requests[0].options.body);
      assert.match(singleMessage.html, /<img src="https:\/\/res\.cloudinary\.com\/test-cloud\/image\/upload\/c_limit,w_1200\/v1\/lyricbook\/marketing\/cover\.jpg"/);
      assert.match(singleMessage.html, /height:auto/);
      assert.match(singleMessage.html, /width:100%/);
      assert.equal(singleQueries.some(({ sql, params }) => sql.includes("INSERT INTO lb_marketing_campaigns") && params.includes(imageUrl)), true);

      requests.length = 0;
      mockWrites();
      const csv = await callCampaign({
        kind: "new_release",
        artistName: "Dabz",
        featureTitle: "Night Drive",
        body: "The cover is out.",
        csv: "artist@example.com"
      }, undefined, { image: [image] });
      assert.equal(csv.statusCode, 201);
      assert.equal(csv.payload.sentCount, 1);
      assert.match(JSON.parse(requests[0].options.body).html, /height:auto/);
      assert.match(JSON.parse(requests[0].options.body).html, /lyricbook\/marketing\/cover\.jpg/);
    });

    await t.test("rejects a non-pdf attachment before send", async () => {
      const upload = routes.get("POST /api/admin/creator-access/marketing/sends").at(-2);
      const boundary = "marketing-update-boundary";
      const body = [
        `--${boundary}\r\nContent-Disposition: form-data; name="pdf"; filename="notes.txt"\r\nContent-Type: text/plain\r\n\r\nhello`,
        `\r\n--${boundary}--\r\n`
      ].join("");
      const request = Readable.from([Buffer.from(body)]);
      request.headers = {
        "content-type": `multipart/form-data; boundary=${boundary}`,
        "content-length": String(Buffer.byteLength(body))
      };
      const res = response();
      await new Promise((resolve) => {
        let settled = false;
        const finish = () => { if (!settled) { settled = true; resolve(); } };
        upload(request, res, finish);
        const json = res.json.bind(res);
        res.json = (value) => { json(value); finish(); return res; };
      });
      assert.equal(res.statusCode, 400);
      assert.match(res.payload.error, /Choose a PDF/);
    });

    await t.test("rejects a non-image update picture before send", async () => {
      const upload = routes.get("POST /api/admin/creator-access/marketing/sends").at(-2);
      const boundary = "marketing-image-boundary";
      const body = [
        `--${boundary}\r\nContent-Disposition: form-data; name="image"; filename="notes.txt"\r\nContent-Type: text/plain\r\n\r\nhello`,
        `\r\n--${boundary}--\r\n`
      ].join("");
      const request = Readable.from([Buffer.from(body)]);
      request.headers = {
        "content-type": `multipart/form-data; boundary=${boundary}`,
        "content-length": String(Buffer.byteLength(body))
      };
      const res = response();
      await new Promise((resolve) => {
        let settled = false;
        const finish = () => { if (!settled) { settled = true; resolve(); } };
        upload(request, res, finish);
        const json = res.json.bind(res);
        res.json = (value) => { json(value); finish(); return res; };
      });
      assert.equal(res.statusCode, 400);
      assert.match(res.payload.error, /Choose a JPEG, PNG, WebP, GIF, or HEIC image/);
    });

    await t.test("unsubscribes a signed address and rejects a bad token", async () => {
      const { marketingUnsubscribeToken } = await import("../marketing-updates.js");
      const postHandler = routes.get("POST /api/marketing/unsubscribe").at(-1);
      const queries = [];
      pool.query = async (sql, params = []) => {
        queries.push({ sql, params });
        if (sql.includes("INSERT INTO lb_marketing_unsubscribes")) return { rows: [] };
        throw new Error("Unexpected database query: " + sql);
      };

      const bad = response();
      await postHandler({ query: {}, body: { token: "not-a-token" } }, bad);
      assert.equal(bad.statusCode, 400);
      assert.equal(queries.length, 0);

      const token = marketingUnsubscribeToken("artist@example.com");
      const ok = response();
      await postHandler({ query: { token }, body: {} }, ok);
      assert.equal(ok.statusCode, 200);
      assert.equal(ok.payload.unsubscribed, true);
      assert.equal(queries[0].params[0], hashEmail("artist@example.com"));
      assert.equal(JSON.stringify(queries).includes("artist@example.com"), false);
    });
  } finally {
    restore();
    globalThis.fetch = originalFetch;
  }
});
