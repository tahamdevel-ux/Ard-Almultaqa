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
  childDiscount?: number | null; // the trip's optional amount taken off a child (طفل)
  infantDiscount?: number | null; // the trip's optional amount taken off an infant (رضيع)
}
export type AgeGroup = "ADULT" | "CHILD" | "INFANT";
export const AGE_LABELS: Record<AgeGroup, string> = { ADULT: "بالغ", CHILD: "طفل", INFANT: "رضيع" };

interface TripDiscounts { noFoodDiscount: number | null; childDiscount: number | null; infantDiscount: number | null }
/** The price inputs that come from the booking and the trip (food, age group, the trip's amounts): spread into computePrice. */
export function priceAdjust(b: { withFood: boolean; ageGroup: AgeGroup }, t: TripDiscounts) {
  return { withFood: b.withFood, noFoodDiscount: t.noFoodDiscount, ageGroup: b.ageGroup, childDiscount: t.childDiscount, infantDiscount: t.infantDiscount };
}
/** What the trip takes off this booking's price, by reason (empty when nothing applies). */
export function discountParts(b: { withFood: boolean; ageGroup: AgeGroup }, t: TripDiscounts): { reason: string; amount: number }[] {
  const out: { reason: string; amount: number }[] = [];
  if (!b.withFood && (t.noFoodDiscount ?? 0) > 0) out.push({ reason: "بدون طعام", amount: round2(t.noFoodDiscount!) });
  if (b.ageGroup === "INFANT" && (t.infantDiscount ?? 0) > 0) out.push({ reason: "رضيع", amount: round2(t.infantDiscount!) });
  if (b.ageGroup === "CHILD" && (t.childDiscount ?? 0) > 0) out.push({ reason: "طفل", amount: round2(t.childDiscount!) });
  return out;
}
export const totalDiscount = (b: { withFood: boolean; ageGroup: AgeGroup }, t: TripDiscounts) => round2(discountParts(b, t).reduce((n, p) => n + p.amount, 0));

export type PriceResult = { ok: true; amount: number; sarf: number; foodDiscount: number; ageDiscount: number } | { ok: false; error: string };

/**
 * Price of one pilgrim = the hotel price of his room type (or the hotel's "بدون سكن" price) + تصريف when the pilgrim pays it.
 * minus the trip's optional «بدون طعام» discount when the pilgrim has no food. The Madinah hotel never changes the price.
 */
export function computePrice(i: PriceInput): PriceResult {
  if (!i.table) return { ok: false, error: "اختر فندق مكة المسعّر" };
  let base: number | undefined;
  if (i.noHousing) {
    if (i.table.noHousingPrice == null) return { ok: false, error: "سعر «بدون سكن» غير محدد لهذا الفندق" };
    base = i.table.noHousingPrice;
  } else {
    if (!i.roomType) return { ok: false, error: "اختر نوع الغرفة" };
    base = i.table.prices[i.roomType];
    if (base == null) return { ok: false, error: "لا يوجد سعر لهذا النوع في هذا الفندق" };
  }
  const sarf = i.sarfByPilgrim ? Math.max(0, round2(i.sarfAmount ?? 0)) : 0;
  const foodDiscount = i.withFood === false ? Math.max(0, round2(i.noFoodDiscount ?? 0)) : 0;
  const ageDiscount = i.ageGroup === "INFANT" ? Math.max(0, round2(i.infantDiscount ?? 0)) : i.ageGroup === "CHILD" ? Math.max(0, round2(i.childDiscount ?? 0)) : 0;
  return { ok: true, amount: Math.max(0, round2(base + sarf - foodDiscount - ageDiscount)), sarf, foodDiscount, ageDiscount };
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
