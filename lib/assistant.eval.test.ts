import test from "node:test";
import assert from "node:assert/strict";
import { answerKnowledgeQuestion } from "./knowledge";
import { menuItems, restaurants, deliveryRules } from "./data";
import { searchMenu } from "./menu";
import { processMessage } from "./assistant";

test("restaurant list questions return all real restaurants", () => {
  const answer = answerKnowledgeQuestion("Какие рестораны есть в MK Family?");
  assert.ok(answer);
  for (const restaurant of restaurants) assert.ok(answer.includes(restaurant.name));
  assert.equal((answer.match(/^\d+\./gm) ?? []).length, 8);
});

test("restaurant location and hours answers come from the source data", () => {
  for (const restaurant of restaurants) {
    const address = answerKnowledgeQuestion("Где находится " + restaurant.name + "?");
    const hours = answerKnowledgeQuestion("До скольки работает " + restaurant.name + "?");
    assert.ok(address);
    assert.ok(hours);
    for (const branch of restaurant.branches) {
      assert.ok(address.includes(branch.address));
      assert.ok(hours.includes(branch.opens + "–" + branch.closes));
    }
  }
});

test("delivery answers use exact source thresholds", () => {
  const answer = answerKnowledgeQuestion("Сколько стоит доставка и когда она бесплатная?");
  assert.ok(answer);
  assert.ok(answer.includes(deliveryRules.courier_from_kzt.toLocaleString("ru-RU")));
  assert.ok(answer.includes(deliveryRules.free_from_city_kzt.toLocaleString("ru-RU")));
  assert.ok(answer.includes(deliveryRules.free_from_suburb_kzt.toLocaleString("ru-RU")));
});

test("new dish request clears old cuisine and restaurant filters", async () => {
  const first = await processMessage(
    "Хочу что-нибудь азиатское, нас двое, до 7000 тенге",
    null,
    { localOnly: true }
  );
  assert.ok(first.recommendations.length > 0);
  assert.ok(first.recommendations.every((item) => item.restaurant === "Wok Point"));

  const second = await processMessage(
    "Нас 5 человек, хотим бешбармак",
    first.session,
    { localOnly: true }
  );
  assert.ok(second.recommendations.length > 0);
  assert.ok(second.recommendations.every((item) => item.restaurant !== "Wok Point"));
  assert.ok(second.recommendations.every((item) => /бешбармак/i.test(item.name)));
  const exactMatches = menuItems.filter((item) => /бешбармак/i.test(item.name));
  assert.ok(exactMatches.some((item) => item.restaurant === "AFSONA"));
  assert.ok(exactMatches.some((item) => item.restaurant === "Afsona Family"));
  assert.ok(exactMatches.some((item) => item.restaurant === "Sarqyt"));
});

test("short follow-up keeps the current restaurant and applies spice filter", async () => {
  const first = await processMessage("Хочу что-нибудь азиатское, нас двое", null, { localOnly: true });
  const second = await processMessage("А без острого?", first.session, { localOnly: true });
  assert.ok(second.recommendations.length > 0);
  assert.ok(second.recommendations.every((item) => item.restaurant === "Wok Point"));
  assert.ok(second.recommendations.every((item) => item.spiciness === "неострое"));
});

test("specific dish names search across every restaurant instead of forcing the cuisine default", async () => {
  const result = await processMessage("Хочу бешбармак", null, { localOnly: true });
  const matches = menuItems.filter((item) => /бешбармак/i.test(item.name));
  assert.ok(result.recommendations.length > 0);
  assert.ok(result.recommendations.every((item) => /бешбармак/i.test(item.name)));
  assert.ok(result.recommendations.every((item) => matches.some((source) => source.id === item.id)));
  assert.ok(matches.some((item) => item.restaurant === "AFSONA"));
  assert.ok(matches.some((item) => item.restaurant === "Afsona Family"));
  assert.ok(matches.some((item) => item.restaurant === "Sarqyt"));
});

test("a missing menu match never leaks recommendations from another restaurant", async () => {
  const result = await processMessage("Покажи блюдо qwertyxyz в Wok Point", null, { localOnly: true });
  assert.ok(result.recommendations.length > 0);
  assert.ok(result.recommendations.every((item) => item.restaurant === "Wok Point"));
  assert.match(result.reply, /не нашёл|не буду/i);
  for (const item of result.recommendations) {
    assert.ok(menuItems.some((source) => source.id === item.id && source.price_kzt === item.price_kzt));
  }
});

test("all 763 catalog item names are searchable inside their source restaurant", () => {
  assert.equal(menuItems.length, 763);
  for (const item of menuItems) {
    const result = searchMenu({ query: item.name, restaurant: item.restaurant });
    assert.ok(result.some((candidate) => candidate.id === item.id), "Missing searchable item: " + item.id + " " + item.name);
  }
});

test("1000 natural-language prompt variants return only real, correctly scoped catalog entries", async () => {
  const forms = [
    "Покажи %s в ресторане %s",
    "Хочу %s из %s",
    "Найди %s в %s",
    "Мне нужно %s, ресторан %s",
    "Подбери %s, пожалуйста, в %s"
  ];
  const sample = menuItems.slice(0, 200);
  let count = 0;
  for (const item of sample) {
    for (const form of forms) {
      const prompt = form.replace("%s", item.name).replace("%s", item.restaurant);
      const result = await processMessage(prompt, null, { localOnly: true });
      assert.ok(result.recommendations.length > 0, "No result for prompt: " + prompt);
      assert.ok(
        result.recommendations.every((candidate) => candidate.restaurant === item.restaurant),
        "Restaurant scope leaked for prompt: " + prompt
      );
      for (const candidate of result.recommendations) {
        const source = menuItems.find((entry) => entry.id === candidate.id);
        assert.ok(source, "Invented menu ID: " + candidate.id);
        assert.equal(candidate.price_kzt, source.price_kzt);
        assert.equal(candidate.name, source.name);
      }
      count += 1;
    }
  }
  assert.equal(count, 1000);
});

test("all recommendation IDs and prices always belong to the source catalog", async () => {
  const prompts = [
    "Хочу что-нибудь азиатское",
    "Нас пятеро, хотим бешбармак",
    "Покажи плов",
    "Нужен донер",
    "Подбери неострое",
    "Кофе и десерт",
    "Хочу выпечку",
    "Нужна восточная кухня",
    "Бюджет 5000 тенге на двоих"
  ];
  for (const prompt of prompts) {
    const result = await processMessage(prompt, null, { localOnly: true });
    for (const item of result.recommendations) {
      const source = menuItems.find((entry) => entry.id === item.id);
      assert.ok(source, "Unknown recommendation ID for " + prompt);
      assert.equal(item.price_kzt, source.price_kzt);
      assert.equal(item.restaurant, source.restaurant);
    }
  }
});
