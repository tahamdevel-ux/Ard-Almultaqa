import type { Prisma } from "@prisma/client";
import { db, type DbTx } from "./db";
import type { SessionUser } from "./auth";
import { auditChanges } from "./audit";
import { isMoney, paidTotal, round2 } from "@/domain/money";
import { computePrice, priceAdjust, spreadDiscount, tripFor, type RoomKind } from "@/domain/pricing";

type Tx = DbTx;
type Result = { ok: true } | { ok: false; error: string };
const fail = (error: string): Result => ({ ok: false, error });
const ARCHIVED = "الرحلة مؤرشفة: للعرض والطباعة فقط";

const FULL = { trip: true, payments: true, tripHotel: { include: { prices: true } }, groups: { include: { group: true } } } satisfies Prisma.BookingInclude;
const load = (tx: Tx, where: Prisma.BookingWhereInput) => tx.booking.findMany({ where, include: FULL, orderBy: { id: "asc" } });
type Full = Awaited<ReturnType<typeof load>>[number];

/**
 * What the booking's price would be with other discounts. A price that follows the hotel table is computed from the table (right even when the
 * discounts exceeded the price and it stopped at zero); a hand-typed or old price moves by the difference.
 */
function priceWith(b: Full, d: { discount: number; familyDiscount: number }): number {
  const now = b.priceAmount ?? 0;
  const th = b.tripHotel;
  if (th && !b.priceManual) {
    const at = (x: { discount: number; familyDiscount: number }) => computePrice({ table: { prices: Object.fromEntries(th.prices.map((p) => [p.roomType, p.amount])), noHousingPrice: th.noHousingPrice }, roomType: (b.roomType as RoomKind) ?? null, noHousing: b.noHousing, sarfByPilgrim: b.sarfByPilgrim, sarfAmount: b.trip.sarfAmount, ...priceAdjust({ ...b, ...x }, tripFor(b.trip, th)) });
    const cur = at(b), next = at(d);
    if (cur.ok && next.ok && cur.amount === now) return next.amount;
  }
  return Math.max(0, round2(now + b.discount + b.familyDiscount - d.discount - d.familyDiscount));
}
const paidOf = (b: Full) => paidTotal(b.payments.map((p) => ({ kind: p.kind, credited: Number(p.credited) })));
/** The most a family discount may take off this member: never below what he already paid. An installment account (zero) and a booking without a price take none. */
const capacity = (b: Full) => (b.installments || b.priceAmount == null ? 0 : Math.max(0, round2(priceWith(b, { discount: b.discount, familyDiscount: 0 }) - Math.max(0, paidOf(b)))));
const familyOf = (b: Full) => b.groups.find((g) => g.group.kind === "FAMILY");

/**
 * Puts every family discount of the trip on the right members: the family's total split equally over its active members, nothing on anyone who
 * is not in a discounted family (any more). Call it after anything that changes who is in a family or what a member's price is. Running it twice changes nothing.
 */
export async function syncFamilyDiscounts(tx: Tx, user: Pick<SessionUser, "id" | "name"> | null, tripId: string): Promise<void> {
  const where: Prisma.BookingWhereInput = { tripId, status: "ACTIVE", deletedAt: null, OR: [{ familyDiscount: { gt: 0 } }, { groups: { some: { group: { kind: "FAMILY", discount: { gt: 0 } } } } }] };
  const ids = (await tx.booking.findMany({ where, select: { id: true }, orderBy: { id: "asc" } })).map((b) => b.id);
  if (!ids.length) return;
  await tx.$queryRaw`SELECT id FROM "Booking" WHERE id = ANY(${ids}) ORDER BY id FOR UPDATE`;
  const list = await load(tx, { id: { in: ids } });
  const want = new Map<string, number>();
  const families = new Map<string, Full[]>();
  for (const b of list) { const f = familyOf(b); if (f && f.group.discount > 0) families.set(f.groupId, [...(families.get(f.groupId) ?? []), b]); }
  for (const members of families.values()) {
    // the head first: he takes the odd cent
    const ms = members.sort((a, b) => Number(familyOf(b)!.isHead) - Number(familyOf(a)!.isHead) || (a.id < b.id ? -1 : 1));
    spreadDiscount(familyOf(ms[0])!.group.discount, ms.map(capacity)).forEach((v, i) => want.set(ms[i].id, v));
  }
  for (const b of list) {
    const share = want.get(b.id) ?? 0;
    if (share === b.familyDiscount) continue;
    const priceAmount = b.priceAmount == null || (b.installments && b.priceAmount === 0) ? b.priceAmount : priceWith(b, { discount: b.discount, familyDiscount: share });
    const after = await tx.booking.update({ where: { id: b.id }, data: { familyDiscount: share, priceAmount } });
    await auditChanges(tx, user, "Booking", b.id, b, after, ["familyDiscount", "priceAmount"]);
  }
}

const badAmount = (v: number) => !isMoney(v) || v < 0;

/** The discount of one pilgrim on one trip (USD, on top of any other discount). Zero removes it. */
export async function setPilgrimDiscount(user: SessionUser, bookingId: string, amount: number, reason: string | null): Promise<Result> {
  if (badAmount(amount)) return fail("مبلغ الخصم غير صحيح (حتى خانتين عشريتين)");
  return db.$transaction(async (tx) => {
    await tx.$queryRaw`SELECT id FROM "Booking" WHERE id = ${bookingId} FOR UPDATE`; // a payment recorded at the same moment waits
    const [b] = await load(tx, { id: bookingId, status: "ACTIVE", deletedAt: null });
    if (!b) return fail("الحجز غير فعّال");
    if (b.trip.archivedAt) return fail(ARCHIVED);
    if (amount > 0) {
      if (b.installments) return fail("حسابه أقساط (صفر): لا يوجد سعر يُخصم منه");
      if (b.priceAmount == null) return fail("حدّد سعر المعتمر أولاً ثم أضف الخصم");
      const most = round2(priceWith(b, { discount: 0, familyDiscount: b.familyDiscount }) - Math.max(0, paidOf(b)));
      if (amount > most + 0.005) return fail(paidOf(b) > 0 ? `أكبر خصم ممكن ${Math.max(0, most)}$ لأنه دفع ${paidOf(b)}$ — سجّل استرداداً أولاً` : `الخصم أكبر من السعر (${Math.max(0, most)}$)`);
    }
    const priceAmount = b.priceAmount == null || b.installments ? b.priceAmount : priceWith(b, { discount: amount, familyDiscount: b.familyDiscount });
    const after = await tx.booking.update({ where: { id: bookingId }, data: { discount: amount, discountReason: amount > 0 ? reason : null, priceAmount } });
    await auditChanges(tx, user, "Booking", bookingId, b, after, ["discount", "discountReason", "priceAmount"]);
    await syncFamilyDiscounts(tx, user, b.tripId);
    return { ok: true } as Result;
  });
}

/** The discount of a whole family (USD, the total): split over its members. Zero removes it. */
export async function setFamilyDiscount(user: SessionUser, groupId: string, amount: number, reason: string | null): Promise<Result> {
  if (badAmount(amount)) return fail("مبلغ الخصم غير صحيح (حتى خانتين عشريتين)");
  return db.$transaction(async (tx) => {
    await tx.$queryRaw`SELECT id FROM "FamilyGroup" WHERE id = ${groupId} FOR UPDATE`;
    const g = await tx.familyGroup.findUnique({ where: { id: groupId } });
    if (!g || g.kind !== "FAMILY") return fail("العائلة غير موجودة");
    const members = await load(tx, { status: "ACTIVE", deletedAt: null, groups: { some: { groupId } } });
    if (!members.length) return fail("لا يوجد أفراد فعّالون في هذه العائلة");
    if (members[0].trip.archivedAt) return fail(ARCHIVED);
    const most = round2(members.reduce((n, b) => n + capacity(b), 0));
    if (amount > most + 0.005) return fail(most > 0 ? `أكبر خصم ممكن لهذه العائلة ${most}$ (أسعارهم ناقص ما دفعوه)` : "لا يوجد سعر يُخصم منه: حدّد أسعار أفراد العائلة أولاً، أو أنهم دفعوا كامل المبلغ");
    const after = await tx.familyGroup.update({ where: { id: groupId }, data: { discount: amount, discountReason: amount > 0 ? reason : null } });
    await auditChanges(tx, user, "FamilyGroup", groupId, g, after, ["discount", "discountReason"]);
    await syncFamilyDiscounts(tx, user, members[0].tripId);
    return { ok: true } as Result;
  });
}
