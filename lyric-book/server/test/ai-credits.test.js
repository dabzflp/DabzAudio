import test from "node:test";
import assert from "node:assert/strict";
import { pricingCatalog } from "../credits.js";
import { runMeteredLyricAI } from "../ai.js";

test("pricing catalog includes Lyric Book AI actions on the shared standard credit plan", () => {
  const catalog = pricingCatalog();
  assert.deepEqual(catalog.costs.lyric_assistant, { standard: 1 });
  assert.deepEqual(catalog.costs.lyric_search, { standard: 1 });
  assert.deepEqual(catalog.costs.help_assistant, { standard: 1 });
  assert.deepEqual(catalog.costs.vocal_conversion, { standard: 3 });
  assert.deepEqual(catalog.costs.vocal_isolation, { standard: 3 });
  assert.deepEqual(Object.keys(catalog.costs), [
    "lyric_assistant",
    "lyric_search",
    "help_assistant",
    "vocal_conversion",
    "vocal_isolation"
  ]);
  assert.equal(catalog.lowThreshold, 20);
});

test("runMeteredLyricAI spends the duration-based vocal override without estimating token cost", async () => {
  const calls = [];
  const outcome = await runMeteredLyricAI({
    userId: 42,
    hasMonthlyAIAllowance: async () => true,
    action: "vocal_conversion",
    provider: "elevenlabs_voice_changer",
    inputChars: 80,
    creditCostOverride: 15,
    run: async (onUsage) => {
      onUsage({ input_tokens: 0, output_tokens: 0 });
      return { generation: { id: "1" } };
    },
    spendFn: async (_userId, _hasAllowance, cost) => {
      calls.push({ kind: "spend", cost });
      return { parts: { monthly: cost, purchased: 0 }, balance: { total: 105 } };
    },
    queryFn: async (_sql, params) => {
      calls.push({ kind: "query", params });
      return { rows: [] };
    }
  });

  assert.equal(outcome.credits, 15);
  assert.equal(calls[0].cost, 15);
  assert.equal(calls[1].params[1], "vocal_conversion");
  assert.equal(calls[1].params[4], 0);
  assert.equal(calls[1].params[5], 0);
  assert.equal(calls[1].params[6], 15);
  assert.equal(calls[1].params[7], 0);
});

test("runMeteredLyricAI deducts credits from global pool and logs usage on success", async () => {
  const calls = [];
  const spentBalance = { monthly: 119, purchased: 0, total: 119, allowance: 120 };
  const outcome = await runMeteredLyricAI({
    userId: 42,
    hasMonthlyAIAllowance: async () => true,
    action: "lyric_assistant",
    provider: "groq",
    inputChars: 80,
    run: async (onUsage) => {
      onUsage({ input_tokens: 50, output_tokens: 100 });
      return { suggestions: [{ text: "Line", reason: "Fit" }] };
    },
    spendFn: async (uid, hasMonthlyAllowance, cost, ref) => {
      calls.push({ kind: "spend", uid, hasMonthlyAllowance, cost, ref });
      return { parts: { monthly: 1, purchased: 0 }, balance: spentBalance };
    },
    refundFn: async () => {
      throw new Error("should not refund");
    },
    queryFn: async (sql, params) => {
      calls.push({ kind: "query", sql, params });
      return { rows: [] };
    }
  });

  assert.equal(outcome.insufficient, false);
  assert.equal(outcome.credits, 1);
  assert.deepEqual(outcome.balance, spentBalance);
  assert.equal(calls[0].kind, "spend");
  assert.equal(calls[0].hasMonthlyAllowance, true);
  assert.equal(calls[0].cost, 1);
  assert.equal(calls[1].kind, "query");
  assert.equal(calls[1].params[1], "lyric_assistant");
  assert.equal(calls[1].params[6], 1);
});

test("runMeteredLyricAI requires a membership when no purchased credits remain", async () => {
  const res = await runMeteredLyricAI({
    userId: 7,
    hasMonthlyAIAllowance: async () => false,
    action: "lyric_search",
    provider: "groq",
    run: async () => {
      throw new Error("model should not run when credits are insufficient");
    },
    spendFn: async () => {
      const err = new Error("Not enough credits.");
      err.code = "INSUFFICIENT";
      err.balance = { monthly: 0, purchased: 0, total: 0, allowance: 120 };
      throw err;
    }
  });

  assert.equal(res.insufficient, true);
  assert.equal(res.status, 402);
  assert.equal(res.body.code, "SUBSCRIPTION_REQUIRED");
  assert.equal(res.body.needed, 1);
});

test("runMeteredLyricAI returns 402 INSUFFICIENT_CREDITS for members at zero balance", async () => {
  const res = await runMeteredLyricAI({
    userId: 8,
    hasMonthlyAIAllowance: async () => true,
    action: "lyric_assistant",
    provider: "groq",
    run: async () => ({}),
    spendFn: async () => {
      const err = new Error("Not enough credits.");
      err.code = "INSUFFICIENT";
      err.balance = { monthly: 0, purchased: 0, total: 0, allowance: 120 };
      throw err;
    }
  });

  assert.equal(res.insufficient, true);
  assert.equal(res.status, 402);
  assert.equal(res.body.code, "INSUFFICIENT_CREDITS");
});

test("runMeteredLyricAI refunds credits and marks failure when the model call throws", async () => {
  const refunded = [];
  const logged = [];
  await assert.rejects(
    runMeteredLyricAI({
      userId: 9,
      hasMonthlyAIAllowance: async () => true,
      action: "lyric_assistant",
      provider: "groq",
      run: async () => {
        throw Object.assign(new Error("Service unavailable"), { status: 503 });

        test("runMeteredLyricAI marks a failed refund so callers can surface billing uncertainty", async () => {
          await assert.rejects(
            runMeteredLyricAI({
              userId: 10,
              hasMonthlyAIAllowance: async () => true,
              action: "vocal_conversion",
              provider: "elevenlabs_voice_changer",
              creditCostOverride: 5,
              run: async () => {
                throw Object.assign(new Error("Provider unavailable"), { code: "MUSIC_UPSTREAM" });
              },
              spendFn: async () => ({ parts: { monthly: 5, purchased: 0 }, balance: { total: 115 } }),
              refundFn: async () => { throw new Error("Database unavailable"); },
              queryFn: async () => ({ rows: [] })
            }),
            (error) => error.refundFailed === true && error.refunded !== true
          );
        });
      },
      spendFn: async () => ({
        parts: { monthly: 1, purchased: 0 },
        balance: { monthly: 119, purchased: 0, total: 119, allowance: 120 }
      }),
      refundFn: async (uid, hasMonthlyAllowance, parts, ref) => {
        refunded.push({ uid, hasMonthlyAllowance, parts, ref });
        return { monthly: 120, purchased: 0, total: 120, allowance: 120 };
      },
      queryFn: async (sql, params) => {
        logged.push({ sql, params });
        return { rows: [] };
      }
    }),
    (err) => err.status === 503 && err.refunded === true && err.balance.total === 120
  );

  assert.equal(refunded.length, 1);
  assert.deepEqual(refunded[0].parts, { monthly: 1, purchased: 0 });
  assert.equal(logged.length, 1);
  assert.match(logged[0].sql, /FALSE/);
});
