import test from "node:test";
import assert from "node:assert/strict";
import { buildSubscriptionPrices } from "../pricing.js";

test("Stripe prices preserve GBP value after FX conversion and round upward", () => {
  const rates = { USD: 1.3307, EUR: 1.1959, CAD: 1.8942, AUD: 1.94 };
  const prices = buildSubscriptionPrices(rates);

  assert.equal(prices.gbp.monthly, 500);
  assert.equal(prices.usd.monthly, 666);
  assert.equal(prices.usd.annual, prices.usd.monthly * 11);

  for (const [currency, rate] of Object.entries(rates)) {
    assert.ok(prices[currency.toLowerCase()].monthly / rate >= prices.gbp.monthly);
  }
});

test("fixed Nigerian prices remain available without FX rates", () => {
  const prices = buildSubscriptionPrices();
  assert.equal(prices.ngn.monthly, 200000);
  assert.equal(prices.gbp.annual, prices.gbp.monthly * 11);
  assert.equal(prices.usd, undefined);
});
