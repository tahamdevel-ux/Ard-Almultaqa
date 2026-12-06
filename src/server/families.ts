import type { Prisma } from "@prisma/client";
import { db, type DbTx } from "./db";

type Tx = DbTx;
export interface FamilyChoice { isHead: boolean; headOf: string }

/** Form fields per trip: isHead__<tripId> (checkbox "رب الأسرة") and headOf__<tripId> (the head's booking id). */
export function familyForTrip(f: FormData, tripId: string): FamilyChoice {
  return { isHead: f.get(`isHead__${tripId}`) === "on", headOf: String(f.get(`headOf__${tripId}`) ?? "").trim() };
}

/** Makes the booking the head of a new family, or links it to an existing head of the same trip. Returns an Arabic error or null. */
export async function applyFamilyChoice(tx: Tx, tripId: string, bookingId: string, c: FamilyChoice): Promise<string | null> {
  if (!c.isHead && !c.headOf) return null;
  if (c.isHead && c.headOf) return "لا يمكن أن يكون المعتمر رب أسرة وتابعاً لرب أسرة في نفس الوقت";
  await tx.bookingGroupMember.deleteMany({ where: { bookingId } });
  if (c.isHead) {
    const g = await tx.familyGroup.create({ data: { kind: "FAMILY" } });
    await tx.bookingGroupMember.create({ data: { bookingId, groupId: g.id, isHead: true } });
    return null;
  }
  const head = await tx.bookingGroupMember.findFirst({
    where: { bookingId: c.headOf, isHead: true, group: { kind: "FAMILY" }, booking: { tripId, status: "ACTIVE", deletedAt: null } },
  });
  if (head) { await tx.bookingGroupMember.create({ data: { bookingId, groupId: head.groupId } }); return null; }
  // someone added earlier who has no family yet: he becomes the head of a new one (the new member joins him)
  const first = await tx.booking.findFirst({ where: { id: c.headOf, tripId, status: "ACTIVE", deletedAt: null, groups: { none: {} } } });
  if (!first || first.id === bookingId) return "رب الأسرة المختار غير موجود في هذه الرحلة";
  const g = await tx.familyGroup.create({ data: { kind: "FAMILY" } });
  await tx.bookingGroupMember.create({ data: { bookingId: first.id, groupId: g.id, isHead: true } });
  await tx.bookingGroupMember.create({ data: { bookingId, groupId: g.id } });
  return null;
}

/** Heads of family per trip, for the "تابع لرب أسرة" pickers. */
export async function headsByTrip(tripIds: string[]): Promise<Record<string, { bookingId: string; name: string }[]>> {
  const rows = await db.bookingGroupMember.findMany({
    where: { isHead: true, group: { kind: "FAMILY" }, booking: { tripId: { in: tripIds }, status: "ACTIVE", deletedAt: null } },
    include: { booking: { include: { pilgrim: true } } },
  });
  const out: Record<string, { bookingId: string; name: string }[]> = {};
  for (const r of rows) (out[r.booking.tripId] ??= []).push({ bookingId: r.booking.id, name: [r.booking.pilgrim.firstName, r.booking.pilgrim.fatherName, r.booking.pilgrim.grandfatherName, r.booking.pilgrim.familyName].filter(Boolean).join(" ") });
  return out;
}

/** Moves a booking into the FAMILY of another head of the same trip (`headBookingId`), or out of his family ("NONE"). Links (عصبة) are kept. Returns an Arabic error or null. */
export async function moveToFamily(tx: Tx, tripId: string, bookingId: string, headBookingId: string): Promise<string | null> {
  const mine = await tx.bookingGroupMember.findFirst({ where: { bookingId, group: { kind: "FAMILY" } } });
  let target: string | null = null;
  if (headBookingId !== "NONE") {
    const head = await tx.bookingGroupMember.findFirst({ where: { bookingId: headBookingId, isHead: true, group: { kind: "FAMILY" }, booking: { tripId, status: "ACTIVE", deletedAt: null } } });
    if (!head) return "رب الأسرة المختار غير موجود في هذه الرحلة";
    if (head.bookingId === bookingId) return "لا يمكن نقل المعتمر إلى أسرته هو";
    target = head.groupId;
  }
  if (mine?.groupId === target) return null; // already there
  if (mine) {
    const others = await tx.bookingGroupMember.count({ where: { groupId: mine.groupId, NOT: { bookingId } } });
    if (mine.isHead && others > 0) return "هذا المعتمر هو رب الأسرة: اجعل أحد أفرادها رب الأسرة أولاً ثم انقله";
    await tx.bookingGroupMember.delete({ where: { bookingId_groupId: { bookingId, groupId: mine.groupId } } });
    if (others === 0) await tx.familyGroup.delete({ where: { id: mine.groupId } }); // nobody is left: the empty family goes
  }
  if (target) await tx.bookingGroupMember.create({ data: { bookingId, groupId: target } });
  return null;
}
