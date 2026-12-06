import test from "node:test";
import assert from "node:assert/strict";
import { subscriptionHasAccess } from "../subscriptions.js";

test("grandfathered and unlimited accounts retain Lyric Book access", () => {
  assert.equal(subscriptionHasAccess({ billing_exempt: true, status: "canceled" }), true);
  assert.equal(subscriptionHasAccess({ unlimited_access: true }), true);
});

test("monthly AI allowance follows membership access, not a legacy subscription tier", () => {
  assert.equal(subscriptionHasAccess({ tier: "standard", status: "active" }), true);
  assert.equal(subscriptionHasAccess({ tier: "pro", status: "active" }), true);
  assert.equal(subscriptionHasAccess({ tier: "pro", status: "canceled" }), false);
  assert.equal(subscriptionHasAccess({ status: "active", current_period_end: new Date(Date.now() - 1000) }), false);
  assert.equal(subscriptionHasAccess({ status: "trialing", trial_ends_at: new Date(Date.now() + 86400000) }), true);
  assert.equal(subscriptionHasAccess({ status: "trialing", trial_ends_at: new Date(Date.now() - 1000) }), false);
});
