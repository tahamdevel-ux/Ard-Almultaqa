import { describe, it, expect, beforeEach, afterAll } from "vitest";
import { db } from "./db";
import { addPilgrimToTrips } from "./bookings";
import { createPilgrimWithTrips } from "./pilgrims";

const D = (s: string) => new Date(s + "T00:00:00Z");
const user = { id: "u1", username: "a", name: "مدير", role: "ADMIN" as const };
async function wipe() {
  await db.payment.deleteMany(); await db.auditLog.deleteMany(); await db.officeRoomMember.deleteMany(); await db.officeRoom.deleteMany(); await db.seatAssignment.deleteMany();
  await db.bookingGroupMember.deleteMany(); await db.familyGroup.deleteMany(); await db.booking.deleteMany(); await db.bus.deleteMany(); await db.trip.deleteMany(); await db.pilgrim.deleteMany();
}
beforeEach(wipe); afterAll(wipe);

const person = (no: string) => ({ firstName: "ن", fatherName: "ب", grandfatherName: "ج", familyName: "د", gender: "MALE" as const, birthDate: D("1980-01-01"), passportExpiry: D("2035-01-01"), enGivenName: "A", enSurname: "B", passportType: "IRAQI" as const, nationality: "IRAQI", passportNo: no }) as never;

describe("adding a family member days after the first pilgrim", () => {
  it("the earlier pilgrim (in no family yet) becomes the head; both end up in one family and one office room", async () => {
    const t = await db.trip.create({ data: { name: "رحلة", transportType: "LAND", capacity: 20 } });
    const first = await db.pilgrim.create({ data: { ...(person("A60000001") as object), firstName: "الأول" } as never });
    await addPilgrimToTrips(db, first.id, null, [t.id]);
    const stranger = await db.pilgrim.create({ data: { ...(person("A60000002") as object), firstName: "غريب" } as never });
    await addPilgrimToTrips(db, stranger.id, null, [t.id]);
    const b1 = await db.booking.findFirstOrThrow({ where: { pilgrimId: first.id, tripId: t.id } });
    expect(await db.bookingGroupMember.count({ where: { bookingId: b1.id } })).toBe(0);

    const r = await createPilgrimWithTrips(user as never, person("A60000003"), [t.id], {}, { [t.id]: { isHead: false, headOf: b1.id } });
    expect((r as { ok?: boolean }).ok).toBe(true);
    const b2 = (r as { bookingIds: Record<string, string> }).bookingIds[t.id];
    const m1 = await db.bookingGroupMember.findFirstOrThrow({ where: { bookingId: b1.id }, include: { group: true } });
    const m2 = await db.bookingGroupMember.findFirstOrThrow({ where: { bookingId: b2 } });
    expect(m1.isHead).toBe(true); expect(m1.group.kind).toBe("FAMILY"); expect(m2.groupId).toBe(m1.groupId); expect(m2.isHead).toBe(false);
    const room = async (id: string) => (await db.officeRoomMember.findUniqueOrThrow({ where: { bookingId: id } })).officeRoomId;
    expect(await room(b2)).toBe(await room(b1.id));

    // a pilgrim who is already in a group (companions) cannot be picked as a head this way
    const g = await db.familyGroup.create({ data: { kind: "COMPANIONS" } });
    const b3 = await db.booking.findFirstOrThrow({ where: { pilgrimId: stranger.id, tripId: t.id } });
    await db.bookingGroupMember.create({ data: { bookingId: b3.id, groupId: g.id } });
    const bad = await createPilgrimWithTrips(user as never, person("A60000004"), [t.id], {}, { [t.id]: { isHead: false, headOf: b3.id } });
    expect((bad as { error?: string }).error).toBeTruthy();
  });
});
