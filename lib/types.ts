export type Language = "ru" | "kk" | "mixed";
export type SpicyPreference = "any" | "not_spicy" | "spicy";
export type Fulfillment = "delivery" | "pickup";
export type DeliveryArea = "city" | "suburb";
export type PaymentMethod = "cash" | "card" | "simulated";

export interface Branch { address: string; opens: string; closes: string; }
export interface Restaurant {
  name: string; cuisine: string; branches: Branch[]; hours_source: string; positions: number; source_url: string;
}
export interface MenuItem {
  id: string; restaurant: string; category: string; name: string; price_kzt: number;
  old_price_kzt: number | string | null; portion: string; weight_g: number | null; volume_ml: number | null;
  composition: string; spicy: string; main_protein_auto: string; source_url: string;
  spiciness: "острое" | "неострое" | string; spiciness_note: string; description: string;
}
export interface MenuDatabase {
  updated: string; currency: "KZT"; notes: string[];
  delivery: {
    hours: string; opens: string; closes: string; courier_from_kzt: number;
    free_from_city_kzt: number; free_from_suburb_kzt: number; suburb: string[];
    min_minutes: number; pickup: boolean; final_price: string;
  };
  restaurants: Restaurant[]; menu: MenuItem[];
}
export interface ExtractedIntent {
  language: Language; cuisine: string | null; restaurant: string | null; query: string | null;
  people_count: number | null; budget_kzt: number | null; spicy_preference: SpicyPreference | null;
  order_intent: "recommendation" | "order" | "unknown";
}
export interface CartEntry { id: string; quantity: number; }
export type ChatOrderStage = "select_items" | "fulfillment" | "branch" | "area" | "address" | "time" | "time_confirmation" | "payment" | "confirmation";
export interface ChatOrderDraft {
  stage: ChatOrderStage;
  fulfillment: Fulfillment | null;
  deliveryArea: DeliveryArea | null;
  address: string | null;
  requestedAt: string | null;
  suggestedAt: string | null;
  paymentMethod: PaymentMethod | null;
  branchByRestaurant: Record<string, string>;
}

export interface ChatSession {
  id: string; language: Language; cuisine: string | null; restaurant: string | null; query: string | null;
  peopleCount: number | null; budgetKzt: number | null; budgetPreferenceAsked: boolean; spicyPreference: SpicyPreference;
  cart: CartEntry[]; upsellDeclined: boolean; pendingUpsellId: string | null; orderDraft: ChatOrderDraft | null; lastRecommendationIds: string[]; updatedAt: string;
}
export interface RecommendationResult {
  items: MenuItem[]; subtotalKzt: number; budgetKzt: number | null; budgetExceeded: boolean; note: string | null;
}
export interface DeliveryQuote {
  feeKzt: number | null; feeFromKzt: number; label: string; free: boolean; requiresOperatorConfirmation: boolean;
}
export interface OrderLine {
  id: string; name: string; restaurant: string; category: string;
  unitPriceKzt: number; quantity: number; lineTotalKzt: number;
}
export interface StoredOrder {
  id: string; createdAt: string; status: "Ожидает подтверждения оператора";
  lines: OrderLine[];
  restaurantSubtotals: Array<{ restaurant: string; subtotalKzt: number; delivery: DeliveryQuote; branchAddress: string; readyAt: string }>;
  fulfillment: Fulfillment; deliveryArea: DeliveryArea; address: string | null; paymentMethod: PaymentMethod;
  itemsSubtotalKzt: number; deliveryFromKzt: number; preliminaryTotalFromKzt: number; note: string;
}
