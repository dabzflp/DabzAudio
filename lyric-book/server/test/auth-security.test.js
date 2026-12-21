import assert from "node:assert/strict";
import test from "node:test";

process.env.JWT_SECRET = "auth-security-test-key-that-is-long-enough";
process.env.MFA_ENCRYPTION_KEY = "a".repeat(64);
const security = await import("../auth-security.js");
const auth = await import("../auth.js");
const { pool } = await import("../db.js");

test("validates RFC 6238 TOTP codes within the configured clock window", () => {
  const secret = "GEZDGNBVGY3TQOJQGEZDGNBVGY3TQOJQ";
  assert.equal(security.matchingTotpStep(secret, "287082", 59000), 1);
  assert.equal(security.matchingTotpStep(secret, "000000", 59000), null);
});

test("encrypts TOTP secrets and recovery codes are normalized before hashing", () => {
  const secret = security.newTotpSecret();
  const encrypted = security.encryptTotpSecret(secret);
  assert.notEqual(encrypted.secret_ciphertext.toString("utf8"), secret);
  assert.equal(security.decryptTotpSecret(encrypted), secret);

  const [code] = security.newRecoveryCodes();
  assert.equal(security.hashRecoveryCode(code), security.hashRecoveryCode(code.toLowerCase()));
  assert.equal(security.hashRecoveryCode("not a recovery code"), "");
});

test("signed sessions carry an auth version for password-reset revocation", () => {
  const token = auth.signToken({ id: 7, email: "artist@example.com", auth_version: 3 });
  assert.equal(auth.verifyToken(token).av, 3);
  const clearOpts = auth.clearCookieOptions();
  assert.equal("maxAge" in clearOpts, false);
  assert.equal("expires" in clearOpts, false);
});

test("Creator Access admin endpoints authenticate users without requiring paid access", async () => {
  const originalQuery = pool.query;
  pool.query = async () => ({
    rows: [{
      country_code: null,
      billing_exempt: false,
      unlimited_access: false,
      auth_version: 0,
      status: null,
      trial_ends_at: null,
      current_period_end: null
    }]
  });

  try {
    for (const [path, method] of [
      ["/api/admin/creator-access/status", "GET"],
      ["/api/admin/creator-access/campaigns", "POST"],
      ["/api/admin/creator-access/campaigns/42/progress", "GET"],
      ["/api/admin/creator-access/invites", "POST"],
      ["/api/admin/creator-access/activity", "GET"],
      ["/api/admin/creator-access/analytics", "GET"],
      ["/api/admin/creator-access/marketing/summary", "GET"],
      ["/api/admin/creator-access/marketing/sends", "POST"],
      ["/api/admin/creator-access/marketing/campaigns", "POST"],
      ["/api/admin/creator-access/marketing/campaigns/42/progress", "GET"]
    ]) {
      const token = auth.signToken({ id: 7, email: "admin@example.com" });
      let nextCalled = false;
      const response = {
        statusCode: 200,
        status(code) { this.statusCode = code; return this; },
        json() { return this; },
        clearCookie() {}
      };

      await auth.requireAuth({
        headers: { authorization: `Bearer ${token}` },
        method,
        path
      }, response, () => { nextCalled = true; });

      assert.equal(nextCalled, true);
    }

    const token = auth.signToken({ id: 7, email: "admin@example.com" });
    const response = {
      statusCode: 200,
      status(code) { this.statusCode = code; return this; },
      json() { return this; },
      clearCookie() {}
    };
    await auth.requireAuth({
      headers: { authorization: `Bearer ${token}` },
      method: "GET",
      path: "/api/lyrics"
    }, response, () => {});
    assert.equal(response.statusCode, 428);
  } finally {
    pool.query = originalQuery;
  }
});
