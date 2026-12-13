import assert from "node:assert/strict";
import test from "node:test";

process.env.RESEND_API_KEY = "re_email_branding_test_key";

const requests = [];
const originalFetch = globalThis.fetch;
globalThis.fetch = async (url, options) => {
  requests.push({ url, options });
  return new Response(JSON.stringify({ id: `email-${requests.length}` }), {
    status: 200,
    headers: { "Content-Type": "application/json" }
  });
};

const { sendInvoiceEmail, sendPasswordReset, sendShareInvite } = await import("../email.js");

test.after(() => {
  globalThis.fetch = originalFetch;
});

test("uses the charcoal and orange equalizer mark across outgoing email layouts", async () => {
  await sendPasswordReset("artist@example.com", "https://dabzaudio.test/reset");
  await sendShareInvite("artist@example.com", {
    inviterName: "DabzAudio Artist",
    lyricTitle: "New song",
    acceptUrl: "https://dabzaudio.test/invite",
    hasAccount: true
  });
  await sendInvoiceEmail("artist@example.com", {
    senderName: "DabzAudio Artist",
    number: "INV-1",
    amount: "$10",
    viewUrl: "https://dabzaudio.test/invoice",
    hasAccount: true
  });

  const messages = requests.map(({ options }) => JSON.parse(options.body));
  assert.match(messages[0].html, /Reset your password/);
  assert.match(messages[1].html, /You've been invited to collaborate/);
  for (const { html } of messages) {
    assert.match(html, /border:1px solid #ff7a00/);
    assert.match(html, /height:18px/);
    assert.match(html, /role="presentation"/);
    assert.doesNotMatch(html, /display:flex/);
    assert.doesNotMatch(html, />DA<\/div>/);
  }
});
