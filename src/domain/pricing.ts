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
  sarfNotEntitled?: boolean; // air: «لا يستحق التصريف»: the trip's noSarfAmount is added instead
  noSarfAmount?: number | null;
  withFood?: boolean; // default true
  noFoodDiscount?: number | null; // the trip's optional amount taken off a pilgrim without food
  foodPrice?: number | null; // the hotel's food price, added for a pilgrim WITH food
  ageGroup?: AgeGroup; // default adult
  childPrice?: number | null; // the trip's optional PRICE of a child (طفل): replaces the hotel's room price
  infantPrice?: number | null; // the trip's optional PRICE of an infant (رضيع): replaces the hotel's room price
  customDiscount?: number; // the pilgrim's own discount + his share of the family's
  installments?: boolean; // pays by installments (أقساط): his account with the office is zero
}
export type AgeGroup = "ADULT" | "CHILD" | "INFANT";
export const AGE_LABELS: Record<AgeGroup, string> = { ADULT: "بالغ", CHILD: "طفل", INFANT: "رضيع" };

interface TripDiscounts { transportType: "LAND" | "AIR"; foodPrice: number | null; noSarfAmount: number | null; noFoodDiscount: number | null; childPrice: number | null; infantPrice: number | null }
/** The price inputs that come from the booking and the trip (food, «لا يستحق التصريف», age group, installments, the trip's amounts): spread into computePrice. */
export function priceAdjust(b: { withFood: boolean; ageGroup: AgeGroup; installments?: boolean; sarfNotEntitled: boolean; discount: number; familyDiscount: number }, t: TripDiscounts) {
  // تصريف belongs to air trips: a trip changed to land keeps each pilgrim's choice but charges nothing for it
  const sarf = t.transportType === "LAND" ? { sarfByPilgrim: false, sarfNotEntitled: false } : { sarfNotEntitled: b.sarfNotEntitled };
  return { ...sarf, noSarfAmount: t.noSarfAmount, withFood: b.withFood, foodPrice: t.foodPrice, noFoodDiscount: t.noFoodDiscount, ageGroup: b.ageGroup, childPrice: t.childPrice, infantPrice: t.infantPrice, installments: b.installments === true, customDiscount: round2(b.discount + b.familyDiscount) };
}
/** The trip as far as one hotel is concerned: its food price, and no «بدون طعام» discount when it is exempt or has a food price (its room prices are then without food) (spread the result into priceAdjust / discountParts / totalDiscount). */
export function tripFor<T extends { noFoodDiscount: number | null }>(t: T, th: { noFoodExempt?: boolean; foodPrice?: number | null } | null | undefined): T & { foodPrice: number | null } {
  const foodPrice = (th?.foodPrice ?? 0) > 0 ? th!.foodPrice! : null;
  return { ...t, foodPrice, noFoodDiscount: th?.noFoodExempt || foodPrice != null ? null : t.noFoodDiscount };
}
/** Food included in a table price: the hotel's food price for a pilgrim with food. */
export const foodAdded = (withFood: boolean, foodPrice: number | null | undefined) => (withFood ? Math.max(0, round2(foodPrice ?? 0)) : 0);
/** The trip's own price for this booking's age group (child / infant), or null when it has none (the hotel's room price applies). */
export function agePriceOf(ageGroup: AgeGroup | undefined, t: { childPrice?: number | null; infantPrice?: number | null }): number | null {
  const v = ageGroup === "INFANT" ? t.infantPrice : ageGroup === "CHILD" ? t.childPrice : null;
  return v != null && v >= 0 ? round2(v) : null;
}
interface OwnDiscounts { discount: number; discountReason?: string | null; familyDiscount: number; installments?: boolean; groups?: { group: { kind: string; discountReason: string | null } }[] }
/** The discounts staff gave: the pilgrim's own and his share of the family's. They apply to a hand-typed price too; an installment account (zero) has none. */
export function customDiscountParts(b: OwnDiscounts): { reason: string; amount: number }[] {
  if (b.installments) return [];
  const why = b.groups?.find((g) => g.group.kind === "FAMILY")?.group.discountReason;
  return [
    ...(b.discount > 0 ? [{ reason: b.discountReason || "خاص بالمعتمر", amount: round2(b.discount) }] : []),
    ...(b.familyDiscount > 0 ? [{ reason: `العائلة${why ? ` (${why})` : ""}`, amount: round2(b.familyDiscount) }] : []),
  ];
}
/** Splits a family discount equally over its members, none above what he can take (`caps`); what one cannot take goes to the others. Works in cents, so the shares add up exactly. */
export function spreadDiscount(total: number, caps: number[]): number[] {
  const cap = caps.map((c) => Math.max(0, Math.round(c * 100))), out = caps.map(() => 0);
  let left = Math.min(Math.round(total * 100), cap.reduce((a, b) => a + b, 0));
  // the smallest limits first: what they cannot take is shared equally by the rest; the odd cents go to the first members with room
  const open = [...cap.keys()].sort((a, b) => cap[a] - cap[b]);
  while (open.length && cap[open[0]] <= Math.floor(left / open.length)) { const i = open.shift()!; out[i] = cap[i]; left -= cap[i]; }
  const each = open.length ? Math.floor(left / open.length) : 0;
  for (const i of open) { out[i] = each; left -= each; }
  for (let i = 0; left > 0; i = (i + 1) % cap.length) if (out[i] < cap[i]) { out[i]++; left--; }
  return out.map((c) => c / 100);
}
/** Everything taken off this booking's price, by reason: the trip's «بدون طعام» amount and the discounts staff gave (the child / infant price is a price, not a discount). */
export function discountParts(b: { withFood: boolean; ageGroup?: AgeGroup } & OwnDiscounts, t: { noFoodDiscount: number | null }): { reason: string; amount: number }[] {
  return [...(!b.withFood && (t.noFoodDiscount ?? 0) > 0 ? [{ reason: "بدون طعام", amount: round2(t.noFoodDiscount!) }] : []), ...customDiscountParts(b)];
}
export const totalDiscount = (b: { withFood: boolean; ageGroup?: AgeGroup } & OwnDiscounts, t: { noFoodDiscount: number | null }) => round2(discountParts(b, t).reduce((n, p) => n + p.amount, 0));

export type PriceResult = { ok: true; amount: number; sarf: number; food: number; foodDiscount: number; ageDiscount: number } | { ok: false; error: string };

/**
 * Price of one pilgrim = the hotel price of his room type (or the hotel's "بدون سكن" price) + تصريف when the pilgrim pays it.
 * plus the hotel's food price (when it has one) for a pilgrim with food,
 * minus the trip's optional «بدون طعام» discount when the pilgrim has no food. The Madinah hotel never changes the price.
 * A child / an infant with a price on the trip pays THAT price instead of the room price (ageDiscount = room price − that price, so base = amount − sarf + food + ageDiscount).
 * A pilgrim on installments (أقساط) has an account of zero.
 */
export function computePrice(i: PriceInput): PriceResult {
  if (i.installments) return { ok: true, amount: 0, sarf: 0, food: 0, foodDiscount: 0, ageDiscount: 0 };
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
  const sarf = Math.max(0, round2((i.sarfNotEntitled ? i.noSarfAmount : i.sarfByPilgrim ? i.sarfAmount : 0) ?? 0));
  const foodDiscount = i.withFood === false ? Math.max(0, round2(i.noFoodDiscount ?? 0)) : 0;
  const food = foodAdded(i.withFood !== false, i.foodPrice);
  return { ok: true, amount: Math.max(0, round2(base + sarf + food - foodDiscount - (i.customDiscount ?? 0))), sarf, food, foodDiscount, ageDiscount: 0 };
}

/** What the booking's sarfAmount is called next to a price. */
export const sarfLabel = (notEntitled: boolean) => (notEntitled ? "لا يستحق التصريف" : "تصريف");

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
