import test from "node:test";
import assert from "node:assert/strict";
import { getAIProvider } from "../ai-provider.js";
import { createModel, runHelpAssistant } from "../ai-workflow.js";
import { creditCost } from "../pricing.js";
import { pricingCatalog } from "../credits.js";

test("provider selection is shared and restricted by environment", async () => {
  const saved = { ...process.env };
  try {
    delete process.env.LLM_PROVIDER;
    process.env.NODE_ENV = "development";
    assert.equal(getAIProvider(), "ollama");
    process.env.NODE_ENV = "production";
    assert.equal(getAIProvider(), "groq");
    process.env.LLM_PROVIDER = "ollama";
    assert.throws(getAIProvider, /Unsupported LLM_PROVIDER/);
    assert.equal(createModel("ollama"), null);
    process.env.LLM_PROVIDER = "google";
    assert.throws(getAIProvider, /Unsupported LLM_PROVIDER/);
    assert.equal(createModel("google"), null);
    process.env.LLM_PROVIDER = "groq";
    delete process.env.GROQ_API_KEY;
    assert.equal(createModel("groq"), null);
    await assert.rejects(runHelpAssistant({ question: "How do I use Lyric Book?" }), { status: 503 });
    process.env.GROQ_API_KEY = "test-key";
    assert.ok(createModel(getAIProvider()));
    process.env.NODE_ENV = "development";
    process.env.LLM_PROVIDER = "ollama";
    assert.ok(createModel(getAIProvider()));
  } finally {
    process.env = saved;
  }
});

test("only Lyric Book AI actions are offered", () => {
  const catalog = pricingCatalog();
  assert.deepEqual(Object.keys(catalog.models), ["standard"]);
  assert.deepEqual(Object.keys(catalog.costs), ["lyric_assistant", "lyric_search", "help_assistant"]);
  assert.equal(creditCost("unknown_action", "standard"), null);
  assert.equal(creditCost("toString", "standard"), null);
});
