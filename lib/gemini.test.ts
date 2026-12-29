import test from "node:test";
import assert from "node:assert/strict";
import { extractIntent } from "./intent";

test("Gemini extraction uses the restored gemini-3.8-flash model and previous request settings", async () => {
  const originalFetch = globalThis.fetch;
  const originalKey = process.env.GEMINI_API_KEY;
  const originalModel = process.env.GEMINI_MODEL;
  let calledUrl = "";
  let calledHeaders: HeadersInit | undefined;
  let calledBody: Record<string, unknown> | undefined;

  process.env.GEMINI_API_KEY = "unit-test-only";
  process.env.GEMINI_MODEL = "gemini-deliberately-wrong";

  globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
    calledUrl = String(input);
    calledHeaders = init?.headers;
    calledBody = JSON.parse(String(init?.body)) as Record<string, unknown>;
    return new Response(JSON.stringify({
      candidates: [{
        content: {
          parts: [{
            text: JSON.stringify({
              language: "ru",
              cuisine: null,
              restaurant: null,
              query: null,
              people_count: null,
              budget_kzt: null,
              spicy_preference: null,
              order_intent: "unknown"
            })
          }]
        }
      }]
    }), { status: 200, headers: { "Content-Type": "application/json" } });
  }) as typeof fetch;

  try {
    const result = await extractIntent("Подскажи, что интересного есть в меню?");
    assert.equal(result.provider, "gemini");
    assert.match(calledUrl, /\/models\/gemini-3\.8-flash:generateContent$/);
    assert.doesNotMatch(calledUrl, /gemini-deliberately-wrong/);

    const headers = new Headers(calledHeaders);
    assert.equal(headers.get("x-goog-api-key"), "unit-test-only");

    const generationConfig = calledBody?.generationConfig as Record<string, unknown>;
    assert.equal(generationConfig.temperature, 0);
    assert.equal(generationConfig.maxOutputTokens, 512);
    assert.equal(generationConfig.responseMimeType, "application/json");
    assert.equal(generationConfig.thinkingConfig, undefined);
    assert.ok(generationConfig.responseSchema);
  } finally {
    globalThis.fetch = originalFetch;
    if (originalKey === undefined) delete process.env.GEMINI_API_KEY;
    else process.env.GEMINI_API_KEY = originalKey;
    if (originalModel === undefined) delete process.env.GEMINI_MODEL;
    else process.env.GEMINI_MODEL = originalModel;
  }
});
