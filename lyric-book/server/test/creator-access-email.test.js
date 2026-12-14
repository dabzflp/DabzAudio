import assert from "node:assert/strict";
import { Readable } from "node:stream";
import test from "node:test";

process.env.CREATOR_ACCESS_ADMIN_EMAILS = "admin@example.com";
process.env.CREATOR_ACCESS_EMAIL_HASH_KEY = "creator-access-email-test-key".padEnd(32, "x");
process.env.APP_BASE_URL = "https://dabzaudio.test";
process.env.RESEND_API_KEY = "re_creator_access_test_key";
process.env.RESEND_WEBHOOK_SECRET = `whsec_${Buffer.alloc(32, "w").toString("base64")}`;

const requests = [];
const responses = [
  { status: 200, body: { id: "email-1" } },
  { status: 503, body: { name: "application_error", message: "provider unavailable" } }
];
const originalFetch = globalThis.fetch;
globalThis.fetch = async (url, options) => {
  requests.push({ url, options });
  const response = responses.shift();
  return new Response(JSON.stringify(response.body), {
    status: response.status,
    headers: { "Content-Type": "application/json" }
  });
};

const { pool } = await import("../db.js");
const { Webhook } = await import("standardwebhooks");
const {
  handleCreatorAccessResendWebhook,
  registerCreatorAccessRoutes
} = await import("../creator-access.js");

test.after(() => {
  globalThis.fetch = originalFetch;
});

test("sends an individual Creator Access email and returns a manual link if delivery fails", async () => {
  const originalConnect = pool.connect;
  const originalQuery = pool.query;
  const storedInviteParams = [];
  const statusUpdates = [];
  let campaignId = 40;
  let inviteId = 400;
  pool.connect = async () => {
    const id = campaignId++;
    return {
      async query(sql, params = []) {
        if (sql === "BEGIN" || sql === "COMMIT" || sql === "ROLLBACK") return { rows: [] };
        if (sql.includes("SELECT id FROM lb_users")) return { rows: [] };
        if (sql.includes("SELECT id") && sql.includes("lb_creator_access_invites")) return { rows: [] };
        if (sql.includes("INSERT INTO lb_creator_access_campaigns")) {
          return { rows: [{ id, expires_at: new Date(Date.now() + 60 * 86400000) }] };
        }
        if (sql.includes("INSERT INTO lb_creator_access_invites")) {
          storedInviteParams.push(params);
          return { rows: [{ id: inviteId++ }] };
        }
        throw new Error("Unexpected database query: " + sql);
      },
      release() {}
    };
  };
  pool.query = async (sql, params = []) => {
    if (sql.includes("COUNT(*) AS issued")) {
      return {
        rows: [{
          issued: "1", sent: "1", delivered: "1", failed: "0", bounced: "0",
          complained: "0", opened: "0", clicked: "0", redeemed: "0", expired: "0"
        }]
      };
    }
    if (sql.includes("SELECT i.id, c.name")) {
      return {
        rows: [{
          id: "400",
          campaign_name: "DabzAudio Creator Access - Individual",
          recipient_email_encrypted: storedInviteParams[0][4],
          email_status: "sent",
          email_sent_at: new Date(),
          expires_at: new Date(Date.now() + 60 * 86400000),
          redeemed_at: null,
          events: []
        }]
      };
    }
    statusUpdates.push({ sql, params });
    return { rows: [] };
  };

  try {
    const routes = new Map();
    registerCreatorAccessRoutes({
      get: (route, ...handlers) => routes.set("GET " + route, handlers),
      post: (route, ...handlers) => routes.set("POST " + route, handlers)
    });
    const handler = routes.get("POST /api/admin/creator-access/invites").at(-1);
    async function call(email, file) {
      const response = {
        statusCode: 200,
        status(code) { this.statusCode = code; return this; },
        json(value) { this.payload = value; return this; }
      };
      await handler({
        body: { email },
        file,
        user: { id: 8 },
        protocol: "https",
        get: () => "dabzaudio.test"
      }, response);
      return response;
    }

    const sent = await call("first@example.com", {
      originalname: "welcome-pack.pdf",
      buffer: Buffer.from("%PDF-1.7\nCreator Access information")
    });
    assert.equal(sent.statusCode, 201);
    assert.equal(sent.payload.sent, true);
    assert.equal(requests[0].url, "https://api.resend.com/emails");
    const sentEmail = JSON.parse(requests[0].options.body);
    assert.equal(sentEmail.to, "first@example.com");
    assert.equal(sentEmail.subject, "You're invited to DabzAudio Lyric Book");
    assert.deepEqual(sentEmail.attachments, [{
      filename: "welcome-pack.pdf",
      content: Buffer.from("%PDF-1.7\nCreator Access information").toString("base64"),
      content_type: "application/pdf"
    }]);
    assert.deepEqual(sentEmail.tags, [{ name: "creator_access_invite_id", value: "400" }]);
    assert.match(sentEmail.html, /Your Lyric Book invitation/);
    assert.match(sentEmail.html, /30-day free trial/);
    assert.doesNotMatch(sentEmail.html, /DabzAudio Creator Access/);
    assert.match(sentEmail.html, /border:1px solid #ff7a00/);
    assert.match(sentEmail.html, /height:18px/);
    assert.doesNotMatch(sentEmail.html, />DA<\/div>/);
    assert.match(sentEmail.html, /https:\/\/dabzaudio\.test\/lyric-book\/signup\.html#creatorAccess=/);

    const failed = await call("second@example.com");
    assert.equal(failed.statusCode, 502);
    assert.equal(failed.payload.inviteCreated, true);
    assert.equal(failed.payload.emailAccepted, false);
    assert.match(failed.payload.inviteUrl, /#creatorAccess=/);
    assert.equal(JSON.parse(requests[1].options.body).attachments, undefined);
    assert.equal(storedInviteParams.length, 2);
    assert.ok(storedInviteParams.every((params) =>
      !JSON.stringify(params).includes("first@example.com")
      && !JSON.stringify(params).includes("second@example.com")
    ));
    assert.equal(statusUpdates.filter(({ sql }) => sql.includes("email_status = 'sent'")).length, 1);
    assert.equal(statusUpdates.filter(({ sql }) => sql.includes("email_status = 'failed'")).length, 1);

    const activityHandler = routes.get("GET /api/admin/creator-access/activity").at(-1);
    const activityResponse = {
      statusCode: 200,
      status(code) { this.statusCode = code; return this; },
      json(value) { this.payload = value; return this; }
    };
    await activityHandler({}, activityResponse);
    assert.equal(activityResponse.statusCode, 200);
    assert.equal(activityResponse.payload.invites[0].recipientEmail, "first@example.com");
    assert.equal(activityResponse.payload.summary.issued, "1");
  } finally {
    pool.connect = originalConnect;
    pool.query = originalQuery;
  }
});

test("sends CSV invitations individually with a shared PDF and records partial results", async () => {
  const originalConnect = pool.connect;
  const originalQuery = pool.query;
  const statusUpdates = [];
  const insertQueries = [];
  let campaignId = 50;
  let inviteId = 500;
  responses.push(
    { status: 200, body: { id: "email-campaign-1" } },
    { status: 503, body: { name: "application_error", message: "provider unavailable" } }
  );
  pool.connect = async () => ({
    async query(sql, params = []) {
      if (sql === "BEGIN" || sql === "COMMIT" || sql === "ROLLBACK") return { rows: [] };
      if (sql.includes("SELECT LOWER(email) AS email")) return { rows: [] };
      if (sql.includes("SELECT email_hash")) return { rows: [] };
      if (sql.includes("INSERT INTO lb_creator_access_campaigns")) {
        return { rows: [{ id: campaignId++, expires_at: new Date(Date.now() + 60 * 86400000) }] };
      }
      if (sql.includes("INSERT INTO lb_creator_access_invites")) {
        insertQueries.push({ sql, params });
        const inviteCount = (params.length - 1) / 4;
        return {
          rows: Array.from({ length: inviteCount }, (_, index) => ({
            id: String(inviteId++),
            email_hash: params[index * 4 + 1]
          }))
        };
      }
      throw new Error("Unexpected database query: " + sql);
    },
    release() {}
  });
  pool.query = async (sql, params = []) => {
    statusUpdates.push({ sql, params });
    return { rows: [] };
  };

  try {
    const requestStart = requests.length;
    const routes = new Map();
    registerCreatorAccessRoutes({
      get: (route, ...handlers) => routes.set("GET " + route, handlers),
      post: (route, ...handlers) => routes.set("POST " + route, handlers)
    });
    const handler = routes.get("POST /api/admin/creator-access/campaigns").at(-1);
    const response = {
      statusCode: 200,
      status(code) { this.statusCode = code; return this; },
      json(value) { this.payload = value; return this; }
    };
    const pdf = Buffer.from("%PDF-1.7\nCreator campaign pack");

    await handler({
      body: {
        name: "December Creators",
        csv: "email\nfirst@example.com\nsecond@example.com",
        sendEmails: "true"
      },
      file: { originalname: "creator-pack.pdf", buffer: pdf },
      user: { id: 8 },
      protocol: "https",
      get: () => "dabzaudio.test"
    }, response);

    assert.equal(response.statusCode, 201);
    assert.equal(response.payload.sendEmails, true);
    assert.equal(response.payload.sentCount, 1);
    assert.equal(response.payload.failedCount, 1);
    assert.deepEqual(response.payload.invites.map(({ emailStatus }) => emailStatus), ["sent", "failed"]);
    assert.equal(insertQueries.length, 1);
    assert.match(insertQueries[0].sql, /email_status/);

    const sentMessages = requests.slice(requestStart).map(({ options }) => JSON.parse(options.body));
    assert.deepEqual(sentMessages.map(({ to }) => to), ["first@example.com", "second@example.com"]);
    assert.ok(sentMessages.every((message) => message.attachments[0].filename === "creator-pack.pdf"));
    assert.ok(sentMessages.every((message) => message.attachments[0].content === pdf.toString("base64")));
    assert.notEqual(sentMessages[0].html, sentMessages[1].html);
    assert.ok(sentMessages.every((message) => message.tags[0].name === "creator_access_invite_id"));
    assert.equal(statusUpdates.length, 1);
    assert.deepEqual(statusUpdates[0].params[1], ["sent", "failed"]);
    assert.deepEqual(statusUpdates[0].params[2], ["email-campaign-1", null]);
  } finally {
    pool.connect = originalConnect;
    pool.query = originalQuery;
  }
});

test("rejects CSV email campaigns above the 10,000 eligible-recipient cap before creating invites", async () => {
  const originalConnect = pool.connect;
  const queries = [];
  pool.connect = async () => ({
    async query(sql) {
      queries.push(sql);
      if (sql === "BEGIN" || sql === "ROLLBACK") return { rows: [] };
      if (sql.includes("SELECT LOWER(email) AS email")) return { rows: [] };
      if (sql.includes("SELECT email_hash")) return { rows: [] };
      throw new Error("Campaign records should not be created above the send cap.");
    },
    release() {}
  });

  try {
    const routes = new Map();
    registerCreatorAccessRoutes({
      get: (route, ...handlers) => routes.set("GET " + route, handlers),
      post: (route, ...handlers) => routes.set("POST " + route, handlers)
    });
    const handler = routes.get("POST /api/admin/creator-access/campaigns").at(-1);
    const response = {
      statusCode: 200,
      status(code) { this.statusCode = code; return this; },
      json(value) { this.payload = value; return this; }
    };
    const recipients = Array.from({ length: 10001 }, (_, index) => `creator${index}@example.com`);
    await handler({
      body: { name: "Large campaign", csv: `email\n${recipients.join("\n")}`, sendEmails: "true" },
      user: { id: 8 },
      protocol: "https",
      get: () => "dabzaudio.test"
    }, response);

    assert.equal(response.statusCode, 413);
    assert.equal(response.payload.eligibleCount, 10001);
    assert.ok(queries.includes("ROLLBACK"));
    assert.equal(queries.some((sql) => sql.includes("INSERT INTO")), false);
  } finally {
    pool.connect = originalConnect;
  }
});

test("processes async bulk campaigns in the background, retries 429 rate limits, and reports progress", async () => {
  const originalConnect = pool.connect;
  const originalQuery = pool.query;
  const statusUpdates = [];
  let campaignId = 88;
  let inviteId = 880;
  responses.push(
    { status: 429, body: { name: "rate_limit_exceeded", message: "Too many requests" } },
    { status: 200, body: { id: "email-async-1" } },
    { status: 200, body: { id: "email-async-2" } }
  );
  pool.connect = async () => ({
    async query(sql, params = []) {
      if (sql === "BEGIN" || sql === "COMMIT" || sql === "ROLLBACK") return { rows: [] };
      if (sql.includes("SELECT LOWER(email) AS email")) return { rows: [] };
      if (sql.includes("SELECT email_hash")) return { rows: [] };
      if (sql.includes("INSERT INTO lb_creator_access_campaigns")) {
        return { rows: [{ id: campaignId++, expires_at: new Date(Date.now() + 60 * 86400000) }] };
      }
      if (sql.includes("INSERT INTO lb_creator_access_invites")) {
        const inviteCount = (params.length - 1) / 4;
        return {
          rows: Array.from({ length: inviteCount }, (_, index) => ({
            id: String(inviteId++),
            email_hash: params[index * 4 + 1]
          }))
        };
      }
      throw new Error("Unexpected database query: " + sql);
    },
    release() {}
  });
  pool.query = async (sql, params = []) => {
    statusUpdates.push({ sql, params });
    if (sql.includes("FROM lb_creator_access_campaigns c")) {
      return {
        rows: [{
          id: "999",
          name: "Restarted campaign",
          expires_at: new Date(Date.now() + 60 * 86400000),
          total_count: 5,
          sent_count: 3,
          failed_count: 2,
          pending_count: 0
        }]
      };
    }
    return { rows: [] };
  };

  try {
    const routes = new Map();
    registerCreatorAccessRoutes({
      get: (route, ...handlers) => routes.set("GET " + route, handlers),
      post: (route, ...handlers) => routes.set("POST " + route, handlers)
    });
    const postHandler = routes.get("POST /api/admin/creator-access/campaigns").at(-1);
    const progressHandler = routes.get("GET /api/admin/creator-access/campaigns/:id/progress").at(-1);
    const startResponse = {
      statusCode: 200,
      status(code) { this.statusCode = code; return this; },
      json(value) { this.payload = value; return this; }
    };

    await postHandler({
      body: {
        name: "Large Async Batch",
        csv: "email\none@example.com\ntwo@example.com",
        sendEmails: "true",
        async: "true"
      },
      user: { id: 8 },
      protocol: "https",
      get: () => "dabzaudio.test"
    }, startResponse);

    assert.equal(startResponse.statusCode, 202);
    assert.equal(startResponse.payload.accepted, true);
    assert.equal(startResponse.payload.status, "sending");
    assert.equal(startResponse.payload.totalCount, 2);

    let progressPayload = null;
    for (let attempt = 0; attempt < 40; attempt++) {
      const progressResponse = {
        statusCode: 200,
        status(code) { this.statusCode = code; return this; },
        json(value) { this.payload = value; return this; }
      };
      await progressHandler({ params: { id: String(startResponse.payload.campaignId) } }, progressResponse);
      assert.equal(progressResponse.statusCode, 200);
      progressPayload = progressResponse.payload;
      if (progressPayload.status === "completed") break;
      await new Promise((resolve) => setTimeout(resolve, 100));
    }

    assert.equal(progressPayload.status, "completed");
    assert.equal(progressPayload.sentCount, 2);
    assert.equal(progressPayload.failedCount, 0);
    assert.equal(progressPayload.invites.length, 2);
    assert.ok(progressPayload.invites.every((invite) => invite.emailStatus === "sent" && /#creatorAccess=/.test(invite.url)));
    assert.equal(statusUpdates.filter(({ sql }) => sql.includes("UPDATE lb_creator_access_invites")).length, 1);

    const dbFallbackResponse = {
      statusCode: 200,
      status(code) { this.statusCode = code; return this; },
      json(value) { this.payload = value; return this; }
    };
    await progressHandler({ params: { id: "999" } }, dbFallbackResponse);
    assert.equal(dbFallbackResponse.statusCode, 200);
    assert.equal(dbFallbackResponse.payload.status, "completed");
    assert.equal(dbFallbackResponse.payload.invitesAvailable, false);
    assert.equal(dbFallbackResponse.payload.sentCount, 3);
    assert.equal(dbFallbackResponse.payload.failedCount, 2);
  } finally {
    pool.connect = originalConnect;
    pool.query = originalQuery;
  }
});

test("accepts a single verified PDF attachment and rejects other files", async () => {
  const routes = new Map();
  registerCreatorAccessRoutes({
    get: (route, ...handlers) => routes.set("GET " + route, handlers),
    post: (route, ...handlers) => routes.set("POST " + route, handlers)
  });
  const upload = routes.get("POST /api/admin/creator-access/invites").at(-2);
  const boundary = "creator-access-test-boundary";

  async function parseUpload({ filename, contentType, content }) {
    const body = [
      `--${boundary}\r\nContent-Disposition: form-data; name="email"\r\n\r\nartist@example.com\r\n`,
      `--${boundary}\r\nContent-Disposition: form-data; name="pdf"; filename="${filename}"\r\nContent-Type: ${contentType}\r\n\r\n`,
      content,
      `\r\n--${boundary}--\r\n`
    ].join("");
    const request = Readable.from([Buffer.from(body)]);
    request.method = "POST";
    request.headers = {
      "content-type": `multipart/form-data; boundary=${boundary}`,
      "content-length": String(Buffer.byteLength(body))
    };
    const response = {
      statusCode: 200,
      status(code) { this.statusCode = code; return this; },
      json(value) { this.payload = value; return this; }
    };

    await new Promise((resolve) => {
      upload(request, response, resolve);
      const json = response.json.bind(response);
      response.json = (value) => {
        json(value);
        resolve();
        return response;
      };
    });
    return { request, response };
  }

  const accepted = await parseUpload({
    filename: "guide.pdf",
    contentType: "application/pdf",
    content: "%PDF-1.7\nGuide"
  });
  assert.equal(accepted.response.statusCode, 200);
  assert.equal(accepted.request.file.originalname, "guide.pdf");
  assert.equal(accepted.request.file.buffer.subarray(0, 5).toString("ascii"), "%PDF-");

  const wrongContent = await parseUpload({
    filename: "guide.pdf",
    contentType: "application/pdf",
    content: "not a PDF"
  });
  assert.equal(wrongContent.response.statusCode, 400);
  assert.match(wrongContent.response.payload.error, /not a valid PDF/);

  const wrongType = await parseUpload({
    filename: "guide.txt",
    contentType: "text/plain",
    content: "not a PDF"
  });
  assert.equal(wrongType.response.statusCode, 400);
  assert.match(wrongType.response.payload.error, /Choose a PDF/);

  const campaignUpload = routes.get("POST /api/admin/creator-access/campaigns").at(-2);
  const campaignBoundary = "creator-access-campaign-test";
  const campaignBody = [
    `--${campaignBoundary}\r\nContent-Disposition: form-data; name="name"\r\n\r\nDecember Creators\r\n`,
    `--${campaignBoundary}\r\nContent-Disposition: form-data; name="csv"\r\n\r\nemail\nartist@example.com\r\n`,
    `--${campaignBoundary}\r\nContent-Disposition: form-data; name="sendEmails"\r\n\r\ntrue\r\n`,
    `--${campaignBoundary}\r\nContent-Disposition: form-data; name="pdf"; filename="guide.pdf"\r\nContent-Type: application/pdf\r\n\r\n%PDF-1.7\nGuide`,
    `\r\n--${campaignBoundary}--\r\n`
  ].join("");
  const campaignRequest = Readable.from([Buffer.from(campaignBody)]);
  campaignRequest.method = "POST";
  campaignRequest.headers = {
    "content-type": `multipart/form-data; boundary=${campaignBoundary}`,
    "content-length": String(Buffer.byteLength(campaignBody))
  };
  const campaignResponse = {
    statusCode: 200,
    status(code) { this.statusCode = code; return this; },
    json(value) { this.payload = value; return this; }
  };
  await new Promise((resolve) => {
    campaignUpload(campaignRequest, campaignResponse, resolve);
    const json = campaignResponse.json.bind(campaignResponse);
    campaignResponse.json = (value) => {
      json(value);
      resolve();
      return campaignResponse;
    };
  });
  assert.equal(campaignResponse.statusCode, 200);
  assert.equal(campaignRequest.body.name, "December Creators");
  assert.match(campaignRequest.body.csv, /artist@example\.com/);
  assert.equal(campaignRequest.body.sendEmails, "true");
  assert.equal(campaignRequest.file.originalname, "guide.pdf");

  const tooLarge = await parseUpload({
    filename: "guide.pdf",
    contentType: "application/pdf",
    content: `%PDF-1.7\n${"x".repeat(5 * 1024 * 1024)}`
  });
  assert.equal(tooLarge.response.statusCode, 413);
  assert.match(tooLarge.response.payload.error, /5 MB or smaller/);
});

test("verifies signed Resend events, correlates invite tags, and deduplicates webhook retries", async () => {
  const originalConnect = pool.connect;
  const storedEvents = new Set();
  const queries = [];
  pool.connect = async () => ({
    async query(sql, params = []) {
      queries.push({ sql, params });
      if (sql === "BEGIN" || sql === "COMMIT" || sql === "ROLLBACK") return { rows: [] };
      if (sql.includes("SELECT id, resend_email_id")) {
        return { rows: [{ id: "400", resend_email_id: null }] };
      }
      if (sql.includes("INSERT INTO lb_creator_access_email_events")) {
        if (storedEvents.has(params[1])) return { rows: [] };
        storedEvents.add(params[1]);
        return { rows: [{ id: 1 }] };
      }
      if (sql.includes("UPDATE lb_creator_access_invites")) return { rows: [] };
      throw new Error("Unexpected database query: " + sql);
    },
    release() {}
  });

  const webhook = new Webhook(process.env.RESEND_WEBHOOK_SECRET);
  const eventId = "evt-creator-access-1";
  const timestamp = new Date();
  const payload = {
    type: "email.delivered",
    created_at: timestamp.toISOString(),
    data: {
      email_id: "email-1",
      tags: { creator_access_invite_id: "400" }
    }
  };
  const body = Buffer.from(JSON.stringify(payload));
  const signature = webhook.sign(eventId, timestamp, body);
  const request = {
    body,
    get(name) {
      return {
        "svix-id": eventId,
        "svix-timestamp": String(Math.floor(timestamp.getTime() / 1000)),
        "svix-signature": signature
      }[name];
    }
  };
  function response() {
    return {
      statusCode: 200,
      status(code) { this.statusCode = code; return this; },
      json(value) { this.payload = value; return this; }
    };
  }

  try {
    const accepted = response();
    await handleCreatorAccessResendWebhook(request, accepted);
    assert.equal(accepted.statusCode, 200);
    assert.equal(accepted.payload.received, true);
    assert.equal(queries.filter(({ sql }) => sql.includes("INSERT INTO lb_creator_access_email_events")).length, 1);

    const duplicate = response();
    await handleCreatorAccessResendWebhook(request, duplicate);
    assert.equal(duplicate.statusCode, 200);
    assert.equal(duplicate.payload.duplicate, true);
    assert.equal(queries.filter(({ sql }) => sql.includes("INSERT INTO lb_creator_access_email_events")).length, 2);
    assert.equal(queries.filter(({ sql }) => sql.includes("UPDATE lb_creator_access_invites")).length, 1);

    const invalid = response();
    await handleCreatorAccessResendWebhook({
      ...request,
      get(name) {
        return name === "svix-signature" ? "v1,invalid" : request.get(name);
      }
    }, invalid);
    assert.equal(invalid.statusCode, 400);
  } finally {
    pool.connect = originalConnect;
  }
});
