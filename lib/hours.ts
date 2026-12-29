import type { Branch, Fulfillment, Restaurant } from "./types";
import { deliveryRules } from "./data";

const AKTOBE_OFFSET_MINUTES = 5 * 60;
export function aktobeParts(date: Date): { day: number; hour: number; minute: number } {
  const local = new Date(date.getTime() + AKTOBE_OFFSET_MINUTES * 60_000);
  return { day: local.getUTCDay(), hour: local.getUTCHours(), minute: local.getUTCMinutes() };
}
export function parseClock(value: string): number {
  const [hours, minutes] = value.split(":").map(Number);
  if (!Number.isFinite(hours) || !Number.isFinite(minutes)) return 0;
  return hours * 60 + minutes;
}
export function isOpenByHours(opens: string, closes: string, date: Date): boolean {
  const { hour, minute } = aktobeParts(date);
  const current = hour * 60 + minute;
  const start = parseClock(opens);
  const end = parseClock(closes);
  if (end > start) return current >= start && current < end;
  return current >= start || current < end;
}
export function isRestaurantOpen(
  restaurant: Restaurant, branch: Branch | undefined, date: Date = new Date(),
  fulfillment: Fulfillment = "pickup"
): boolean {
  if (!branch || !restaurant.branches.some((candidate) => candidate.address === branch.address)) return false;
  if (!isOpenByHours(branch.opens, branch.closes, date)) return false;
  if (fulfillment === "delivery") return isOpenByHours(deliveryRules.opens, deliveryRules.closes, date);
  return true;
}
export function getEarliestAvailableTime(
  restaurant: Restaurant, branch: Branch | undefined, from: Date = new Date(),
  fulfillment: Fulfillment = "delivery"
): Date | null {
  if (!branch) return null;
  const step = 5 * 60_000;
  const firstAllowed = Math.ceil((from.getTime() + deliveryRules.min_minutes * 60_000) / step) * step;
  for (let timestamp = firstAllowed; timestamp <= firstAllowed + 72 * 60 * 60_000; timestamp += step) {
    const candidate = new Date(timestamp);
    if (isRestaurantOpen(restaurant, branch, candidate, fulfillment)) return candidate;
  }
  return null;
}
export function formatAktobeDate(date: Date): string {
  return new Intl.DateTimeFormat("ru-RU", {
    timeZone:"Asia/Aqtobe", day:"2-digit", month:"2-digit", hour:"2-digit", minute:"2-digit", hourCycle:"h23"
  }).format(date);
}
