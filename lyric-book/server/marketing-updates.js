import crypto from "crypto";
import multer from "multer";
import { v2 as cloudinary } from "cloudinary";
import { pool } from "./db.js";
import { requireAuth } from "./auth.js";
import { emailEnabled, marketingUnsubscribeUrls, sendMarketingUpdate } from "./email.js";
import { parseCreatorAccessCsv } from "./creator-access.js";
import { rateLimit } from "./rate-limit.js";

cloudinary.config({
  cloud_name: process.env.CLOUDINARY_CLOUD_NAME,
  api_key: process.env.CLOUDINARY_API_KEY,
  api_secret: process.env.CLOUDINARY_API_SECRET
});

const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const ASCII_PRINTABLE_RE = /^[\x21-\x7E]+$/;
const KINDS = new Set(["artist_of_week", "new_release", "custom"]);
const MAX_CSV_BYTES = 5 * 1024 * 1024;
const MAX_PDF_BYTES = 5 * 1024 * 1024;
const MAX_IMAGE_BYTES = 6 * 1024 * 1024;
const IMAGE_TYPES = new Set(["image/jpeg", "image/png", "image/webp", "image/gif", "image/heic", "image/heif"]);
const MAX_CAMPAIGN_EMAIL_RECIPIENTS = 10000;
const DB_BATCH_SIZE = 1000;
const PROGRESS_FLUSH_SIZE = 50;
const CAMPAIGN_JOB_RETENTION_MS = 30 * 60 * 1000;
const MAX_FINISHED_CAMPAIGN_JOBS = 10;
const CAMPAIGN_EMAIL_CONCURRENCY = 5;
const RESEND_EMAIL_INTERVAL_MS = 125;
const MAX_RATE_LIMIT_RETRIES = 3;
const MAX_ACTIVITY_ROWS = 500;
const marketingJobs = new Map();

function createHttpError(status, message) {
  const error = new Error(message);
  error.status = status;
  return error;
}

function isValidEmail(email) {
  return typeof email === "string"
    && email.length <= 254
    && EMAIL_RE.test(email)
    && ASCII_PRINTABLE_RE.test(email);
}

function emailHash(email) {
  const key = process.env.CREATOR_ACCESS_EMAIL_HASH_KEY || "";
  if (Buffer.byteLength(key) < 32) {
    throw createHttpError(503, "Creator Access is not configured. Contact DabzAudio.");
  }
  return crypto.createHmac("sha256", key).update(email.trim().toLowerCase()).digest("hex");
}

function unsubscribeSigningKey() {
  const key = process.env.CREATOR_ACCESS_EMAIL_HASH_KEY || "";
  if (Buffer.byteLength(key) < 32) {
    throw createHttpError(503, "Creator Access is not configured. Contact DabzAudio.");
  }
  return key;
}

function signUnsubscribeHash(emailHashValue) {
  return crypto.createHmac("sha256", unsubscribeSigningKey())
    .update(`marketing-unsubscribe-v1:${emailHashValue}`)
    .digest("base64url");
}

export function marketingUnsubscribeToken(email) {
  const hash = emailHash(email);
  return `${hash}.${signUnsubscribeHash(hash)}`;
}

function emailHashFromUnsubscribeToken(token) {
  const value = String(token || "").trim();
  const splitAt = value.indexOf(".");
  if (splitAt <= 0) return null;
  const hash = value.slice(0, splitAt);
  const signature = value.slice(splitAt + 1);
  if (!/^[a-f0-9]{64}$/.test(hash) || !signature) return null;
  const expected = signUnsubscribeHash(hash);
  const left = Buffer.from(signature);
  const right = Buffer.from(expected);
  if (left.length !== right.length || !crypto.timingSafeEqual(left, right)) return null;
  return hash;
}

function unsubscribeLinksFor(email) {
  return marketingUnsubscribeUrls(marketingUnsubscribeToken(email));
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
  if (encoded.length < 29) throw new Error("Stored creator update recipient address is invalid.");
  const decipher = crypto.createDecipheriv("aes-256-gcm", recipientEmailEncryptionKey(), encoded.subarray(0, 12));
  decipher.setAuthTag(encoded.subarray(12, 28));
  return Buffer.concat([decipher.update(encoded.subarray(28)), decipher.final()]).toString("utf8");
}

function adminEmails() {
  return new Set(
    String(process.env.CREATOR_ACCESS_ADMIN_EMAILS || "")
      .split(",")
      .map((email) => email.trim().toLowerCase())
      .filter(Boolean)
  );
}

function requireMarketingAdmin(req, res, next) {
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

function marketingFileFilter(req, file, callback) {
  if (file.fieldname === "pdf") {
    if (file.mimetype !== "application/pdf" || !/\.pdf$/i.test(file.originalname)) {
      const error = new Error("Choose a PDF file to attach.");
      error.code = "INVALID_MARKETING_PDF";
      return callback(error);
    }
    return callback(null, true);
  }
  if (file.fieldname === "image") {
    const namedImage = /\.(jpe?g|png|webp|gif|heic|heif)$/i.test(file.originalname || "");
    if (!IMAGE_TYPES.has(file.mimetype) && !namedImage) {
      const error = new Error("Choose a JPEG, PNG, WebP, GIF, or HEIC image.");
      error.code = "INVALID_MARKETING_IMAGE";
      return callback(error);
    }
    return callback(null, true);
  }
  const error = new Error("Use the expected form fields and choose at most one PDF and one image.");
  error.code = "INVALID_MARKETING_FILE";
  return callback(error);
}

function marketingPdfFile(req) {
  return req.files?.pdf?.[0] || (req.file && req.file.fieldname !== "image" ? req.file : null);
}

function marketingImageFile(req) {
  return req.files?.image?.[0] || null;
}

function imageLooksValid(file) {
  const buffer = file?.buffer;
  if (!buffer || buffer.length < 12) return false;
  if (buffer[0] === 0xff && buffer[1] === 0xd8 && buffer[2] === 0xff) return true;
  if (buffer.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]))) return true;
  const header = buffer.subarray(0, 6).toString("ascii");
  if (header === "GIF87a" || header === "GIF89a") return true;
  if (buffer.subarray(0, 4).toString("ascii") === "RIFF" && buffer.subarray(8, 12).toString("ascii") === "WEBP") return true;
  return buffer.subarray(4, 8).toString("ascii") === "ftyp";
}

function createMarketingUpload(parser, fieldSizeError) {
  return (req, res, next) => parser.fields([
    { name: "pdf", maxCount: 1 },
    { name: "image", maxCount: 1 }
  ])(req, res, (error) => {
    if (error) {
      if (error.code === "LIMIT_FILE_SIZE") {
        return res.status(413).json({ error: "The PDF must be 5 MB or smaller, and the image must be 6 MB or smaller." });
      }
      if (error.code === "LIMIT_FIELD_VALUE") {
        return res.status(413).json({ error: fieldSizeError });
      }
      if (error.code === "INVALID_MARKETING_PDF" || error.code === "INVALID_MARKETING_IMAGE" || error.code === "INVALID_MARKETING_FILE") {
        return res.status(400).json({ error: error.message });
      }
      if (error instanceof multer.MulterError) {
        return res.status(400).json({ error: "Use the expected form fields and choose at most one PDF and one image." });
      }
      console.error("Creator update upload failed:", error.message);
      return res.status(500).json({ error: "Could not process the update attachments." });
    }
    const pdf = marketingPdfFile(req);
    const image = marketingImageFile(req);
    if (pdf && pdf.buffer.length > MAX_PDF_BYTES) {
      return res.status(413).json({ error: "The PDF attachment must be 5 MB or smaller." });
    }
    if (pdf && pdf.buffer.subarray(0, 5).toString("ascii") !== "%PDF-") {
      return res.status(400).json({ error: "The attachment is not a valid PDF file." });
    }
    if (image && image.buffer.length > MAX_IMAGE_BYTES) {
      return res.status(413).json({ error: "The image must be 6 MB or smaller." });
    }
    if (image && !imageLooksValid(image)) {
      return res.status(400).json({ error: "Choose a JPEG, PNG, WebP, GIF, or HEIC image." });
    }
    next();
  });
}

const uploadSingleUpdate = createMarketingUpload(multer({
  storage: multer.memoryStorage(),
  limits: { files: 2, fileSize: MAX_IMAGE_BYTES, fields: 12, fieldSize: 8000, parts: 16 },
  fileFilter: marketingFileFilter
}), "Update form fields are too large.");
const uploadCampaignUpdate = createMarketingUpload(multer({
  storage: multer.memoryStorage(),
  limits: { files: 2, fileSize: MAX_IMAGE_BYTES, fields: 12, fieldSize: MAX_CSV_BYTES, parts: 16 },
  fileFilter: marketingFileFilter
}), "The recipient CSV must be 5 MB or smaller.");

function uploadMarketingImage(file) {
  cloudinary.config({
    cloud_name: process.env.CLOUDINARY_CLOUD_NAME,
    api_key: process.env.CLOUDINARY_API_KEY,
    api_secret: process.env.CLOUDINARY_API_SECRET
  });
  if (!cloudinary.config().cloud_name || !cloudinary.config().api_key || !cloudinary.config().api_secret) {
    throw createHttpError(503, "Image uploads are not configured yet.");
  }
  return new Promise((resolve, reject) => {
    const stream = cloudinary.uploader.upload_stream({
      folder: "lyricbook/marketing",
      resource_type: "image",
      transformation: [
        { width: 1200, crop: "limit" },
        { quality: "auto" }
      ]
    }, (error, result) => {
      if (error || !result?.secure_url) {
        console.error("Creator update image upload failed:", error?.message || "Cloudinary returned no image URL.");
        reject(createHttpError(502, "Could not upload the update image."));
        return;
      }
      resolve(result.secure_url);
    });
    stream.end(file.buffer);
  });
}

async function marketingImageUrl(req) {
  const image = marketingImageFile(req);
  if (!image) return null;
  return uploadMarketingImage(image);
}

function pdfAttachment(file) {
  if (!file) return undefined;
  const originalName = String(file.originalname || "attachment.pdf").split(/[\\/]/).pop();
  const stem = originalName
    .replace(/\.pdf$/i, "")
    .replace(/[^\w.-]/g, "_")
    .replace(/^\.+/, "")
    .slice(0, 100) || "creator-update-attachment";
  return {
    filename: `${stem}.pdf`,
    content: file.buffer.toString("base64"),
    content_type: "application/pdf"
  };
}

function cleanLine(value, max) {
  return String(value || "")
    .replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F]/g, "")
    .replace(/[\r\n\t]+/g, " ")
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, max);
}

function cleanHttpsUrl(value) {
  const raw = String(value || "").trim();
  if (!raw) return "";
  if (raw.length > 500) return null;
  let url;
  try {
    url = new URL(raw);
  } catch {
    return null;
  }
  if (url.protocol !== "https:" || url.username || url.password) return null;
  if (/[\s"'<>]/.test(url.href)) return null;
  return url.href;
}

export function buildMarketingContent(input) {
  const kind = String(input?.kind || "").trim();
  const artistName = cleanLine(input?.artistName, 120);
  const featureTitle = cleanLine(input?.featureTitle, 160);
  const body = String(input?.body || "")
    .replace(/\r\n/g, "\n")
    .replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F]/g, "")
    .trim();
  const ctaLabel = cleanLine(input?.ctaLabel, 40);
  const ctaUrl = cleanHttpsUrl(input?.ctaUrl);
  const subjectOverride = cleanLine(input?.subject, 140);
  const name = cleanLine(input?.name, 120);

  if (!KINDS.has(kind)) throw createHttpError(400, "Choose an update type.");
  if (!body) throw createHttpError(400, "Enter the update message.");
  if (body.length > 2000) throw createHttpError(400, "The update message must be 2000 characters or fewer.");
  if (kind !== "custom" && !artistName) throw createHttpError(400, "Enter the artist name.");
  if (kind === "artist_of_week" && !featureTitle) {
    throw createHttpError(400, "Enter what this artist is being featured for.");
  }
  if (kind === "new_release" && !featureTitle) throw createHttpError(400, "Enter the release title.");
  if (kind === "custom" && !subjectOverride) throw createHttpError(400, "Enter a subject.");
  if (String(input?.ctaUrl || "").trim() && !ctaUrl) {
    throw createHttpError(400, "The button link must be an https URL.");
  }
  if (ctaUrl && !ctaLabel) throw createHttpError(400, "Enter a button label.");

  let subject;
  let headline;
  if (kind === "artist_of_week") {
    subject = `Artist of the week: ${artistName}`;
    headline = "Artist of the week";
  } else if (kind === "new_release") {
    subject = `New release on the way: ${featureTitle}`;
    headline = "New release on the way";
  } else {
    subject = subjectOverride;
    headline = subjectOverride;
  }

  return {
    kind,
    name: name || subject.slice(0, 120),
    subject,
    headline,
    artistName,
    featureTitle,
    body,
    ctaUrl: ctaUrl || null,
    ctaLabel: ctaUrl ? ctaLabel : null
  };
}

function isRateLimitError(error) {
  return error?.statusCode === 429 || error?.code === "rate_limit_exceeded";
}

function pruneMarketingJobs() {
  const now = Date.now();
  const finished = [];
  for (const [id, job] of marketingJobs.entries()) {
    if (job.status === "sending") continue;
    if (now - (job.finishedAt || 0) > CAMPAIGN_JOB_RETENTION_MS) {
      marketingJobs.delete(id);
    } else {
      finished.push(job);
    }
  }
  if (finished.length > MAX_FINISHED_CAMPAIGN_JOBS) {
    finished.sort((a, b) => (a.finishedAt || 0) - (b.finishedAt || 0));
    for (const stale of finished.slice(0, finished.length - MAX_FINISHED_CAMPAIGN_JOBS)) {
      marketingJobs.delete(stale.campaignId);
    }
  }
}

async function suppressedHashes(client, hashes) {
  if (!hashes.length) return new Set();
  const { rows } = await client.query(
    `SELECT email_hash FROM (
       SELECT i.email_hash
         FROM lb_creator_access_invites i
         JOIN lb_creator_access_email_events e ON e.invite_id = i.id
        WHERE i.email_hash = ANY($1::text[])
          AND e.event_type IN ('email.complained', 'email.suppressed')
       UNION
       SELECT r.email_hash
         FROM lb_marketing_recipients r
         JOIN lb_marketing_email_events e ON e.recipient_id = r.id
        WHERE r.email_hash = ANY($1::text[])
          AND e.event_type IN ('email.complained', 'email.suppressed')
       UNION
       SELECT email_hash
         FROM lb_marketing_unsubscribes
        WHERE email_hash = ANY($1::text[])
     ) blocked`,
    [hashes]
  );
  return new Set(rows.map((row) => row.email_hash));
}

async function insertRecipients(client, campaignId, recipients) {
  const ids = new Map();
  for (let start = 0; start < recipients.length; start += DB_BATCH_SIZE) {
    const slice = recipients.slice(start, start + DB_BATCH_SIZE);
    const parameters = [];
    const values = slice.map((recipient, index) => {
      const offset = index * 3;
      parameters.push(campaignId, recipient.emailHash, recipient.encryptedEmail);
      return `($${offset + 1}, $${offset + 2}, $${offset + 3}, 'pending')`;
    });
    const insertResult = await client.query(
      `INSERT INTO lb_marketing_recipients
         (campaign_id, email_hash, recipient_email_encrypted, email_status)
       VALUES ${values.join(", ")}
       RETURNING id, email_hash`,
      parameters
    );
    if (insertResult.rows.length !== slice.length) {
      throw new Error("Could not map every creator update recipient to its database record.");
    }
    for (const row of insertResult.rows) ids.set(row.email_hash, row.id);
  }
  for (const recipient of recipients) {
    const id = ids.get(recipient.emailHash);
    if (!id) throw new Error("Could not map every creator update recipient to its database record.");
    recipient.id = id;
  }
}

async function persistDeliveryResults(recipients, deliveryResults) {
  for (let start = 0; start < recipients.length; start += DB_BATCH_SIZE) {
    const recipientSlice = recipients.slice(start, start + DB_BATCH_SIZE);
    const resultSlice = deliveryResults.slice(start, start + DB_BATCH_SIZE);
    await pool.query(
      `UPDATE lb_marketing_recipients AS recipient
          SET email_status = CASE
                WHEN delivery.email_status = 'failed' AND recipient.email_status = 'sent' THEN recipient.email_status
                ELSE delivery.email_status
              END,
              email_sent_at = CASE
                WHEN delivery.email_status = 'sent' THEN COALESCE(recipient.email_sent_at, NOW())
                ELSE recipient.email_sent_at
              END,
              resend_email_id = COALESCE(delivery.resend_email_id, recipient.resend_email_id)
         FROM unnest($1::bigint[], $2::text[], $3::text[])
              AS delivery(recipient_id, email_status, resend_email_id)
        WHERE recipient.id = delivery.recipient_id`,
      [
        recipientSlice.map(({ id }) => id),
        resultSlice.map((delivery) => delivery.sent ? "sent" : "failed"),
        resultSlice.map((delivery) => delivery.messageId || null)
      ]
    );
  }
}

async function sendMarketingEmails(recipients, content, attachment, { onResult } = {}) {
  const results = new Array(recipients.length);
  let nextIndex = 0;
  let nextSendAt = 0;

  async function waitTurn(extraDelayMs = 0) {
    const now = Date.now();
    const scheduledAt = Math.max(now + extraDelayMs, nextSendAt + extraDelayMs);
    nextSendAt = scheduledAt + RESEND_EMAIL_INTERVAL_MS;
    if (scheduledAt > now) {
      await new Promise((resolve) => setTimeout(resolve, scheduledAt - now));
    }
  }

  async function sendWorker() {
    while (true) {
      const index = nextIndex++;
      if (index >= recipients.length) return;
      const recipient = recipients[index];
      let outcome = null;
      for (let attempt = 0; attempt <= MAX_RATE_LIMIT_RETRIES; attempt++) {
        await waitTurn(attempt === 0 ? 0 : Math.min(4000, 600 * (2 ** (attempt - 1))));
        try {
          const links = unsubscribeLinksFor(recipient.email);
          const delivery = await sendMarketingUpdate(recipient.email, {
            ...content,
            recipientId: recipient.id,
            attachment,
            unsubscribePageUrl: links.page,
            unsubscribeApiUrl: links.api
          });
          if (!delivery.sent) throw new Error("Resend did not accept the creator update.");
          outcome = { sent: true, messageId: delivery.messageId || null };
          break;
        } catch (error) {
          if (isRateLimitError(error) && attempt < MAX_RATE_LIMIT_RETRIES) {
            nextSendAt = Math.max(nextSendAt, Date.now() + 1000);
            continue;
          }
          console.error("Creator update email failed:", error.message);
          outcome = { sent: false, messageId: null };
          break;
        }
      }
      results[index] = outcome;
      if (onResult) await onResult(index, outcome);
    }
  }

  await Promise.all(
    Array.from(
      { length: Math.min(CAMPAIGN_EMAIL_CONCURRENCY, recipients.length) },
      () => sendWorker()
    )
  );
  return results;
}

async function runMarketingEmailJob(job, content, attachment) {
  let pendingRecipients = [];
  let pendingResults = [];
  let flushChain = Promise.resolve();

  function enqueueFlush(force = false) {
    if (!force && pendingRecipients.length < PROGRESS_FLUSH_SIZE) return;
    if (!pendingRecipients.length) return;
    const recipientsToFlush = pendingRecipients;
    const resultsToFlush = pendingResults;
    pendingRecipients = [];
    pendingResults = [];
    flushChain = flushChain
      .then(() => persistDeliveryResults(recipientsToFlush, resultsToFlush))
      .catch((error) => {
        console.error("Creator update batch status update failed:", error.message);
        job.persistenceError = true;
      });
  }

  try {
    await sendMarketingEmails(job.recipients, content, attachment, {
      onResult(index, outcome) {
        const recipient = job.recipients[index];
        recipient.emailStatus = outcome.sent ? "sent" : "failed";
        job.processedCount++;
        if (outcome.sent) job.sentCount++;
        else job.failedCount++;
        pendingRecipients.push(recipient);
        pendingResults.push(outcome);
        enqueueFlush(false);
      }
    });
    enqueueFlush(true);
    await flushChain;
    job.status = job.persistenceError ? "failed" : "completed";
    if (job.persistenceError) {
      job.error = "Creator updates were sent, but delivery status could not be saved. Check activity before retrying.";
    }
  } catch (error) {
    console.error("Creator update background send failed:", error.message);
    job.status = "failed";
    job.error = "Creator update sending stopped unexpectedly. Check activity before retrying.";
  } finally {
    job.finishedAt = Date.now();
    pruneMarketingJobs();
  }
}

function recipientResponse(recipients) {
  return recipients.map(({ email, emailStatus }) => ({ email, emailStatus }));
}

async function createMarketingCampaign(req, emails, parsedCounts, imageUrl = null) {
  let content;
  try {
    content = buildMarketingContent(req.body || {});
    content.imageUrl = imageUrl || null;
  } catch (error) {
    return { error };
  }

  let hashed;
  try {
    hashed = emails.map((email) => ({
      email,
      emailHash: emailHash(email),
      encryptedEmail: encryptRecipientEmail(email)
    }));
  } catch (error) {
    return { error };
  }

  let client;
  try {
    client = await pool.connect();
  } catch (error) {
    console.error("Creator update database connection failed:", error.message);
    return { error: createHttpError(503, "Creator updates are temporarily unavailable.") };
  }

  let transactionStarted = false;
  try {
    await client.query("BEGIN");
    transactionStarted = true;
    const blocked = await suppressedHashes(client, hashed.map(({ emailHash: hash }) => hash));
    const eligible = hashed.filter(({ emailHash: hash }) => !blocked.has(hash));
    const skippedSuppressedCount = hashed.length - eligible.length;
    if (!eligible.length) {
      await client.query("ROLLBACK");
      transactionStarted = false;
      return {
        error: Object.assign(
          createHttpError(
            422,
            hashed.length === 1
              ? "This address is opted out of creator updates."
              : "No eligible recipients were found."
          ),
          {
            details: {
              skippedSuppressedCount,
              invalidCount: parsedCounts.invalidCount,
              duplicateCount: parsedCounts.duplicateCount
            }
          }
        )
      };
    }
    if (eligible.length > MAX_CAMPAIGN_EMAIL_RECIPIENTS) {
      await client.query("ROLLBACK");
      transactionStarted = false;
      return {
        error: createHttpError(413, `Creator updates are limited to ${MAX_CAMPAIGN_EMAIL_RECIPIENTS} recipients per send.`)
      };
    }

    const campaignResult = await client.query(
      `INSERT INTO lb_marketing_campaigns
         (name, kind, subject, artist_name, feature_title, body, cta_url, cta_label, image_url, created_by)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10)
       RETURNING id`,
      [
        content.name,
        content.kind,
        content.subject,
        content.artistName || null,
        content.featureTitle || null,
        content.body,
        content.ctaUrl,
        content.ctaLabel,
        content.imageUrl,
        req.user.id
      ]
    );
    const campaignId = campaignResult.rows[0].id;
    await insertRecipients(client, campaignId, eligible);
    await client.query("COMMIT");
    transactionStarted = false;
    return {
      content,
      campaignId,
      recipients: eligible,
      skippedSuppressedCount,
      invalidCount: parsedCounts.invalidCount,
      duplicateCount: parsedCounts.duplicateCount
    };
  } catch (error) {
    if (transactionStarted) {
      await client.query("ROLLBACK").catch((rollbackError) => {
        console.error("Creator update rollback failed:", rollbackError.message);
      });
    }
    console.error("Creator update creation failed:", error.message);
    return {
      error: error.status
        ? error
        : createHttpError(500, "Could not create the creator update.")
    };
  } finally {
    client.release();
  }
}

function jsonError(res, error, fallback) {
  const status = error?.status || 500;
  return res.status(status).json({
    error: error?.status ? error.message : fallback,
    ...(error?.details || {})
  });
}

export async function storeMarketingResendEvent({
  recipientId,
  resendEmailId,
  eventId,
  eventType,
  occurredAt
}, res) {
  let client;
  try {
    client = await pool.connect();
  } catch (error) {
    console.error("Creator update webhook database connection failed:", error.message);
    return res.status(503).json({ error: "Creator update activity is temporarily unavailable." });
  }

  let transactionStarted = false;
  try {
    await client.query("BEGIN");
    transactionStarted = true;
    const recipientResult = await client.query(
      "SELECT id, resend_email_id FROM lb_marketing_recipients WHERE id = $1 FOR UPDATE",
      [recipientId]
    );
    if (!recipientResult.rows.length ||
        (recipientResult.rows[0].resend_email_id && recipientResult.rows[0].resend_email_id !== resendEmailId)) {
      await client.query("ROLLBACK");
      transactionStarted = false;
      return res.json({ received: true, ignored: true });
    }

    const insertedEvent = await client.query(
      `INSERT INTO lb_marketing_email_events
         (recipient_id, resend_event_id, resend_email_id, event_type, occurred_at)
       VALUES ($1, $2, $3, $4, $5)
       ON CONFLICT (resend_event_id) DO NOTHING
       RETURNING id`,
      [recipientId, eventId, resendEmailId, eventType, occurredAt]
    );
    if (insertedEvent.rows.length) {
      await client.query(
        `UPDATE lb_marketing_recipients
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
        [recipientId, resendEmailId, eventType, occurredAt]
      );
    }
    await client.query("COMMIT");
    transactionStarted = false;
    return res.json({ received: true, duplicate: !insertedEvent.rows.length });
  } catch (error) {
    if (transactionStarted) {
      await client.query("ROLLBACK").catch((rollbackError) => {
        console.error("Creator update webhook rollback failed:", rollbackError.message);
      });
    }
    console.error("Creator update webhook event could not be stored:", error.message);
    return res.status(500).json({ error: "Could not store Resend activity." });
  } finally {
    client.release();
  }
}

function summarySql() {
  return `SELECT COUNT(*) AS recipients,
            COUNT(*) FILTER (WHERE r.email_sent_at IS NOT NULL OR EXISTS (
              SELECT 1 FROM lb_marketing_email_events e
               WHERE e.recipient_id = r.id
                 AND e.event_type IN (
                   'email.sent', 'email.delivered', 'email.delivery_delayed',
                   'email.bounced', 'email.complained', 'email.opened', 'email.clicked'
                 )
            )) AS sent,
            COUNT(*) FILTER (WHERE EXISTS (
              SELECT 1 FROM lb_marketing_email_events e
               WHERE e.recipient_id = r.id AND e.event_type = 'email.delivered'
            )) AS delivered,
            COUNT(*) FILTER (WHERE EXISTS (
              SELECT 1 FROM lb_marketing_email_events e
               WHERE e.recipient_id = r.id AND e.event_type = 'email.opened'
            )) AS opened,
            COUNT(*) FILTER (WHERE EXISTS (
              SELECT 1 FROM lb_marketing_email_events e
               WHERE e.recipient_id = r.id AND e.event_type = 'email.clicked'
            )) AS clicked,
            COUNT(*) FILTER (WHERE EXISTS (
              SELECT 1 FROM lb_marketing_email_events e
               WHERE e.recipient_id = r.id AND e.event_type = 'email.delivery_delayed'
            )) AS delayed,
            COUNT(*) FILTER (WHERE r.email_status = 'failed' OR EXISTS (
              SELECT 1 FROM lb_marketing_email_events e
               WHERE e.recipient_id = r.id AND e.event_type = 'email.failed'
            )) AS failed,
            COUNT(*) FILTER (WHERE EXISTS (
              SELECT 1 FROM lb_marketing_email_events e
               WHERE e.recipient_id = r.id AND e.event_type = 'email.bounced'
            )) AS bounced,
            COUNT(*) FILTER (WHERE EXISTS (
              SELECT 1 FROM lb_marketing_email_events e
               WHERE e.recipient_id = r.id AND e.event_type = 'email.complained'
            )) AS complained,
            COUNT(*) FILTER (WHERE EXISTS (
              SELECT 1 FROM lb_marketing_email_events e
               WHERE e.recipient_id = r.id AND e.event_type = 'email.suppressed'
            )) AS suppressed
       FROM lb_marketing_recipients r`;
}

async function recordMarketingUnsubscribe(token) {
  const hash = emailHashFromUnsubscribeToken(token);
  if (!hash) {
    const error = createHttpError(400, "This unsubscribe link is invalid.");
    throw error;
  }
  await pool.query(
    `INSERT INTO lb_marketing_unsubscribes (email_hash)
     VALUES ($1)
     ON CONFLICT (email_hash) DO NOTHING`,
    [hash]
  );
}

export function registerMarketingUpdateRoutes(app) {
  app.get(
    "/api/marketing/unsubscribe",
    rateLimit({ windowMs: 15 * 60 * 1000, max: 30 }),
    (req, res) => {
      try {
        const token = typeof req.query?.token === "string" ? req.query.token : "";
        if (!emailHashFromUnsubscribeToken(token)) {
          return res.status(400).json({ error: "This unsubscribe link is invalid." });
        }
        const page = marketingUnsubscribeUrls(token).page;
        return res.redirect(302, page);
      } catch (error) {
        return res.status(error.status || 500).json({ error: error.message || "Could not open the unsubscribe page." });
      }
    }
  );

  app.post(
    "/api/marketing/unsubscribe",
    rateLimit({ windowMs: 15 * 60 * 1000, max: 30 }),
    async (req, res) => {
      const token = typeof req.query?.token === "string" && req.query.token
        ? req.query.token
        : (typeof req.body?.token === "string" ? req.body.token : "");
      try {
        await recordMarketingUnsubscribe(token);
        return res.json({ ok: true, unsubscribed: true });
      } catch (error) {
        if (error.status) return res.status(error.status).json({ error: error.message });
        console.error("Creator update unsubscribe failed:", error.message);
        return res.status(500).json({ error: "Could not unsubscribe this address." });
      }
    }
  );

  app.get(
    "/api/admin/creator-access/marketing/summary",
    requireAuth,
    requireMarketingAdmin,
    async (req, res) => {
      try {
        const { rows: summaryRows } = await pool.query(summarySql());
        const { rows } = await pool.query(
          `SELECT r.id, c.name AS campaign_name, c.kind, c.subject,
                  r.recipient_email_encrypted, r.email_status, r.email_sent_at,
                  COALESCE(
                    json_agg(
                      json_build_object('type', e.event_type, 'occurredAt', e.occurred_at)
                      ORDER BY e.occurred_at DESC
                    ) FILTER (WHERE e.id IS NOT NULL),
                    '[]'::json
                  ) AS events
             FROM lb_marketing_recipients r
             JOIN lb_marketing_campaigns c ON c.id = r.campaign_id
             LEFT JOIN lb_marketing_email_events e ON e.recipient_id = r.id
            GROUP BY r.id, c.id
            ORDER BY r.created_at DESC, r.id DESC
            LIMIT $1`,
          [MAX_ACTIVITY_ROWS]
        );
        res.json({
          summary: summaryRows[0],
          shownLimit: MAX_ACTIVITY_ROWS,
          recipients: rows.map((row) => ({
            id: row.id,
            campaignName: row.campaign_name,
            kind: row.kind,
            subject: row.subject,
            recipientEmail: decryptSafe(row.recipient_email_encrypted),
            emailStatus: row.email_status,
            emailSentAt: row.email_sent_at,
            events: row.events
          }))
        });
      } catch (error) {
        console.error("Creator update activity lookup failed:", error.message);
        res.status(500).json({ error: "Could not load creator update activity." });
      }
    }
  );

  app.post(
    "/api/admin/creator-access/marketing/sends",
    rateLimit({ windowMs: 60 * 60 * 1000, max: 10 }),
    requireAuth,
    requireMarketingAdmin,
    uploadSingleUpdate,
    async (req, res) => {
      if (!emailEnabled()) {
        return res.status(503).json({ error: "Update email is not configured. Set RESEND_API_KEY first." });
      }
      const email = typeof req.body?.email === "string" ? req.body.email.trim().toLowerCase() : "";
      if (!isValidEmail(email)) {
        return res.status(400).json({ error: "Enter a valid recipient email address." });
      }

      let imageUrl;
      try {
        imageUrl = await marketingImageUrl(req);
      } catch (error) {
        return jsonError(res, error, "Could not upload the update image.");
      }

      const created = await createMarketingCampaign(req, [email], { invalidCount: 0, duplicateCount: 0 }, imageUrl);
      if (created.error) return jsonError(res, created.error, "Could not create the creator update.");

      let delivery;
      try {
        const links = unsubscribeLinksFor(email);
        delivery = await sendMarketingUpdate(email, {
          ...created.content,
          recipientId: created.recipients[0].id,
          attachment: pdfAttachment(marketingPdfFile(req)),
          unsubscribePageUrl: links.page,
          unsubscribeApiUrl: links.api
        });
        if (!delivery.sent) throw new Error("Creator update was not accepted by Resend.");
      } catch (error) {
        console.error("Creator update email failed:", error.message);
        await pool.query(
          "UPDATE lb_marketing_recipients SET email_status = 'failed' WHERE id = $1",
          [created.recipients[0].id]
        ).catch((updateError) => {
          console.error("Creator update email status update failed:", updateError.message);
        });
        return res.status(502).json({
          error: "The update was saved, but its email could not be sent.",
          updateCreated: true,
          emailAccepted: false
        });
      }

      try {
        await pool.query(
          `UPDATE lb_marketing_recipients
              SET email_status = 'sent',
                  email_sent_at = COALESCE(email_sent_at, NOW()),
                  resend_email_id = COALESCE($2, resend_email_id)
            WHERE id = $1`,
          [created.recipients[0].id, delivery.messageId || null]
        );
        return res.status(201).json({
          sent: true,
          campaignId: created.campaignId,
          subject: created.content.subject,
          trackingPending: !delivery.messageId
        });
      } catch (error) {
        console.error("Creator update activity update failed after Resend accepted the email:", error.message);
        return res.status(502).json({
          error: "Resend accepted the update, but its activity could not be saved. Check update activity before retrying.",
          updateCreated: true,
          emailAccepted: true
        });
      }
    }
  );

  app.post(
    "/api/admin/creator-access/marketing/campaigns",
    rateLimit({ windowMs: 60 * 60 * 1000, max: 10 }),
    requireAuth,
    requireMarketingAdmin,
    uploadCampaignUpdate,
    async (req, res) => {
      if (!emailEnabled()) {
        return res.status(503).json({ error: "Update email is not configured. Set RESEND_API_KEY first." });
      }
      let parsed;
      try {
        parsed = parseCreatorAccessCsv(req.body?.csv);
      } catch (error) {
        return res.status(error.status || 400).json({ error: error.message });
      }

      let imageUrl;
      try {
        imageUrl = await marketingImageUrl(req);
      } catch (error) {
        return jsonError(res, error, "Could not upload the update image.");
      }

      const created = await createMarketingCampaign(req, parsed.emails, parsed, imageUrl);
      if (created.error) return jsonError(res, created.error, "Could not create the creator update.");

      const attachment = pdfAttachment(marketingPdfFile(req));
      const counts = {
        campaignId: created.campaignId,
        name: created.content.name,
        kind: created.content.kind,
        subject: created.content.subject,
        totalCount: created.recipients.length,
        skippedSuppressedCount: created.skippedSuppressedCount,
        invalidCount: created.invalidCount,
        duplicateCount: created.duplicateCount
      };
      const runAsync = req.body?.async === "true" || req.body?.async === true;
      if (runAsync) {
        const job = {
          ...counts,
          campaignId: String(created.campaignId),
          status: "sending",
          processedCount: 0,
          sentCount: 0,
          failedCount: 0,
          recipients: created.recipients.map((recipient) => ({ ...recipient, emailStatus: "pending" }))
        };
        marketingJobs.set(job.campaignId, job);
        pruneMarketingJobs();
        queueMicrotask(() => {
          runMarketingEmailJob(job, created.content, attachment);
        });
        return res.status(202).json({
          accepted: true,
          status: "sending",
          ...counts,
          processedCount: 0,
          sentCount: 0,
          failedCount: 0
        });
      }

      const deliveryResults = await sendMarketingEmails(created.recipients, created.content, attachment);
      const sentCount = deliveryResults.filter((delivery) => delivery.sent).length;
      const failedCount = deliveryResults.length - sentCount;
      const recipients = created.recipients.map((recipient, index) => ({
        email: recipient.email,
        emailStatus: deliveryResults[index].sent ? "sent" : "failed"
      }));
      try {
        await persistDeliveryResults(created.recipients, deliveryResults);
      } catch (error) {
        console.error("Creator update email status update failed:", error.message);
        return res.status(502).json({
          error: "Creator updates were attempted, but delivery status could not be saved. Check activity before retrying.",
          updateCreated: true,
          ...counts,
          sentCount,
          failedCount,
          recipients
        });
      }
      return res.status(201).json({
        ...counts,
        status: "completed",
        sentCount,
        failedCount,
        recipients
      });
    }
  );

  app.get(
    "/api/admin/creator-access/marketing/campaigns/:id/progress",
    requireAuth,
    requireMarketingAdmin,
    async (req, res) => {
      const campaignId = String(req.params.id || "");
      if (!/^[1-9]\d*$/.test(campaignId)) {
        return res.status(400).json({ error: "Invalid campaign ID." });
      }
      const job = marketingJobs.get(campaignId);
      if (job) {
        const finished = job.status !== "sending";
        return res.json({
          campaignId: job.campaignId,
          name: job.name,
          kind: job.kind,
          subject: job.subject,
          status: job.status,
          totalCount: job.totalCount,
          processedCount: job.processedCount,
          sentCount: job.sentCount,
          failedCount: job.failedCount,
          skippedSuppressedCount: job.skippedSuppressedCount,
          invalidCount: job.invalidCount,
          duplicateCount: job.duplicateCount,
          error: job.error || null,
          ...(finished
            ? { recipients: recipientResponse(job.recipients) }
            : {})
        });
      }

      try {
        const { rows } = await pool.query(
          `SELECT c.id, c.name, c.kind, c.subject,
                  COUNT(r.id)::int AS total_count,
                  COUNT(r.id) FILTER (WHERE r.email_status = 'sent')::int AS sent_count,
                  COUNT(r.id) FILTER (WHERE r.email_status = 'failed')::int AS failed_count,
                  COUNT(r.id) FILTER (WHERE r.email_status = 'pending')::int AS pending_count
             FROM lb_marketing_campaigns c
             LEFT JOIN lb_marketing_recipients r ON r.campaign_id = c.id
            WHERE c.id = $1
            GROUP BY c.id`,
          [campaignId]
        );
        if (!rows.length) return res.status(404).json({ error: "Update not found." });
        const row = rows[0];
        const totalCount = Number(row.total_count || 0);
        const sentCount = Number(row.sent_count || 0);
        const failedCount = Number(row.failed_count || 0);
        const pendingCount = Number(row.pending_count || 0);
        return res.json({
          campaignId: row.id,
          name: row.name,
          kind: row.kind,
          subject: row.subject,
          status: pendingCount > 0 ? "interrupted" : "completed",
          totalCount,
          processedCount: sentCount + failedCount,
          sentCount,
          failedCount,
          pendingCount
        });
      } catch (error) {
        console.error("Creator update progress lookup failed:", error.message);
        return res.status(500).json({ error: "Could not load creator update progress." });
      }
    }
  );
}

function decryptSafe(value) {
  try {
    return decryptRecipientEmail(value);
  } catch {
    return null;
  }
}
