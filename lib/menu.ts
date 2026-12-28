import { menuItems, restaurants } from "./data";
import { normalizeText, tokenize } from "./normalize";
import type { MenuItem, Restaurant, SpicyPreference } from "./types";

export interface MenuFilters {
  query?: string; restaurant?: string; category?: string; minPrice?: number; maxPrice?: number;
  spicy?: SpicyPreference; sort?: "relevance" | "price_asc" | "price_desc" | "name";
}
function itemSearchText(item: MenuItem): string {
  return normalizeText([item.name,item.category,item.restaurant,item.composition,item.description,item.main_protein_auto].filter(Boolean).join(" "));
}
export function getRestaurants(): Restaurant[] { return restaurants; }
export function getRestaurant(name: string | null | undefined): Restaurant | undefined {
  if (!name) return undefined;
  const target = normalizeText(name);
  return restaurants.find((restaurant) => normalizeText(restaurant.name) === target);
}
export function getMenuItemById(id: string): MenuItem | undefined {
  return menuItems.find((item) => item.id === id);
}
export function searchMenu(filters: MenuFilters = {}): MenuItem[] {
  let result = [...menuItems];
  if (filters.restaurant) {
    const target = normalizeText(filters.restaurant);
    result = result.filter((item) => normalizeText(item.restaurant) === target);
  }
  if (filters.category) {
    const target = normalizeText(filters.category);
    result = result.filter((item) => normalizeText(item.category) === target);
  }
  if (Number.isFinite(filters.minPrice)) result = result.filter((item) => item.price_kzt >= Number(filters.minPrice));
  if (Number.isFinite(filters.maxPrice)) result = result.filter((item) => item.price_kzt <= Number(filters.maxPrice));
  if (filters.spicy === "not_spicy") result = result.filter((item) => normalizeText(item.spiciness) === normalizeText("неострое"));
  if (filters.spicy === "spicy") result = result.filter((item) => normalizeText(item.spiciness) === normalizeText("острое"));
  const tokens = tokenize(filters.query ?? "");
  if (tokens.length) {
    const scored = result.map((item) => {
      const text = itemSearchText(item);
      const name = normalizeText(item.name);
      let score = 0;
      for (const token of tokens) {
        if (name.includes(token)) score += 5;
        else if (text.includes(token)) score += 2;
      }
      return { item, score };
    }).filter((entry) => entry.score > 0);
    scored.sort((a,b) => b.score-a.score || a.item.price_kzt-b.item.price_kzt);
    result = scored.map((entry) => entry.item);
  }
  if (filters.sort === "price_asc") result.sort((a,b) => a.price_kzt-b.price_kzt);
  if (filters.sort === "price_desc") result.sort((a,b) => b.price_kzt-a.price_kzt);
  if (filters.sort === "name") result.sort((a,b) => a.name.localeCompare(b.name,"ru"));
  return result;
}
export function getMenuCategories(): string[] {
  return [...new Set(menuItems.map((item) => item.category))].sort((a,b) => a.localeCompare(b,"ru"));
}
export function searchRestaurants(query: string): Restaurant[] {
  const tokens = tokenize(query);
  if (!tokens.length) return restaurants;
  return restaurants.filter((restaurant) => {
    const text = normalizeText(restaurant.name + " " + restaurant.cuisine);
    return tokens.every((token) => text.includes(token));
  });
}
