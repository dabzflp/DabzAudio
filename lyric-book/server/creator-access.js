import crypto from "crypto";
import multer from "multer";
import { Webhook } from "standardwebhooks";
import { pool } from "./db.js";
import { requireAuth } from "./auth.js";
import { emailEnabled, sendCreatorAccessInvite } from "./email.js";
import { rateLimit, sharedRateLimit } from "./rate-limit.js";

const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const MAX_CSV_BYTES = 2 * 1024 * 1024;
const MAX_PDF_BYTES = 5 * 1024 * 1024;
const MAX_RECIPIENTS = 5000;
const MAX_CAMPAIGN_EMAIL_RECIPIENTS = 100;
const CAMPAIGN_EMAIL_CONCURRENCY = 5;
const RESEND_EMAIL_INTERVAL_MS = 125;
const REDEMPTION_DAYS = 60;
const MAX_ACTIVITY_ROWS = 500;
const RESEND_EMAIL_EVENTS = new Set([
  "email.sent",
  "email.delivered",
  "email.delivery_delayed",
  "email.bounced",
  "email.complained",
  "email.failed",
  "email.suppressed",
  "email.opened",
  "email.clicked"
]);
function creatorAccessPdfFileFilter(req, file, callback) {
  if (file.mimetype !== "application/pdf" || !/\.pdf$/i.test(file.originalname)) {
    const error = new Error("Choose a PDF file to attach.");
    error.code = "INVALID_CREATOR_ACCESS_PDF";
    return callback(error);
  }
  callback(null, true);
}

const creatorAccessPdfParser = multer({
  storage: multer.memoryStorage(),
  limits: { files: 1, fileSize: MAX_PDF_BYTES, fields: 1, fieldSize: 512, parts: 2 },
  fileFilter: creatorAccessPdfFileFilter
});
const creatorAccessCampaignPdfParser = multer({
  storage: multer.memoryStorage(),
  limits: {
    files: 1,
    fileSize: MAX_PDF_BYTES,
    fields: 3,
    fieldSize: MAX_CSV_BYTES,
    parts: 4
  },
  fileFilter: creatorAccessPdfFileFilter
});
const cleanupExpiredCampaigns = setInterval(() => {
  pool.query("DELETE FROM lb_creator_access_campaigns WHERE expires_at <= NOW() - INTERVAL '30 days'")
    .catch((error) => console.error("Creator Access cleanup failed:", error.message));
}, 60 * 60 * 1000);
cleanupExpiredCampaigns.unref();

function createCreatorAccessPdfUpload(parser, fieldSizeError) {
  return (req, res, next) => parser.single("pdf")(req, res, (error) => {
    if (error) {
      if (error.code === "LIMIT_FILE_SIZE") {
        return res.status(413).json({ error: "The PDF attachment must be 5 MB or smaller." });
      }
      if (error.code === "LIMIT_FIELD_VALUE") {
        return res.status(413).json({ error: fieldSizeError });
      }
      if (error.code === "INVALID_CREATOR_ACCESS_PDF") {
        return res.status(400).json({ error: error.message });
      }
      if (error instanceof multer.MulterError) {
        return res.status(400).json({ error: "Use the expected form fields and choose at most one PDF attachment." });
      }
      console.error("Creator Access PDF upload failed:", error.message);
      return res.status(500).json({ error: "Could not process the PDF attachment." });
    }
    if (req.file && req.file.buffer.subarray(0, 5).toString("ascii") !== "%PDF-") {
      return res.status(400).json({ error: "The attachment is not a valid PDF file." });
    }
    next();
  });
}
const uploadCreatorAccessPdf = createCreatorAccessPdfUpload(
  creatorAccessPdfParser,
  "Invitation form fields are too large."
);
const uploadCreatorAccessCampaignPdf = createCreatorAccessPdfUpload(
  creatorAccessCampaignPdfParser,
  "The recipient CSV must be 2 MB or smaller."
);

function creatorAccessPdfAttachment(file) {
  if (!file) return undefined;
  const originalName = String(file.originalname || "attachment.pdf").split(/[\\/]/).pop();
  const stem = originalName
    .replace(/\.pdf$/i, "")
    .replace(/[^\w.-]/g, "_")
    .replace(/^\.+/, "")
    .slice(0, 100) || "creator-access-attachment";
  return {
    filename: `${stem}.pdf`,
    content: file.buffer.toString("base64"),
    content_type: "application/pdf"
  };
}

async function sendCreatorAccessCampaignEmails(invites, attachment) {
  const results = new Array(invites.length);
  let nextIndex = 0;
  let nextSendAt = 0;

  async function sendWorker() {
    while (true) {
      const index = nextIndex++;
      if (index >= invites.length) return;

      const now = Date.now();
      const scheduledAt = Math.max(now, nextSendAt);
      nextSendAt = scheduledAt + RESEND_EMAIL_INTERVAL_MS;
      if (scheduledAt > now) {
        await new Promise((resolve) => setTimeout(resolve, scheduledAt - now));
      }

      const invite = invites[index];
      try {
        const delivery = await sendCreatorAccessInvite(invite.email, {
          inviteUrl: invite.url,
          expiresAt: invite.expiresAt,
          inviteId: invite.id,
          attachment
        });
        if (!delivery.sent) throw new Error("Resend did not accept the invitation email.");
        results[index] = { sent: true, messageId: delivery.messageId || null };
      } catch (error) {
        console.error("Creator Access campaign email failed:", error.message);
        results[index] = { sent: false, messageId: null };
      }
    }
  }

  await Promise.all(
    Array.from(
      { length: Math.min(CAMPAIGN_EMAIL_CONCURRENCY, invites.length) },
      () => sendWorker()
    )
  );
  return results;
}

function createHttpError(status, message) {
  const error = new Error(message);
  error.status = status;
  return error;
}

function emailHash(email) {
  const key = process.env.CREATOR_ACCESS_EMAIL_HASH_KEY || "";
  if (Buffer.byteLength(key) < 32) {
    throw createHttpError(503, "Creator Access is not configured. Contact DabzAudio.");
  }
  return crypto.createHmac("sha256", key).update(email.trim().toLowerCase()).digest("hex");
}

function recipientEmailEncryptionKey() {
  const key = process.env.CREATOR_ACCESS_EMAIL_HASH_KEY || "";
  if (Buffer.byteLength(key) < 32) {
    throw createHttpError(503, "Creator Access is not configured. Contact DabzAudio.");
  }
  return Buffer.from(crypto.hkdfSync(
    "sha256",
    Buffer.from(key),
    "DabzAudio Creator Access",
    "recipient-email-encryption-v1",
    32
  ));
}

function encryptRecipientEmail(email) {
  const iv = crypto.randomBytes(12);
  const cipher = crypto.createCipheriv("aes-256-gcm", recipientEmailEncryptionKey(), iv);
  const ciphertext = Buffer.concat([cipher.update(email, "utf8"), cipher.final()]);
  return Buffer.concat([iv, cipher.getAuthTag(), ciphertext]).toString("base64");
}

function decryptRecipientEmail(value) {
  if (!value) return null;
  const encoded = Buffer.from(value, "base64");
  if (encoded.length < 29) throw new Error("Stored Creator Access recipient address is invalid.");
  const decipher = crypto.createDecipheriv("aes-256-gcm", recipientEmailEncryptionKey(), encoded.subarray(0, 12));
  decipher.setAuthTag(encoded.subarray(12, 28));
  return Buffer.concat([decipher.update(encoded.subarray(28)), decipher.final()]).toString("utf8");
}

function inviteTokenHash(token) {
  return crypto.createHash("sha256").update(token).digest("hex");
}

function parseCsvRows(text) {
  const rows = [];
  let row = [];
  let field = "";
  let quoted = false;

  for (let i = 0; i < text.length; i++) {
    const character = text[i];
    if (quoted) {
      if (character === '"' && text[i + 1] === '"') {
        field += '"';
        i++;
      } else if (character === '"') {
        quoted = false;
      } else {
        field += character;
      }
    } else if (character === '"' && field === "") {
      quoted = true;
    } else if (character === ",") {
      row.push(field);
      field = "";
    } else if (character === "\n" || character === "\r") {
      row.push(field);
      if (row.some((value) => value.trim())) rows.push(row);
      row = [];
      field = "";
      if (character === "\r" && text[i + 1] === "\n") i++;
    } else {
      field += character;
    }
  }

  if (quoted) throw createHttpError(400, "The CSV has an unfinished quoted field.");
  row.push(field);
  if (row.some((value) => value.trim())) rows.push(row);
  return rows;
}

export function parseCreatorAccessCsv(text) {
  if (typeof text !== "string" || !text.trim()) {
    throw createHttpError(400, "Choose a CSV containing email addresses.");
  }
  if (Buffer.byteLength(text, "utf8") > MAX_CSV_BYTES) {
    throw createHttpError(413, "The recipient CSV must be 2 MB or smaller.");
  }

  const rows = parseCsvRows(text.replace(/^\uFEFF/, ""));
  if (!rows.length) throw createHttpError(400, "The recipient CSV is empty.");
  if (rows.length > MAX_RECIPIENTS + 1) {
    throw createHttpError(413, `Upload no more than ${MAX_RECIPIENTS} recipients at a time.`);
  }

  const headers = rows[0].map((value) => value.trim().toLowerCase());
  const headerIndex = headers.findIndex((value) => value.includes("email"));
  const firstValue = rows[0][0]?.trim() || "";
  const hasHeader = headerIndex >= 0;
  if (!hasHeader && !EMAIL_RE.test(firstValue)) {
    throw createHttpError(400, "The CSV needs an Email or Email Address column.");
  }

  const emailColumn = hasHeader ? headerIndex : 0;
  const dataRows = hasHeader ? rows.slice(1) : rows;
  const emails = [];
  const seen = new Set();
  let invalidCount = 0;
  let duplicateCount = 0;

  for (const dataRow of dataRows) {
    const email = String(dataRow[emailColumn] || "").trim().toLowerCase();
    if (!email) continue;
    if (email.length > 254 || !EMAIL_RE.test(email)) {
      invalidCount++;
      continue;
    }
    if (seen.has(email)) {
      duplicateCount++;
      continue;
    }
    seen.add(email);
    emails.push(email);
  }

  if (!emails.length) throw createHttpError(400, "No valid email addresses were found.");
  return { emails, invalidCount, duplicateCount };
}

function adminEmails() {
  return new Set(
    String(process.env.CREATOR_ACCESS_ADMIN_EMAILS || "")
      .split(",")
      .map((email) => email.trim().toLowerCase())
      .filter(Boolean)
  );
}

function requireCreatorAccessAdmin(req, res, next) {
  const allowedEmails = adminEmails();
  if (!allowedEmails.size) {
    return res.status(503).json({ error: "Creator Access administration is not configured." });
  }
  if (!allowedEmails.has(String(req.user?.email || "").toLowerCase())) {
    return res.status(403).json({ error: "You are not allowed to manage Creator Access." });
  }
  try {
    emailHash("configuration-check@example.com");
  } catch (error) {
    return res.status(error.status || 503).json({ error: error.message });
  }
  next();
}

function creatorAccessInviteRateLimit() {
  return sharedRateLimit({
    windowMs: 15 * 60 * 1000,
    max: 30,
    key: (req) => `creator-access-invite:${req.ip || "unknown"}`
  });
}

function frontendBaseUrl(req) {
  const configured = String(process.env.APP_BASE_URL || "").replace(/\/+$/, "");
  if (configured) return /\/lyric-book$/i.test(configured) ? configured : `${configured}/lyric-book`;
  if (process.env.NODE_ENV === "production") {
    throw createHttpError(503, "Creator Access links are not configured.");
  }
  const host = req.get?.("host") || req.headers?.host;
  if (!host) throw createHttpError(503, "Creator Access links are not configured.");
  return `${req.protocol || "http"}://${host}/lyric-book`;
}

export async function redeemCreatorAccessInvite(client, { token, email, userId }) {
  if (typeof token !== "string" || !token || token.length > 128) {
    throw createHttpError(400, "This Creator Access invitation is invalid or has expired.");
  }
  const { rows } = await client.query(
    `UPDATE lb_creator_access_invites
        SET redeemed_at = NOW(), redeemed_by_user_id = $3
      WHERE token_hash = $1
        AND email_hash = $2
        AND expires_at > NOW()
        AND redeemed_at IS NULL
      RETURNING id`,
    [inviteTokenHash(token), emailHash(email), userId]
  );
  if (!rows.length) {
    throw createHttpError(400, "This invitation is expired, already used, or belongs to a different email.");
  }
  return rows[0];
}

export async function handleCreatorAccessResendWebhook(req, res) {
  const secret = process.env.RESEND_WEBHOOK_SECRET || "";
  if (!secret) return res.status(503).json({ error: "Resend webhook verification is not configured." });
  if (!Buffer.isBuffer(req.body)) {
    return res.status(400).json({ error: "Expected a raw Resend webhook payload." });
  }

  const webhookHeaders = {
    "webhook-id": req.get?.("svix-id") || req.get?.("webhook-id"),
    "webhook-timestamp": req.get?.("svix-timestamp") || req.get?.("webhook-timestamp"),
    "webhook-signature": req.get?.("svix-signature") || req.get?.("webhook-signature")
  };
  let event;
  try {
    event = new Webhook(secret).verify(req.body, webhookHeaders);
  } catch {
    return res.status(400).json({ error: "Invalid Resend webhook signature." });
  }

  if (!event || typeof event !== "object" || typeof event.type !== "string") {
    return res.status(400).json({ error: "Invalid Resend webhook event." });
  }
  if (!RESEND_EMAIL_EVENTS.has(event.type)) return res.json({ received: true, ignored: true });

  const data = event.data && typeof event.data === "object" ? event.data : {};
  const tags = data.tags && typeof data.tags === "object" ? data.tags : {};
  const inviteIdValue = Array.isArray(tags)
    ? tags.find((tag) => tag?.name === "creator_access_invite_id")?.value
    : tags.creator_access_invite_id;
  const inviteId = String(inviteIdValue || "");
  const resendEmailId = typeof data.email_id === "string" ? data.email_id : "";
  const eventId = webhookHeaders["webhook-id"];
  const occurredAt = new Date(event.created_at);
  if (!/^[1-9]\d*$/.test(inviteId) || !resendEmailId || !eventId || Number.isNaN(occurredAt.getTime())) {
    return res.json({ received: true, ignored: true });
  }

  let client;
  try {
    client = await pool.connect();
  } catch (error) {
    console.error("Creator Access webhook database connection failed:", error.message);
    return res.status(503).json({ error: "Creator Access activity is temporarily unavailable." });
  }

  let transactionStarted = false;
  try {
    await client.query("BEGIN");
    transactionStarted = true;
    const inviteResult = await client.query(
      "SELECT id, resend_email_id FROM lb_creator_access_invites WHERE id = $1 FOR UPDATE",
      [inviteId]
    );
    if (!inviteResult.rows.length ||
        (inviteResult.rows[0].resend_email_id && inviteResult.rows[0].resend_email_id !== resendEmailId)) {
      await client.query("ROLLBACK");
      transactionStarted = false;
      return res.json({ received: true, ignored: true });
    }

    const insertedEvent = await client.query(
      `INSERT INTO lb_creator_access_email_events
         (invite_id, resend_event_id, resend_email_id, event_type, occurred_at)
       VALUES ($1, $2, $3, $4, $5)
       ON CONFLICT (resend_event_id) DO NOTHING
       RETURNING id`,
      [inviteId, eventId, resendEmailId, event.type, occurredAt]
    );
    if (insertedEvent.rows.length) {
      await client.query(
        `UPDATE lb_creator_access_invites
            SET resend_email_id = COALESCE(resend_email_id, $2),
                email_sent_at = CASE
                  WHEN $3 = 'email.sent' THEN COALESCE(email_sent_at, $4)
                  ELSE email_sent_at
                END,
                email_status = CASE
                  WHEN $3 = 'email.sent' AND email_status = 'pending' THEN 'sent'
                  ELSE email_status
                END
          WHERE id = $1`,
        [inviteId, resendEmailId, event.type, occurredAt]
      );
    }
    await client.query("COMMIT");
    transactionStarted = false;
    return res.json({ received: true, duplicate: !insertedEvent.rows.length });
  } catch (error) {
    if (transactionStarted) {
      await client.query("ROLLBACK").catch((rollbackError) => {
        console.error("Creator Access webhook rollback failed:", rollbackError.message);
      });
    }
    console.error("Creator Access webhook event could not be stored:", error.message);
    return res.status(500).json({ error: "Could not store Resend activity." });
  } finally {
    client.release();
  }
}

export function registerCreatorAccessRoutes(app) {
  app.get(
    "/api/admin/creator-access/status",
    requireAuth,
    requireCreatorAccessAdmin,
    (req, res) => res.json({ authorized: true })
  );

  app.get(
    "/api/admin/creator-access/activity",
    requireAuth,
    requireCreatorAccessAdmin,
    async (req, res) => {
      try {
        const { rows: summaryRows } = await pool.query(
          `SELECT COUNT(*) AS issued,
                  COUNT(*) FILTER (WHERE i.email_sent_at IS NOT NULL OR EXISTS (
                    SELECT 1 FROM lb_creator_access_email_events e
                     WHERE e.invite_id = i.id
                       AND e.event_type IN (
                         'email.sent', 'email.delivered', 'email.delivery_delayed',
                         'email.bounced', 'email.complained', 'email.opened', 'email.clicked'
                       )
                  )) AS sent,
                  COUNT(*) FILTER (WHERE EXISTS (
                    SELECT 1 FROM lb_creator_access_email_events e
                     WHERE e.invite_id = i.id AND e.event_type = 'email.delivered'
                  )) AS delivered,
                  COUNT(*) FILTER (WHERE EXISTS (
                    SELECT 1 FROM lb_creator_access_email_events e
                     WHERE e.invite_id = i.id AND e.event_type = 'email.delivery_delayed'
                  )) AS delayed,
                  COUNT(*) FILTER (WHERE i.email_status = 'failed' OR EXISTS (
                    SELECT 1 FROM lb_creator_access_email_events e
                     WHERE e.invite_id = i.id AND e.event_type = 'email.failed'
                  )) AS failed,
                  COUNT(*) FILTER (WHERE EXISTS (
                    SELECT 1 FROM lb_creator_access_email_events e
                     WHERE e.invite_id = i.id AND e.event_type = 'email.bounced'
                  )) AS bounced,
                  COUNT(*) FILTER (WHERE EXISTS (
                    SELECT 1 FROM lb_creator_access_email_events e
                     WHERE e.invite_id = i.id AND e.event_type = 'email.complained'
                  )) AS complained,
                  COUNT(*) FILTER (WHERE EXISTS (
                    SELECT 1 FROM lb_creator_access_email_events e
                     WHERE e.invite_id = i.id AND e.event_type = 'email.suppressed'
                  )) AS suppressed,
                  COUNT(*) FILTER (WHERE EXISTS (
                    SELECT 1 FROM lb_creator_access_email_events e
                     WHERE e.invite_id = i.id AND e.event_type = 'email.opened'
                  )) AS opened,
                  COUNT(*) FILTER (WHERE EXISTS (
                    SELECT 1 FROM lb_creator_access_email_events e
                     WHERE e.invite_id = i.id AND e.event_type = 'email.clicked'
                  )) AS clicked,
                  COUNT(*) FILTER (WHERE i.redeemed_at IS NOT NULL) AS redeemed,
                  COUNT(*) FILTER (WHERE i.redeemed_at IS NULL AND i.expires_at <= NOW()) AS expired
             FROM lb_creator_access_invites i`
        );
        const { rows } = await pool.query(
          `SELECT i.id, c.name AS campaign_name, i.recipient_email_encrypted,
                  i.email_status, i.email_sent_at, i.expires_at, i.redeemed_at,
                  COALESCE(
                    json_agg(
                      json_build_object('type', e.event_type, 'occurredAt', e.occurred_at)
                      ORDER BY e.occurred_at DESC
                    ) FILTER (WHERE e.id IS NOT NULL),
                    '[]'::json
                  ) AS events
             FROM lb_creator_access_invites i
             JOIN lb_creator_access_campaigns c ON c.id = i.campaign_id
             LEFT JOIN lb_creator_access_email_events e ON e.invite_id = i.id
            GROUP BY i.id, c.id
            ORDER BY i.created_at DESC, i.id DESC
            LIMIT $1`,
          [MAX_ACTIVITY_ROWS]
        );
        res.json({
          summary: summaryRows[0],
          shownLimit: MAX_ACTIVITY_ROWS,
          invites: rows.map((row) => ({
            id: row.id,
            campaignName: row.campaign_name,
            recipientEmail: decryptRecipientEmail(row.recipient_email_encrypted),
            emailStatus: row.email_status,
            emailSentAt: row.email_sent_at,
            expiresAt: row.expires_at,
            redeemedAt: row.redeemed_at,
            events: row.events
          }))
        });
      } catch (error) {
        console.error("Creator Access activity lookup failed:", error.message);
        res.status(500).json({ error: "Could not load Creator Access activity." });
      }
    }
  );

  app.post(
    "/api/admin/creator-access/invites",
    rateLimit({ windowMs: 60 * 60 * 1000, max: 10 }),
    requireAuth,
    requireCreatorAccessAdmin,
    uploadCreatorAccessPdf,
    async (req, res) => {
      const email = typeof req.body?.email === "string" ? req.body.email.trim().toLowerCase() : "";
      if (email.length > 254 || !EMAIL_RE.test(email)) {
        return res.status(400).json({ error: "Enter a valid recipient email address." });
      }
      if (!emailEnabled()) {
        return res.status(503).json({ error: "Invitation email is not configured. Set RESEND_API_KEY first." });
      }

      let signupBase;
      let recipientEmailHash;
      try {
        signupBase = frontendBaseUrl(req);
        recipientEmailHash = emailHash(email);
      } catch (error) {
        return res.status(error.status || 503).json({ error: error.message });
      }

      let client;
      try {
        client = await pool.connect();
      } catch (error) {
        console.error("Creator Access database connection failed:", error.message);
        return res.status(503).json({ error: "Creator Access is temporarily unavailable." });
      }

      let transactionStarted = false;
      let invite;
      try {
        await client.query("BEGIN");
        transactionStarted = true;

        const accountResult = await client.query(
          "SELECT id FROM lb_users WHERE LOWER(email) = $1 LIMIT 1",
          [email]
        );
        if (accountResult.rows.length) {
          await client.query("ROLLBACK");
          transactionStarted = false;
          return res.status(409).json({ error: "Recipient already has a DabzAudio account." });
        }

        const activeInviteResult = await client.query(
          `SELECT id
             FROM lb_creator_access_invites
            WHERE email_hash = $1
              AND redeemed_at IS NULL
              AND expires_at > NOW()
            LIMIT 1`,
          [recipientEmailHash]
        );
        if (activeInviteResult.rows.length) {
          await client.query("ROLLBACK");
          transactionStarted = false;
          return res.status(409).json({ error: "Recipient already has an active invitation." });
        }

        const campaignResult = await client.query(
          `INSERT INTO lb_creator_access_campaigns (name, created_by, expires_at)
           VALUES ($1, $2, NOW() + ($3 * INTERVAL '1 day'))
           RETURNING id, expires_at`,
          ["DabzAudio Creator Access - Individual", req.user.id, REDEMPTION_DAYS]
        );
        const campaign = campaignResult.rows[0];
        const token = crypto.randomBytes(32).toString("base64url");
        invite = {
          token,
          expiresAt: campaign.expires_at,
          url: `${signupBase}/signup.html#creatorAccess=${encodeURIComponent(token)}`
        };
        const inviteResult = await client.query(
          `INSERT INTO lb_creator_access_invites
             (campaign_id, email_hash, token_hash, expires_at, recipient_email_encrypted, email_status)
           VALUES ($1, $2, $3, $4, $5, 'pending')
           RETURNING id`,
          [
            campaign.id,
            recipientEmailHash,
            inviteTokenHash(token),
            campaign.expires_at,
            encryptRecipientEmail(email)
          ]
        );
        invite.id = inviteResult.rows[0].id;

        await client.query("COMMIT");
        transactionStarted = false;
      } catch (error) {
        if (transactionStarted) {
          await client.query("ROLLBACK").catch((rollbackError) => {
            console.error("Creator Access rollback failed:", rollbackError.message);
          });
        }
        console.error("Creator Access invite creation failed:", error.message);
        return res.status(500).json({ error: "Could not create the Creator Access invitation." });
      } finally {
        client.release();
      }

      let delivery;
      try {
        delivery = await sendCreatorAccessInvite(email, {
          inviteUrl: invite.url,
          expiresAt: invite.expiresAt,
          inviteId: invite.id,
          attachment: creatorAccessPdfAttachment(req.file)
        });
        if (!delivery.sent) throw new Error("Invitation email was not accepted by Resend.");
      } catch (error) {
        console.error("Creator Access invitation email failed:", error.message);
        await pool.query(
          "UPDATE lb_creator_access_invites SET email_status = 'failed' WHERE id = $1",
          [invite.id]
        ).catch((updateError) => {
          console.error("Creator Access email status update failed:", updateError.message);
        });
        return res.status(502).json({
          error: "The invitation was created, but its email could not be sent. Copy the link below and send it manually.",
          inviteCreated: true,
          emailAccepted: false,
          inviteUrl: invite.url,
          expiresAt: invite.expiresAt
        });
      }

      try {
        await pool.query(
          `UPDATE lb_creator_access_invites
              SET email_status = 'sent',
                  email_sent_at = COALESCE(email_sent_at, NOW()),
                  resend_email_id = COALESCE($2, resend_email_id)
            WHERE id = $1`,
          [invite.id, delivery.messageId || null]
        );
        return res.status(201).json({
          sent: true,
          trackingPending: !delivery.messageId,
          expiresAt: invite.expiresAt
        });
      } catch (error) {
        console.error("Creator Access email activity update failed after Resend accepted the invitation:", error.message);
        return res.status(502).json({
          error: "Resend accepted the invitation, but its activity could not be saved. Check campaign activity before retrying.",
          inviteCreated: true,
          emailAccepted: true,
          inviteUrl: invite.url,
          expiresAt: invite.expiresAt
        });
      }
    }
  );

  app.post(
    "/api/admin/creator-access/campaigns",
    rateLimit({ windowMs: 60 * 60 * 1000, max: 10 }),
    requireAuth,
    requireCreatorAccessAdmin,
    uploadCreatorAccessCampaignPdf,
    async (req, res) => {
      const sendEmails = req.body?.sendEmails === "true" || req.body?.sendEmails === true;
      if (sendEmails && !emailEnabled()) {
        return res.status(503).json({ error: "Invitation email is not configured. Set RESEND_API_KEY first." });
      }

      let parsed;
      try {
        parsed = parseCreatorAccessCsv(req.body?.csv);
      } catch (error) {
        return res.status(error.status || 400).json({ error: error.message });
      }

      const { name = "DabzAudio Creator Access" } = req.body || {};
      const campaignName = String(name).trim().slice(0, 120);
      if (!campaignName) return res.status(400).json({ error: "Enter a campaign name." });

      let signupBase;
      try {
        signupBase = frontendBaseUrl(req);
      } catch (error) {
        return res.status(error.status || 503).json({ error: error.message });
      }

      let hashes;
      try {
        hashes = parsed.emails.map((email) => ({ email, emailHash: emailHash(email) }));
      } catch (error) {
        return res.status(error.status || 503).json({ error: error.message });
      }

      let client;
      try {
        client = await pool.connect();
      } catch (error) {
        console.error("Creator Access database connection failed:", error.message);
        return res.status(503).json({ error: "Creator Access is temporarily unavailable." });
      }
      let transactionStarted = false;
      let campaign;
      let invites;
      let skippedExistingCount;
      let skippedAlreadyInvitedCount;
      try {
        await client.query("BEGIN");
        transactionStarted = true;

        const accountResult = await client.query(
          "SELECT LOWER(email) AS email FROM lb_users WHERE LOWER(email) = ANY($1::text[])",
          [parsed.emails]
        );
        const existingEmails = new Set(accountResult.rows.map((row) => row.email));
        const unregistered = hashes.filter(({ email }) => !existingEmails.has(email));
        const existingInviteResult = unregistered.length
          ? await client.query(
            `SELECT email_hash
               FROM lb_creator_access_invites
              WHERE email_hash = ANY($1::text[])
                AND redeemed_at IS NULL
                AND expires_at > NOW()`,
            [unregistered.map(({ emailHash: hash }) => hash)]
          )
          : { rows: [] };
        const alreadyInvited = new Set(existingInviteResult.rows.map((row) => row.email_hash));
        const eligible = unregistered.filter(({ emailHash: hash }) => !alreadyInvited.has(hash));
        skippedExistingCount = hashes.length - unregistered.length;
        skippedAlreadyInvitedCount = unregistered.length - eligible.length;

        if (!eligible.length) {
          await client.query("ROLLBACK");
          transactionStarted = false;
          return res.status(422).json({
            error: "No new eligible recipients were found.",
            skippedExistingCount,
            skippedAlreadyInvitedCount,
            invalidCount: parsed.invalidCount,
            duplicateCount: parsed.duplicateCount
          });
        }
        if (sendEmails && eligible.length > MAX_CAMPAIGN_EMAIL_RECIPIENTS) {
          await client.query("ROLLBACK");
          transactionStarted = false;
          return res.status(413).json({
            error: `CSV email campaigns are limited to ${MAX_CAMPAIGN_EMAIL_RECIPIENTS} eligible recipients per send.`,
            eligibleCount: eligible.length,
            skippedExistingCount,
            skippedAlreadyInvitedCount,
            invalidCount: parsed.invalidCount,
            duplicateCount: parsed.duplicateCount
          });
        }

        const campaignResult = await client.query(
          `INSERT INTO lb_creator_access_campaigns (name, created_by, expires_at)
           VALUES ($1, $2, NOW() + ($3 * INTERVAL '1 day'))
           RETURNING id, expires_at`,
          [campaignName, req.user.id, REDEMPTION_DAYS]
        );
        campaign = campaignResult.rows[0];
        invites = eligible.map(({ email, emailHash: hash }) => {
          const token = crypto.randomBytes(32).toString("base64url");
          return {
            email,
            token,
            tokenHash: inviteTokenHash(token),
            emailHash: hash,
            encryptedEmail: encryptRecipientEmail(email),
            url: `${signupBase}/signup.html#creatorAccess=${encodeURIComponent(token)}`,
            expiresAt: campaign.expires_at
          };
        });
        const parameters = [];
        const statusColumn = sendEmails ? ", email_status" : "";
        const statusValue = sendEmails ? ", 'pending'" : "";
        const values = invites.map((invite, index) => {
          const offset = index * 4;
          parameters.push(campaign.id, invite.emailHash, invite.tokenHash, invite.encryptedEmail);
          return `($${offset + 1}, $${offset + 2}, $${offset + 3}, $${invites.length * 4 + 1}, $${offset + 4}${statusValue})`;
        });
        parameters.push(campaign.expires_at);
        const insertResult = await client.query(
          `INSERT INTO lb_creator_access_invites
             (campaign_id, email_hash, token_hash, expires_at, recipient_email_encrypted${statusColumn})
           VALUES ${values.join(", ")}
           RETURNING id, email_hash`,
          parameters
        );
        if (sendEmails) {
          if (insertResult.rows.length !== invites.length) {
            throw new Error("Could not map every invitation to its database record.");
          }
          const inviteIds = new Map(insertResult.rows.map((row) => [row.email_hash, row.id]));
          for (const invite of invites) invite.id = inviteIds.get(invite.emailHash);
        }

        await client.query("COMMIT");
        transactionStarted = false;
      } catch (error) {
        if (transactionStarted) {
          await client.query("ROLLBACK").catch((rollbackError) => {
            console.error("Creator Access rollback failed:", rollbackError.message);
          });
        }
        console.error("Creator Access campaign creation failed:", error.message);
        return res.status(error.status || 500).json({
          error: error.status ? error.message : "Could not create the Creator Access campaign."
        });
      } finally {
        client.release();
      }

      const responsePayload = {
        campaignId: campaign.id,
        name: campaignName,
        expiresAt: campaign.expires_at,
        issuedCount: invites.length,
        skippedExistingCount,
        skippedAlreadyInvitedCount,
        invalidCount: parsed.invalidCount,
        duplicateCount: parsed.duplicateCount,
        sendEmails,
        sentCount: 0,
        failedCount: 0,
        invites: invites.map(({ email, url }) => ({
          email,
          url,
          emailStatus: sendEmails ? "pending" : "not_sent"
        }))
      };
      if (!sendEmails) return res.status(201).json(responsePayload);

      const deliveryResults = await sendCreatorAccessCampaignEmails(
        invites,
        creatorAccessPdfAttachment(req.file)
      );
      responsePayload.sentCount = deliveryResults.filter((delivery) => delivery.sent).length;
      responsePayload.failedCount = deliveryResults.length - responsePayload.sentCount;
      responsePayload.invites = invites.map((invite, index) => ({
        email: invite.email,
        url: invite.url,
        emailStatus: deliveryResults[index].sent ? "sent" : "failed"
      }));

      try {
        await pool.query(
          `UPDATE lb_creator_access_invites AS invite
              SET email_status = CASE
                    WHEN delivery.email_status = 'failed' AND invite.email_status = 'sent' THEN invite.email_status
                    ELSE delivery.email_status
                  END,
                  email_sent_at = CASE
                    WHEN delivery.email_status = 'sent' THEN COALESCE(invite.email_sent_at, NOW())
                    ELSE invite.email_sent_at
                  END,
                  resend_email_id = COALESCE(delivery.resend_email_id, invite.resend_email_id)
             FROM unnest($1::bigint[], $2::text[], $3::text[])
                  AS delivery(invite_id, email_status, resend_email_id)
            WHERE invite.id = delivery.invite_id`,
          [
            invites.map(({ id }) => id),
            deliveryResults.map((delivery) => delivery.sent ? "sent" : "failed"),
            deliveryResults.map((delivery) => delivery.messageId)
          ]
        );
      } catch (error) {
        console.error("Creator Access campaign email status update failed:", error.message);
        return res.status(502).json({
          error: "Campaign emails were attempted, but delivery status could not be saved. Check activity before retrying.",
          campaignCreated: true,
          ...responsePayload
        });
      }
      return res.status(201).json(responsePayload);
    }
  );

  app.get(
    "/api/creator-access/invites/:token",
    creatorAccessInviteRateLimit(),
    async (req, res) => {
      const token = String(req.params.token || "");
      if (!/^[A-Za-z0-9_-]{43}$/.test(token)) {
        return res.status(404).json({ error: "This Creator Access invitation is invalid or has expired." });
      }
      try {
        const { rows } = await pool.query(
          `SELECT expires_at
             FROM lb_creator_access_invites
            WHERE token_hash = $1
              AND redeemed_at IS NULL
              AND expires_at > NOW()`,
          [inviteTokenHash(token)]
        );
        if (!rows.length) {
          return res.status(404).json({ error: "This Creator Access invitation is invalid or has expired." });
        }
        res.json({ expiresAt: rows[0].expires_at });
      } catch (error) {
        console.error("Creator Access invite lookup failed:", error.message);
        res.status(500).json({ error: "Could not verify this invitation." });
      }
    }
  );
}
