import { describe, it, expect, beforeEach, afterAll } from "vitest";
import { db } from "./db";
import { accommodationForTrip } from "./accommodation";
import { createPilgrimWithTrips } from "./pilgrims";
import { applyAccommodation } from "./accommodation";

const D = (s: string) => new Date(s + "T00:00:00Z");
const user = { id: "u1", username: "a", name: "مدير", role: "ADMIN" as const };
async function wipe() {
  await db.payment.deleteMany(); await db.auditLog.deleteMany(); await db.officeRoomMember.deleteMany(); await db.officeRoom.deleteMany(); await db.seatAssignment.deleteMany();
  await db.bookingGroupMember.deleteMany(); await db.familyGroup.deleteMany(); await db.booking.deleteMany(); await db.bus.deleteMany(); await db.trip.deleteMany(); await db.pilgrim.deleteMany();
}
beforeEach(wipe); afterAll(wipe);
const person = (no: string) => ({ firstName: "ن", fatherName: "ب", grandfatherName: "ج", familyName: "د", gender: "MALE" as const, birthDate: D("1980-01-01"), passportExpiry: D("2035-01-01"), enGivenName: "A", enSurname: "B", passportType: "IRAQI" as const, nationality: "IRAQI", passportNo: no }) as never;

describe("«أقساط» check box", () => {
  it("the form sends «0» (hidden) and «1» when ticked: the last value wins; a form without the field leaves it unchanged", () => {
    const f = new FormData(); f.append("installments__t1", "0"); f.append("installments__t1", "1"); f.append("installmentMonths__t1", "15");
    expect(accommodationForTrip(f, "t1")).toMatchObject({ installments: "1", installmentMonths: "15" });
    const g = new FormData(); g.append("installments__t1", "0");
    expect(accommodationForTrip(g, "t1")?.installments).toBe("0");
    expect(accommodationForTrip(new FormData(), "t1")).toBeUndefined();
  });
  it("saved with the new pilgrim and changeable later; other edits do not reset it", async () => {
    const t = await db.trip.create({ data: { name: "رحلة", transportType: "LAND", capacity: 5 } });
    const r = await createPilgrimWithTrips(user as never, person("A70000001"), [t.id], { [t.id]: { installments: "1" } as never });
    expect((r as { ok?: boolean }).ok).toBe(true);
    const id = (r as { bookingIds: Record<string, string> }).bookingIds[t.id];
    expect((await db.booking.findUniqueOrThrow({ where: { id } })).installments).toBe(true);
    await applyAccommodation(t.id, id, { food: "0" } as never); // another field only
    expect((await db.booking.findUniqueOrThrow({ where: { id } })).installments).toBe(true);
    const plan = async () => { const x = await db.booking.findUniqueOrThrow({ where: { id } }); return [x.installments, x.installmentMonths]; };
    expect(await plan()).toEqual([true, 11]); // ticked without a plan: 11 months
    await applyAccommodation(t.id, id, { installments: "1", installmentMonths: "15" } as never);
    expect(await plan()).toEqual([true, 15]);
    await applyAccommodation(t.id, id, { food: "1" } as never);
    expect(await plan()).toEqual([true, 15]); // other edits keep the plan
    await applyAccommodation(t.id, id, { installments: "1", installmentMonths: "7" } as never);
    expect(await plan()).toEqual([true, 15]); // only 11 or 15 exist: anything else leaves the plan as it was
    await applyAccommodation(t.id, id, { installments: "0" } as never);
    expect(await plan()).toEqual([false, null]);
  });
});
