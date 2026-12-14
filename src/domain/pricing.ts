/** Pure pricing rules for the Makkah-hotel price table (USD, cents allowed). */
import { round2 } from "./money";
export type RoomKind = "SINGLE" | "DOUBLE" | "TRIPLE" | "QUAD" | "QUINT" | "SEXT" | "SEPT";

export interface HotelPriceTable { prices: Partial<Record<RoomKind, number>>; noHousingPrice: number | null }

export interface PriceInput {
  table: HotelPriceTable | null; // the pilgrim's priced Makkah hotel on this trip
  roomType: RoomKind | null;
  noHousing: boolean;
  sarfByPilgrim: boolean; // air: تصريف المعتمر
  sarfAmount: number | null; // the trip's تصريف amount
  withFood?: boolean; // default true
  noFoodDiscount?: number | null; // the trip's optional amount taken off a pilgrim without food
  ageGroup?: AgeGroup; // default adult
  childPrice?: number | null; // the trip's optional PRICE of a child (طفل): replaces the hotel's room price
  infantPrice?: number | null; // the trip's optional PRICE of an infant (رضيع): replaces the hotel's room price
  installments?: boolean; // pays by installments (أقساط): his account with the office is zero
}
export type AgeGroup = "ADULT" | "CHILD" | "INFANT";
export const AGE_LABELS: Record<AgeGroup, string> = { ADULT: "بالغ", CHILD: "طفل", INFANT: "رضيع" };

interface TripDiscounts { noFoodDiscount: number | null; childPrice: number | null; infantPrice: number | null }
/** The price inputs that come from the booking and the trip (food, age group, installments, the trip's amounts): spread into computePrice. */
export function priceAdjust(b: { withFood: boolean; ageGroup: AgeGroup; installments?: boolean }, t: TripDiscounts) {
  return { withFood: b.withFood, noFoodDiscount: t.noFoodDiscount, ageGroup: b.ageGroup, childPrice: t.childPrice, infantPrice: t.infantPrice, installments: b.installments === true };
}
/** The trip as far as one hotel is concerned: a hotel exempt from the «بدون طعام» discount gets none (spread the result into priceAdjust / discountParts / totalDiscount). */
export function tripFor<T extends { noFoodDiscount: number | null }>(t: T, th: { noFoodExempt?: boolean } | null | undefined): T {
  return th?.noFoodExempt ? { ...t, noFoodDiscount: null } : t;
}
/** The trip's own price for this booking's age group (child / infant), or null when it has none (the hotel's room price applies). */
export function agePriceOf(ageGroup: AgeGroup | undefined, t: { childPrice?: number | null; infantPrice?: number | null }): number | null {
  const v = ageGroup === "INFANT" ? t.infantPrice : ageGroup === "CHILD" ? t.childPrice : null;
  return v != null && v >= 0 ? round2(v) : null;
}
/** What the trip takes off this booking's price, by reason: the «بدون طعام» amount (the child / infant price is a price, not a discount). */
export function discountParts(b: { withFood: boolean; ageGroup?: AgeGroup }, t: { noFoodDiscount: number | null }): { reason: string; amount: number }[] {
  return !b.withFood && (t.noFoodDiscount ?? 0) > 0 ? [{ reason: "بدون طعام", amount: round2(t.noFoodDiscount!) }] : [];
}
export const totalDiscount = (b: { withFood: boolean; ageGroup?: AgeGroup }, t: { noFoodDiscount: number | null }) => round2(discountParts(b, t).reduce((n, p) => n + p.amount, 0));

export type PriceResult = { ok: true; amount: number; sarf: number; foodDiscount: number; ageDiscount: number } | { ok: false; error: string };

/**
 * Price of one pilgrim = the hotel price of his room type (or the hotel's "بدون سكن" price) + تصريف when the pilgrim pays it.
 * minus the trip's optional «بدون طعام» discount when the pilgrim has no food. The Madinah hotel never changes the price.
 * A child / an infant with a price on the trip pays THAT price instead of the room price (ageDiscount = room price − that price, so base = amount − sarf + food + ageDiscount).
 * A pilgrim on installments (أقساط) has an account of zero.
 */
export function computePrice(i: PriceInput): PriceResult {
  if (i.installments) return { ok: true, amount: 0, sarf: 0, foodDiscount: 0, ageDiscount: 0 };
  if (!i.table) return { ok: false, error: "اختر فندق مكة المسعّر" };
  const agePrice = agePriceOf(i.ageGroup, { childPrice: i.childPrice, infantPrice: i.infantPrice });
  let base: number | undefined;
  if (agePrice != null) {
    base = agePrice; // a child / infant price does not depend on the room type
  } else if (i.noHousing) {
    if (i.table.noHousingPrice == null) return { ok: false, error: "سعر «بدون سكن» غير محدد لهذا الفندق" };
    base = i.table.noHousingPrice;
  } else {
    if (!i.roomType) return { ok: false, error: "اختر نوع الغرفة" };
    base = i.table.prices[i.roomType];
    if (base == null) return { ok: false, error: "لا يوجد سعر لهذا النوع في هذا الفندق" };
  }
  const sarf = i.sarfByPilgrim ? Math.max(0, round2(i.sarfAmount ?? 0)) : 0;
  const foodDiscount = i.withFood === false ? Math.max(0, round2(i.noFoodDiscount ?? 0)) : 0;
  return { ok: true, amount: Math.max(0, round2(base + sarf - foodDiscount)), sarf, foodDiscount, ageDiscount: 0 };
}

/** Fixed agent commission per pilgrim: the agent's amount on the trip, else the trip's amount, else 0 (غير محدد). */
export function resolveCommission(agentOverride: number | null | undefined, tripDefault: number | null | undefined): number {
  return agentOverride ?? tripDefault ?? 0;
}

/** "بدون سكن" needs a head of family on the same trip and the same Makkah hotel. */
export function noHousingError(opts: { headBookingHotelId: string | null | undefined; hotelId: string | null | undefined; hasHead: boolean }): string | null {
  if (!opts.hasHead) return "«بدون سكن» يحتاج ربّ أسرة في نفس الرحلة";
  if (opts.headBookingHotelId !== opts.hotelId) return "ربّ الأسرة في فندق آخر";
  return null;
}
