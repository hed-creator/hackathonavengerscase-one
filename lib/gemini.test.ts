import test from "node:test";
import assert from "node:assert/strict";
import { menuItems } from "./data";
import { processMessage } from "./assistant";

test("chat uses Gemini as the only response engine and validates returned menu IDs", async () => {
  const originalFetch = globalThis.fetch;
  const originalKey = process.env.GEMINI_API_KEY;
  const originalModel = process.env.GEMINI_MODEL;
  let calledUrl = "";
  let calledBody: Record<string, unknown> | undefined;

  process.env.GEMINI_API_KEY = "unit-test-only";
  process.env.GEMINI_MODEL = "gemini-3.8-flash";
  const validId = menuItems[0].id;

  globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
    calledUrl = String(input);
    calledBody = JSON.parse(String(init?.body)) as Record<string, unknown>;
    return new Response(JSON.stringify({
      candidates: [{
        content: {
          parts: [{
            text: JSON.stringify({
              reply: "Вот вариант из каталога.",
              recommendation_ids: [validId, "invented-id"],
              language: "ru",
              cuisine: null,
              restaurant: null,
              query: null,
              people_count: null,
              budget_kzt: null,
              spicy_preference: "any",
              upsell_declined: false
            })
          }]
        }
      }]
    }), { status: 200, headers: { "Content-Type": "application/json" } });
  }) as typeof fetch;

  try {
    const result = await processMessage("Подскажи что-нибудь из меню", null);
    assert.equal(result.aiProvider, "gemini");
    assert.equal(result.reply, "Вот вариант из каталога.");
    assert.deepEqual(result.recommendations.map((item) => item.id), [validId]);
    assert.match(calledUrl, /\/models\/gemini-3\.8-flash:generateContent$/);
    assert.ok(calledBody?.systemInstruction);
    assert.ok(calledBody?.contents);
    const generationConfig = calledBody?.generationConfig as Record<string, unknown>;
    assert.equal(generationConfig.responseMimeType, "application/json");
    assert.equal(generationConfig.responseSchema, undefined);
  } finally {
    globalThis.fetch = originalFetch;
    if (originalKey === undefined) delete process.env.GEMINI_API_KEY;
    else process.env.GEMINI_API_KEY = originalKey;
    if (originalModel === undefined) delete process.env.GEMINI_MODEL;
    else process.env.GEMINI_MODEL = originalModel;
  }
});

test("chat fails explicitly when Gemini key is missing instead of using local rules", async () => {
  const originalKey = process.env.GEMINI_API_KEY;
  delete process.env.GEMINI_API_KEY;
  try {
    await assert.rejects(
      () => processMessage("Какие рестораны есть?", null),
      /GEMINI_API_KEY/
    );
  } finally {
    if (originalKey === undefined) delete process.env.GEMINI_API_KEY;
    else process.env.GEMINI_API_KEY = originalKey;
  }
});


test("chat drops catalogue recommendations that exceed the extracted total budget", async () => {
  const originalFetch = globalThis.fetch;
  const originalKey = process.env.GEMINI_API_KEY;
  process.env.GEMINI_API_KEY = "unit-test-only";
  const first = menuItems[0];
  const second = menuItems.find((item) => item.restaurant === first.restaurant && item.id !== first.id);
  assert.ok(second);
  globalThis.fetch = (async () => new Response(JSON.stringify({
    candidates: [{ content: { parts: [{ text: JSON.stringify({
      reply: "Проверяю набор.",
      recommendation_ids: [first.id, second.id],
      upsell_id: null,
      language: "ru",
      restaurant: first.restaurant,
      budget_kzt: first.price_kzt + second.price_kzt - 1,
      spicy_preference: "any"
    }) }] } }]
  }), { status: 200, headers: { "Content-Type": "application/json" } })) as typeof fetch;
  try {
    const result = await processMessage("Нас двое, общий бюджет ограничен", null);
    assert.deepEqual(result.recommendations, []);
    assert.equal(result.upsell, null);
  } finally {
    globalThis.fetch = originalFetch;
    if (originalKey === undefined) delete process.env.GEMINI_API_KEY;
    else process.env.GEMINI_API_KEY = originalKey;
  }
});
