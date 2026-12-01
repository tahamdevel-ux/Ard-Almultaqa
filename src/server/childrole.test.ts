import { describe, it, expect, beforeEach, afterAll } from "vitest";
import { db } from "./db";
import { applyAccommodation } from "./accommodation";
import { addPilgrimToTrips } from "./bookings";

const D = (s: string) => new Date(s + "T00:00:00Z");
async function wipe() {
  await db.payment.deleteMany(); await db.auditLog.deleteMany(); await db.officeRoomMember.deleteMany(); await db.officeRoom.deleteMany(); await db.seatAssignment.deleteMany();
  await db.bookingGroupMember.deleteMany(); await db.familyGroup.deleteMany(); await db.booking.deleteMany(); await db.bus.deleteMany(); await db.trip.deleteMany(); await db.pilgrim.deleteMany();
}
beforeEach(wipe); afterAll(wipe);
let n = 0;

describe("bus role «طفل»", () => {
  it("any number of children on a bus, while contractor / driver stay one per bus", async () => {
    const t = await db.trip.create({ data: { name: "رحلة", transportType: "LAND", capacity: 20 } });
    await db.bus.create({ data: { tripId: t.id, number: "1", seatCount: 40 } });
    const ids: string[] = [];
    for (let i = 0; i < 4; i++) {
      const p = await db.pilgrim.create({ data: { firstName: `ط${++n}`, fatherName: "ب", grandfatherName: "ج", familyName: "د", gender: "MALE", birthDate: D("2018-01-01"), passportNo: `K${90000000 + n}`, enGivenName: "A", enSurname: "B", passportExpiry: D("2035-01-01") } });
      await addPilgrimToTrips(db, p.id, null, [t.id]);
      ids.push((await db.booking.findFirstOrThrow({ where: { pilgrimId: p.id, tripId: t.id } })).id);
    }
    expect((await db.seatAssignment.count({ where: { booking: { tripId: t.id }, busId: { not: null } } }))).toBe(4); // all seated on the one bus
    expect((await applyAccommodation(t.id, ids[0], { tripRole: "CHILD" } as never)).ok).toBe(true);
    expect((await applyAccommodation(t.id, ids[1], { tripRole: "CHILD" } as never)).ok).toBe(true);
    expect((await applyAccommodation(t.id, ids[2], { tripRole: "DRIVER" } as never)).ok).toBe(true);
    const second = await applyAccommodation(t.id, ids[3], { tripRole: "DRIVER" } as never);
    expect(second.ok).toBe(false);
    expect((await db.booking.findMany({ where: { tripRole: "CHILD" } })).length).toBe(2);
  });
});
