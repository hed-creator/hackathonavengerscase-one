# QUATATHON 2026 — readiness matrix

This document maps the implementation and repeatable checks to the five evaluation groups. It deliberately distinguishes automated checks from integrations that require real third-party credentials.

## 1. Level 1 — core restaurant experience (30 points)

| Requirement | Implementation | Evidence / limitation |
|---|---|---|
| Choose among restaurants | Eight restaurants are listed from the source database; the menu can be scoped to a restaurant. | `lib/knowledge.ts`, `components/mk-family-app.tsx` |
| Budget-aware selection | Server code builds a bundle from catalog prices and reports when the cheapest item exceeds the budget. | `lib/recommendations.ts`, `lib/core.test.ts` |
| Opening hours | Branch opening intervals, including overnight schedules, are checked in Aktobe time (UTC+5). | `lib/hours.ts`, `lib/core.test.ts` |
| Delivery zone | City and suburb thresholds are calculated independently for each restaurant in a mixed basket. | `lib/pricing.ts`, `lib/core.test.ts` |
| Upsell | A same-restaurant add-on can be offered; the new total and any amount above budget are disclosed. It is never added without explicit consent. | `lib/recommendations.ts`, `lib/assistant.ts` |
| Order completion | Web flow supports catalog → basket → delivery/pickup → branch/time/payment simulation → server-side validation → pending operator request. | This is a demo request, not a POS order or payment. Chat does not yet collect every checkout field and submit the order end-to-end. |
| WhatsApp | Meta Cloud API webhook route supports verification, signature checking and text transport to the shared assistant core. | Not live-verified or activated; credentials, Meta callback subscription and a real test exchange are still required. |

## 2. Hidden tests — correctness and resilience (25 points)

Automated coverage includes:

- All 763 source catalog item names are searchable in their source restaurant.
- 1,000 natural-language prompt variants resolve to real catalog IDs, names, prices and the correct restaurant.
- Restaurant, cuisine and follow-up context handling.
- Unknown dish alternatives remain inside the explicitly requested restaurant; an unknown restaurant does not silently switch to another one.
- Prompt-injection attempts cannot change prices, create discounts or bypass policy.
- Allergy and dietary-restriction requests do not receive unsupported ingredient guarantees.
- Unrealistic budgets are explicitly reported as insufficient.
- Client-supplied unknown item IDs are rejected by order validation.
- A requested time only 10 minutes away is rejected by the server-side 60-minute minimum.
- City/suburb delivery thresholds and overnight opening hours are covered.

These are local deterministic/unit tests. They do not simulate every possible Gemini response or a live production order.

## 3. Bonus features (20 points)

The three bonus features selected for the presentation:

1. **Multilingual dialogue:** Russian, Kazakh, mixed-language and common Kazakh transliteration patterns.
2. **Responsible dietary handling:** the assistant explains when the source does not contain complete ingredients or verified allergen/dietary data and routes confirmation to an operator.
3. **Mixed-restaurant basket:** one basket can contain several restaurants; subtotals, delivery thresholds and preliminary delivery charges are calculated separately per restaurant.

No claim is made that the source catalog proves halal certification, vegan suitability, allergen absence, portion sufficiency or real-time availability.

## 4. Protection and presentation (15 points)

- Operator dashboard uses a password check and signed HttpOnly session cookie.
- Gemini and Meta credentials are server-side environment variables; never expose them through `NEXT_PUBLIC_*`.
- README includes local setup, environment variables, architecture, storage options and known limitations.
- `docs/architecture.md` documents the processing flow.
- `docs/demo-script.md` is designed for a presentation of no more than 3 minutes.
- The PDF/video deliverables must be recorded/exported by the team. Keep the PDF to 10 pages or fewer and the video to 3 minutes or fewer.

## 5. Dialogue quality and languages (10 points)

- Broad or underspecified selection requests trigger a clarification step for missing cuisine/dish, party size and budget; no recommendations are generated before those details are collected.
- Answers to pending clarifications are merged into the same request; new requests reset old parameters, while a short preference follow-up retains only a fresh (30-minute) context.
- Follow-up preferences such as “без острого” retain the active restaurant/cuisine context.
- New dish/cuisine topics clear stale restaurant filters and reset a declined upsell.
- Russian, Kazakh and mixed/transliterated inputs have deterministic regression coverage.

## Commands to reproduce the automated checks

```bash
npm install
npm run validate:data
npm run typecheck
npm test
npm run lint
npm run build
```

CI runs data validation, typecheck, tests, ESLint and production build on pushes and pull requests.

## External checks still required before claiming a fully live service

- Set a valid `GEMINI_API_KEY` in the deployment environment and test a real request. Unit tests mock the Gemini HTTP response; they do not prove the key is configured.
- Configure the Meta WhatsApp Cloud API test number, callback URL, webhook subscription, App Secret and access token; then run a real inbound/outbound conversation.
- Configure Supabase if persistent server-side sessions and orders are required on Vercel.
- Confirm the restaurant's real stock, current prices, delivery availability and exact ETA with the operator. Payment and POS integration are not implemented.
