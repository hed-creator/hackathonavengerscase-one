import test from "node:test";
import assert from "node:assert/strict";
import { menuItems, restaurants, deliveryRules } from "./data";
import { searchMenu } from "./menu";

test("source catalogue contains the expected restaurants and real menu entries", () => {
  assert.equal(restaurants.length, 8);
  assert.equal(menuItems.length, 763);
  assert.ok(menuItems.every((item) => item.id && item.name && item.restaurant && Number.isFinite(item.price_kzt)));
});

test("every source menu item is searchable inside its own restaurant", () => {
  for (const item of menuItems) {
    const result = searchMenu({ query: item.name, restaurant: item.restaurant });
    assert.ok(result.some((candidate) => candidate.id === item.id), "Missing searchable item: " + item.id);
  }
});

test("catalog search never changes source prices or IDs", () => {
  for (const restaurant of restaurants) {
    const results = searchMenu({ restaurant: restaurant.name });
    for (const item of results) {
      const source = menuItems.find((candidate) => candidate.id === item.id);
      assert.ok(source);
      assert.equal(item.price_kzt, source.price_kzt);
    }
  }
});

test("delivery thresholds are present in the verified source data", () => {
  assert.ok(deliveryRules.courier_from_kzt > 0);
  assert.ok(deliveryRules.free_from_city_kzt >= deliveryRules.courier_from_kzt);
  assert.ok(deliveryRules.free_from_suburb_kzt >= deliveryRules.free_from_city_kzt);
});
