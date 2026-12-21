/**
 * email.js
 * Sends transactional email via Resend.
 *
 * Env vars:
 *  - RESEND_API_KEY  (if missing, email is logged to console instead of sent,
 *                     so local dev / first deploy still works)
 *  - EMAIL_FROM      (e.g. "DabzAudio <no-reply@dabzaudio.com>")
 */
import { Resend } from "resend";

const apiKey = process.env.RESEND_API_KEY || "";
const FROM = process.env.EMAIL_FROM || "DabzAudio <onboarding@resend.dev>";
const EMAIL_BRAND_MARK = createEmailBrandMark();
const configuredBaseUrl = (process.env.APP_BASE_URL || "https://dabzaudio.com/lyric-book").replace(/\/$/, "");
const APP_BASE_URL = /\/lyric-book$/i.test(configuredBaseUrl)
  ? configuredBaseUrl
  : `${configuredBaseUrl}/lyric-book`;
const resend = apiKey ? new Resend(apiKey) : null;

export function emailEnabled() {
  return !!resend;
}

export async function sendPasswordReset(to, resetUrl) {
  const subject = "Reset your DabzAudio Lyric Book password";
  const html = shell(`
      <h2 style="color:#fff;margin:0 0 12px">Reset your password</h2>
      <p style="color:#9b9b9b;line-height:1.5">We received a request to reset your Lyric Book password. This link expires in 1 hour and can only be used once.</p>
      <p style="margin:24px 0">
        <a href="${resetUrl}" style="background:#ff7a00;color:#1f1f1f;text-decoration:none;font-weight:700;padding:12px 20px;border-radius:8px;display:inline-block">Reset password</a>
      </p>
      <p style="color:#6f6f6f;font-size:12px;word-break:break-all">If the button doesn't work, paste this link into your browser:<br>${resetUrl}</p>
      <p style="color:#6f6f6f;font-size:12px">If you didn't request this, you can safely ignore this email.</p>`);

  if (!resend) {
    console.log(`[email disabled] Password reset for ${to}: ${resetUrl}`);
    return { sent: false };
  }
  await resend.emails.send({ from: FROM, to, subject, html });
  return { sent: true };
}

export async function sendShareInvite(to, { inviterName, lyricTitle, acceptUrl, hasAccount }) {
  const safeName = (inviterName || "A DabzAudio artist").toString();
  const safeTitle = (lyricTitle || "a lyric").toString();
  const subject = `${safeName} invited you to collaborate on "${safeTitle}"`;
  const cta = hasAccount ? "Open the lyric" : "Sign up & start writing";
  const lead = hasAccount
    ? `${safeName} wants to collaborate with you on the lyric “${safeTitle}” in the DabzAudio Lyric Book.`
    : `${safeName} wants to collaborate with you on the lyric “${safeTitle}” in the DabzAudio Lyric Book. Create a free account to start — you'll only be able to see this one shared lyric, nothing else.`;
  const html = shell(`
      <h2 style="color:#fff;margin:0 0 12px">You've been invited to collaborate</h2>
      <p style="color:#9b9b9b;line-height:1.5">${lead}</p>
      <p style="margin:24px 0">
        <a href="${acceptUrl}" style="background:#ff7a00;color:#1f1f1f;text-decoration:none;font-weight:700;padding:12px 20px;border-radius:8px;display:inline-block">${cta}</a>
      </p>
      <p style="color:#6f6f6f;font-size:12px;word-break:break-all">If the button doesn't work, paste this link into your browser:<br>${acceptUrl}</p>
      <p style="color:#6f6f6f;font-size:12px">If you didn't expect this invite, you can safely ignore this email.</p>`);

  if (!resend) {
    console.log(`[email disabled] Share invite for ${to}: ${acceptUrl}`);
    return { sent: false };
  }
  await resend.emails.send({ from: FROM, to, subject, html });
  return { sent: true };
}

export async function sendCreatorAccessInvite(to, { inviteUrl, expiresAt, inviteId, attachment }) {
  const expires = new Date(expiresAt).toLocaleDateString("en-GB", {
    day: "numeric",
    month: "long",
    year: "numeric",
    timeZone: "UTC"
  });
  const subject = "You're invited to DabzAudio Lyric Book";
  const html = shell(`
    <h2 style="color:#fff;margin:0 0 12px">Your Lyric Book invitation</h2>
    <p style="color:#9b9b9b;line-height:1.5">You've been invited to join DabzAudio Lyric Book, our songwriting workspace for writing and organizing your lyrics. This one-time invitation is linked to the email address receiving this message and expires on <b style="color:#fff">${expires}</b>.</p>
    <p style="color:#9b9b9b;line-height:1.5">Create a new account with this email address to start your 30-day free trial. No payment method is required.</p>
    ${ctaButton(inviteUrl, "Accept your invitation")}
    <p style="color:#6f6f6f;font-size:12px">Already have a Lyric Book account? This invitation is for new accounts only. If you weren't expecting it, you can ignore this email.</p>`);

  if (!resend) return { sent: false };
  const result = await resend.emails.send({
    from: FROM,
    to,
    subject,
    html,
    ...(attachment ? { attachments: [attachment] } : {}),
    tags: [{ name: "creator_access_invite_id", value: String(inviteId) }]
  });
  if (result.error) {
    const error = new Error(result.error.message || "Resend could not deliver the Creator Access invitation.");
    error.code = result.error.name;
    error.statusCode = result.error.statusCode;
    throw error;
  }
  return { sent: true, messageId: result.data?.id };
}

export async function sendMarketingUpdate(to, {
  subject,
  headline,
  artistName,
  featureTitle,
  body,
  ctaUrl,
  ctaLabel,
  recipientId,
  attachment,
  imageUrl,
  unsubscribePageUrl,
  unsubscribeApiUrl
}) {
  const who = artistName
    ? `<p style="color:#fff;line-height:1.5;margin:0 0 12px"><b>${escapeHtml(artistName)}</b>${featureTitle ? ` · ${escapeHtml(featureTitle)}` : ""}</p>`
    : "";
  const image = marketingImageTag(imageUrl, artistName || featureTitle || headline);
  const paragraphs = String(body || "")
    .split(/\n{2,}/)
    .filter((paragraph) => paragraph.trim())
    .map((paragraph) => `<p style="color:#9b9b9b;line-height:1.5">${escapeHtml(paragraph).replace(/\n/g, "<br>")}</p>`)
    .join("");
  const button = ctaUrl && ctaLabel ? ctaButton(ctaUrl, escapeHtml(ctaLabel)) : "";
  const html = shell(`
    <h2 style="color:#fff;margin:0 0 12px">${escapeHtml(headline)}</h2>
    ${who}
    ${image}
    ${paragraphs}
    ${button}
    <p style="color:#6f6f6f;font-size:12px;margin-top:22px">You're receiving this creator update from DabzAudio.</p>
    ${unsubscribeFooter(unsubscribePageUrl)}`);

  if (!resend) return { sent: false };
  const result = await resend.emails.send({
    from: FROM,
    to,
    subject,
    html,
    ...(attachment ? { attachments: [attachment] } : {}),
    ...(unsubscribeApiUrl ? {
      headers: {
        "List-Unsubscribe": `<${unsubscribeApiUrl}>`,
        "List-Unsubscribe-Post": "List-Unsubscribe=One-Click"
      }
    } : {}),
    tags: [{ name: "marketing_recipient_id", value: String(recipientId) }]
  });
  if (result.error) {
    const error = new Error(result.error.message || "Resend could not deliver the creator update.");
    error.code = result.error.name;
    error.statusCode = result.error.statusCode;
    throw error;
  }
  return { sent: true, messageId: result.data?.id };
}

// Shared email chrome (dark card with the DabzAudio badge).
function shell(inner) {
  return `
  <div style="background:#111111;padding:32px;font-family:Arial,Helvetica,sans-serif;color:#eaeaea">
    <div style="max-width:520px;margin:0 auto;background:#161616;border-radius:14px;padding:28px">
      <table role="presentation" cellpadding="0" cellspacing="0" border="0" style="margin-bottom:18px">
        <tr>
          <td valign="middle" style="padding-right:10px">${EMAIL_BRAND_MARK}</td>
          <td valign="middle" style="font-size:18px;font-weight:700;color:#fff">DabzAudio</td>
        </tr>
      </table>
      ${inner}
    </div>
  </div>`;
}

function createEmailBrandMark() {
  const bars = [9, 18, 13, 7].map((height) => `
    <td width="6" valign="middle" style="padding:0 1px">
      <table role="presentation" width="4" height="${height}" cellpadding="0" cellspacing="0" border="0" bgcolor="#ff7a00" style="width:4px;height:${height}px;background-color:#ff7a00">
        <tr><td width="4" height="${height}" bgcolor="#ff7a00" style="width:4px;height:${height}px;font-size:0;line-height:${height}px">&nbsp;</td></tr>
      </table>
    </td>`).join("");
  return `<table role="presentation" width="40" height="40" cellpadding="0" cellspacing="0" border="0" bgcolor="#2b2b2b" style="width:40px;height:40px;border:1px solid #ff7a00;border-radius:10px;background-color:#2b2b2b">
    <tr><td align="center" valign="middle" bgcolor="#2b2b2b">
      <table role="presentation" height="18" cellpadding="0" cellspacing="0" border="0"><tr height="18">${bars}</tr></table>
    </td></tr>
  </table>`;
}

export function lyricBookPublicBase() {
  return APP_BASE_URL;
}

export function marketingUnsubscribeUrls(token) {
  const encoded = encodeURIComponent(String(token || ""));
  const page = `${APP_BASE_URL}/unsubscribe.html?token=${encoded}`;
  const local = /^https?:\/\/(localhost|127\.0\.0\.1)(:\d+)?\/lyric-book$/i.test(APP_BASE_URL);
  const apiRoot = local ? APP_BASE_URL.replace(/\/lyric-book$/i, "") : APP_BASE_URL;
  return {
    page,
    api: `${apiRoot}/api/marketing/unsubscribe?token=${encoded}`
  };
}

function unsubscribeFooter(unsubscribePageUrl) {
  const href = String(unsubscribePageUrl || "").trim();
  if (!/^https?:\/\//i.test(href)) return "";
  return `<p style="color:#6f6f6f;font-size:12px">Don't want these emails? <a href="${escapeHtml(href)}" style="color:#ff7a00">Unsubscribe</a>.</p>`;
}

function marketingImageTag(imageUrl, alt) {
  const src = String(imageUrl || "").trim();
  if (!/^https:\/\/res\.cloudinary\.com\/[A-Za-z0-9._~:/?#[\]@!$&'()*+,;=%-]+$/.test(src)) return "";
  return `<img src="${escapeHtml(src)}" alt="${escapeHtml(alt || "Creator update")}" width="464" style="display:block;width:100%;max-width:100%;height:auto;border:0;outline:none;text-decoration:none;margin:0 0 16px" />`;
}

function ctaButton(url, label) {
  return `<p style="margin:24px 0"><a href="${url}" style="background:#ff7a00;color:#1f1f1f;text-decoration:none;font-weight:700;padding:12px 20px;border-radius:8px;display:inline-block">${label}</a></p>
  <p style="color:#6f6f6f;font-size:12px;word-break:break-all">If the button doesn't work, paste this link into your browser:<br>${url}</p>`;
}

function emailCc(to, cc) {
  const address = String(cc || "").trim();
  return address && address.toLowerCase() !== String(to || "").trim().toLowerCase()
    ? { cc: address }
    : {};
}

// An invoice sent to the recipient (registered or not).
export async function sendInvoiceEmail(to, { cc, senderName, number, amount, note, dueDate, viewUrl, hasAccount }) {
  const safeSender = (senderName || "A DabzAudio artist").toString();
  const subject = `${safeSender} sent you an invoice (${number}) — ${amount}`;
  const due = dueDate ? `<p style="color:#9b9b9b;line-height:1.5">Due by <b style="color:#fff">${dueDate}</b>.</p>` : "";
  const noteHtml = note ? `<p style="color:#9b9b9b;line-height:1.5">“${note}”</p>` : "";
  const join = hasAccount
    ? ""
    : `<p style="color:#6f6f6f;font-size:12px;border-top:1px solid #272727;padding-top:14px;margin-top:18px">Invoicing powered by DabzAudio — the songwriting studio where artists write, collaborate and get paid. <a href="${APP_BASE_URL}/" style="color:#ff7a00">Create a free account</a>.</p>`;
  const html = shell(`
    <h2 style="color:#fff;margin:0 0 12px">You've received an invoice</h2>
    <p style="color:#9b9b9b;line-height:1.5">${safeSender} sent you invoice <b style="color:#fff">${number}</b> for <b style="color:#fff">${amount}</b> via DabzAudio.</p>
    ${due}
    ${noteHtml}
    <p style="color:#9b9b9b;line-height:1.5">Open it to pay securely by card, or upload proof if you've paid another way.</p>
    ${ctaButton(viewUrl, "View & pay invoice")}
    ${join}`);
  if (!resend) {
    console.log(`[email disabled] Invoice ${number} for ${to}: ${viewUrl}`);
    return { sent: false };
  }
  await resend.emails.send({ from: FROM, to, ...emailCc(to, cc), subject, html });
  return { sent: true };
}

// Notify an artist they've received a gift — clearly naming who sent it.
export async function sendGiftReceivedEmail(to, { fromName, amount, net, message, lyricTitle, openUrl }) {
  if (!to) return { sent: false };
  const who = (fromName || "Someone").toString();
  const subject = `${who} sent you a gift — ${amount}`;
  const forLyric = lyricTitle ? ` for your lyric “${lyricTitle}”` : "";
  const noteHtml = message ? `<p style="color:#9b9b9b;line-height:1.5">“${message}”</p>` : "";
  const netHtml = net
    ? `<p style="color:#9b9b9b;line-height:1.5">You'll receive <b style="color:#fff">${net}</b> after the DabzAudio fee — it settles to your linked bank via the payment provider.</p>`
    : "";
  const html = shell(`
    <h2 style="color:#fff;margin:0 0 12px">You got gifted 🎁</h2>
    <p style="color:#9b9b9b;line-height:1.5"><b style="color:#fff">${who}</b> sent you a gift of <b style="color:#fff">${amount}</b>${forLyric} on DabzAudio.</p>
    ${noteHtml}
    ${netHtml}
    ${openUrl ? ctaButton(openUrl, "Open your Lyric Book") : ""}`);
  if (!resend) {
    console.log(`[email disabled] Gift received for ${to}: ${amount} from ${who}`);
    return { sent: false };
  }
  await resend.emails.send({ from: FROM, to, subject, html });
  return { sent: true };
}

// Send the payer a receipt once their invoice is honored, with a PDF download
// link (works even if they don't have a DabzAudio account).
export async function sendInvoiceReceiptEmail(to, { cc, number, fromName, amount, downloadUrl, hasAccount }) {
  if (!to) return { sent: false };
  const safeSender = (fromName || "A DabzAudio artist").toString();
  const subject = `Receipt for invoice ${number} — ${amount}`;
  const join = hasAccount
    ? ""
    : `<p style="color:#6f6f6f;font-size:12px;border-top:1px solid #272727;padding-top:14px;margin-top:18px">Invoicing powered by DabzAudio. <a href="${APP_BASE_URL}/" style="color:#ff7a00">Create a free account</a> to keep all your invoices in one place.</p>`;
  const html = shell(`
    <h2 style="color:#fff;margin:0 0 12px">Payment confirmed — here's your receipt</h2>
    <p style="color:#9b9b9b;line-height:1.5">Invoice <b style="color:#fff">${number}</b> from ${safeSender} for <b style="color:#fff">${amount}</b> has been marked as paid.</p>
    <p style="color:#9b9b9b;line-height:1.5">Download a PDF copy for your records:</p>
    ${ctaButton(downloadUrl, "Download PDF receipt")}
    ${join}`);
  if (!resend) {
    console.log(`[email disabled] Invoice receipt ${number} for ${to}: ${downloadUrl}`);
    return { sent: false };
  }
  await resend.emails.send({ from: FROM, to, ...emailCc(to, cc), subject, html });
  return { sent: true };
}

// Notify the sender their invoice was honored (paid online).
export async function sendInvoiceHonoredEmail(to, { cc, senderName, number, payer, amount, method }) {
  if (!to) return { sent: false };
  const subject = `Invoice ${number} was paid — ${amount}`;
  const html = shell(`
    <h2 style="color:#fff;margin:0 0 12px">Your invoice was honored 🎉</h2>
    <p style="color:#9b9b9b;line-height:1.5">Hi ${senderName || "there"}, ${payer} honored invoice <b style="color:#fff">${number}</b> for <b style="color:#fff">${amount}</b> (${method}).</p>
    <p style="color:#9b9b9b;line-height:1.5">The funds are on their way to your connected account and will settle to your bank via Stripe.</p>`);
  if (!resend) {
    console.log(`[email disabled] Invoice honored ${number} for ${to}`);
    return { sent: false };
  }
  await resend.emails.send({ from: FROM, to, ...emailCc(to, cc), subject, html });
  return { sent: true };
}

// Notify the sender that the recipient uploaded proof of payment (needs review).
export async function sendInvoiceProofEmail(to, { cc, senderName, number, payer, amount, openUrl }) {
  if (!to) return { sent: false };
  const subject = `Proof of payment uploaded for invoice ${number}`;
  const html = shell(`
    <h2 style="color:#fff;margin:0 0 12px">Proof of payment received</h2>
    <p style="color:#9b9b9b;line-height:1.5">Hi ${senderName || "there"}, ${payer} uploaded proof they've paid invoice <b style="color:#fff">${number}</b> (${amount}).</p>
    <p style="color:#9b9b9b;line-height:1.5">Review the proof in your Invoices panel and confirm to mark it honored.</p>
    ${ctaButton(openUrl, "Review & confirm")}`);
  if (!resend) {
    console.log(`[email disabled] Invoice proof ${number} for ${to}: ${openUrl}`);
    return { sent: false };
  }
  await resend.emails.send({ from: FROM, to, ...emailCc(to, cc), subject, html });
  return { sent: true };
}

function escHtml(s) {
  return String(s == null ? "" : s)
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

export async function sendContractInvite(to, { songTitle, artistName, signUrl }) {
  if (!to) return { sent: false };
  const song = escHtml(songTitle || "a song");
  const artist = escHtml(artistName || "A DabzAudio artist");
  const subject = `Sign the Split Sheet for "${song}"`;
  const html = shell(`
    <h2 style="color:#fff;margin:0 0 12px">Split Sheet ready for signature</h2>
    <p style="color:#9b9b9b;line-height:1.5">${artist} sent you a Split Sheet for <b style="color:#fff">${song}</b>, recording the contributors and ownership percentages.</p>
    <p style="color:#9b9b9b;line-height:1.5">Review and sign it below. Once all listed contributors have signed, everyone will receive a completed copy.</p>
    ${ctaButton(signUrl, "Review & sign Split Sheet")}`);
  if (!resend) {
    console.log(`[email disabled] Contract invite for ${to}: ${signUrl}`);
    return { sent: false };
  }
  await resend.emails.send({ from: FROM, to, subject, html });
  return { sent: true };
}

export async function sendContractCompleted(to, { songTitle, artistName, contractHtml, downloadUrl }) {
  if (!to) return { sent: false };
  const song = escHtml(songTitle || "a song");
  const artist = escHtml(artistName || "A DabzAudio artist");
  const subject = `Split Sheet signed for "${song}"`;
  const html = shell(`
    <h2 style="color:#fff;margin:0 0 12px">All signers have signed</h2>
    <p style="color:#9b9b9b;line-height:1.5">The Split Sheet for <b style="color:#fff">${song}</b> by ${artist} is now fully signed. Here is the completed contributor and ownership record:</p>
    <div style="background:#0f0f0f;border:1px solid #272727;border-radius:10px;padding:16px;margin-top:14px;font-size:13px;line-height:1.6;color:#eaeaea">${contractHtml}</div>
    ${downloadUrl ? `<p style="margin-top:18px">${ctaButton(downloadUrl, "Download completed PDF")}</p>` : ""}`);
  if (!resend) {
    console.log(`[email disabled] Contract completed for ${to}: ${song}`);
    return { sent: false };
  }
  await resend.emails.send({ from: FROM, to, subject, html });
  return { sent: true };
}

function escapeHtml(value) {
  return String(value ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]);
}

export async function sendNewLoginAlert(to, { ip, userAgent, happenedAt }) {
  const subject = "New sign-in to your DabzAudio Lyric Book";
  const html = shell(`
    <h2 style="color:#fff;margin:0 0 12px">New sign-in detected</h2>
    <p style="color:#9b9b9b;line-height:1.5">A sign-in to your Lyric Book account was detected from a new device or network.</p>
    <p style="color:#9b9b9b;line-height:1.7"><b style="color:#fff">Time:</b> ${escapeHtml(happenedAt)}<br>
    <b style="color:#fff">IP address:</b> ${escapeHtml(ip)}<br>
    <b style="color:#fff">Browser:</b> ${escapeHtml(userAgent)}</p>
    <p style="color:#9b9b9b;line-height:1.5">If this wasn't you, reset your password and review your account security.</p>`);
  if (!resend) {
    console.log(`[email disabled] New sign-in alert for ${to}`);
    return { sent: false };
  }
  await resend.emails.send({ from: FROM, to, subject, html });
  return { sent: true };
}

// A file transfer sent to a creative (registered or not).
export async function sendTransferEmail(to, { senderName, message, fileCount, totalLabel, expiresLabel, downloadUrl }) {
  const name = escapeHtml(senderName || "A DabzAudio creative");
  const subject = `${senderName || "A DabzAudio creative"} sent you ${fileCount === 1 ? "a file" : fileCount + " files"}`;
  const note = message ? `<p style="color:#eaeaea;line-height:1.5;border-left:3px solid #ff7a00;padding-left:12px">${escapeHtml(message)}</p>` : "";
  const html = shell(`
      <h2 style="color:#fff;margin:0 0 12px">You've received a transfer</h2>
      <p style="color:#9b9b9b;line-height:1.5">${name} sent you ${fileCount} ${fileCount === 1 ? "file" : "files"} (${escapeHtml(totalLabel)}) with DabzAudio Transfer files. No account needed to download. The download link expires on ${escapeHtml(expiresLabel)}, four days after the transfer is ready.</p>
      ${note}
      ${ctaButton(downloadUrl, "Download files")}`);
  if (!resend) {
    console.warn("Transfer email not sent: configure RESEND_API_KEY to enable email delivery.");
    return { sent: false };
  }
  const { error } = await resend.emails.send({ from: FROM, to, subject, html });
  if (error) throw new Error(`Transfer email failed: ${error.message || "Resend rejected the message."}`);
  return { sent: true };
}

// Tells the sender their transfer was downloaded.
export async function sendTransferDownloaded(to, { fileName, count, manageUrl }) {
  const subject = "Your transfer was downloaded";
  const html = shell(`
      <h2 style="color:#fff;margin:0 0 12px">Your transfer was downloaded</h2>
      <p style="color:#9b9b9b;line-height:1.5">“${escapeHtml(fileName)}” was just downloaded. This transfer has now been downloaded ${count} ${count === 1 ? "time" : "times"}.</p>
      ${ctaButton(manageUrl, "View my transfers")}`);
  if (!resend) {
    console.log(`[email disabled] Transfer download notice for ${to}: ${fileName}`);
    return { sent: false };
  }
  await resend.emails.send({ from: FROM, to, subject, html });
  return { sent: true };
}
