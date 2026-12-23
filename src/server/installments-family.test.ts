import { describe, it, expect, beforeEach, afterAll } from "vitest";
import { db } from "./db";
import { applyAccommodation } from "./accommodation";
import { addPilgrimToTrips } from "./bookings";
import { applyFamilyChoice } from "./families";
import { addPayment } from "./payments";
import { setPilgrimDiscount } from "./discounts";
import { auditTripPrices, recalcTripPrices } from "./tripHotels";

const user = { id: "u1", username: "a", name: "مدير", role: "ADMIN" as const };

const D = (s: string) => new Date(s + "T00:00:00Z");
async function wipe() {
  await db.payment.deleteMany(); await db.auditLog.deleteMany(); await db.officeRoomMember.deleteMany(); await db.officeRoom.deleteMany(); await db.seatAssignment.deleteMany();
  await db.bookingGroupMember.deleteMany(); await db.familyGroup.deleteMany(); await db.booking.deleteMany(); await db.bus.deleteMany();
  await db.tripHotelPrice.deleteMany(); await db.tripHotel.deleteMany(); await db.trip.deleteMany(); await db.pilgrim.deleteMany(); await db.hotel.deleteMany();
}
beforeEach(wipe); afterAll(wipe);
let n = 0;

async function setup() {
  const h = await db.hotel.create({ data: { officialName: "Makkah One", city: "MAKKAH" } });
  const t = await db.trip.create({ data: { name: "رحلة", transportType: "AIR", capacity: 20, departDate: D("2027-03-01"), sarfAmount: 50 } });
  await db.tripHotel.create({ data: { tripId: t.id, hotelId: h.id, prices: { create: [{ roomType: "DOUBLE", amount: 500 }] } } });
  const mk = async (birth = "1980-01-01") => {
    const p = await db.pilgrim.create({ data: { motherName: "ام", firstName: "أ", fatherName: "ب", grandfatherName: "ج", familyName: "د", gender: "MALE", birthDate: D(birth), passportNo: `ZZ${++n}${Math.random().toString(36).slice(2, 6)}`, enGivenName: "A", enSurname: "B", passportExpiry: D("2035-01-01") } as never });
    await addPilgrimToTrips(db, p.id, null, [t.id]);
    return (await db.booking.findFirstOrThrow({ where: { pilgrimId: p.id, tripId: t.id } })).id;
  };
  return { h, t, mk };
}
const get = (id: string) => db.booking.findUniqueOrThrow({ where: { id } });

describe("installments: the account is zero", () => {
  it("ticking أقساط makes the price 0, unticking brings the table price back, and received money blocks it", async () => {
    const { h, t, mk } = await setup();
    const a = await mk(), b = await mk();
    await applyAccommodation(t.id, a, { makkahHotelId: h.id, roomType: "DOUBLE" } as never);
    await applyAccommodation(t.id, b, { makkahHotelId: h.id, roomType: "DOUBLE" } as never);
    expect((await get(a)).priceAmount).toBe(500);
    expect((await applyAccommodation(t.id, a, { installments: "1", installmentMonths: "11" } as never)).ok).toBe(true);
    expect((await get(a)).priceAmount).toBe(0);
    expect((await applyAccommodation(t.id, a, { installments: "0" } as never)).ok).toBe(true);
    expect((await get(a)).priceAmount).toBe(500);
    // money already received: refuse (no silent overpayment)
    await addPayment(user as never, b, { kind: "PAYMENT", amount: 100, currency: "USD", method: "CASH", paidAt: new Date() });
    const r = await applyAccommodation(t.id, b, { installments: "1" } as never);
    expect(r.ok).toBe(false);
    expect((await get(b)).priceAmount).toBe(500);
    expect((await get(b)).installments).toBe(false);
  });
});

describe("«لا يستحق التصريف» (under 18)", () => {
  it("allowed for a minor, refused for an adult; it adds nothing to the price", async () => {
    const { h, t, mk } = await setup();
    const kid = await mk("2015-05-05"), adult = await mk();
    await applyAccommodation(t.id, kid, { makkahHotelId: h.id, roomType: "DOUBLE" } as never);
    expect((await applyAccommodation(t.id, kid, { sarf: "NONE" } as never)).ok).toBe(true);
    const k = await get(kid);
    expect(k.sarfNotEntitled).toBe(true); expect(k.sarfByPilgrim).toBe(false); expect(k.priceAmount).toBe(500);
    expect((await applyAccommodation(t.id, kid, { sarf: "PILGRIM" } as never)).ok).toBe(true);
    expect((await get(kid)).sarfNotEntitled).toBe(false);
    expect((await get(kid)).priceAmount).toBe(550);
    expect((await applyAccommodation(t.id, adult, { sarf: "NONE" } as never)).ok).toBe(false);
  });
});

describe("the amount added for «لا يستحق التصريف»", () => {
  it("is added only to those pilgrims, follows the choice, survives recalculation and discounts, and existing prices wait for a recalculation", async () => {
    const { h, t, mk } = await setup();
    const kid = await mk("2015-05-05"), adult = await mk();
    for (const id of [kid, adult]) await applyAccommodation(t.id, id, { makkahHotelId: h.id, roomType: "DOUBLE" });
    await applyAccommodation(t.id, kid, { sarf: "NONE" });
    await db.trip.update({ where: { id: t.id }, data: { noSarfAmount: 30.5 } });
    expect((await get(kid)).priceAmount).toBe(500);
    expect((await auditTripPrices(t.id)).differs).toBe(1);
    await recalcTripPrices(user, t.id);
    expect(await get(kid)).toMatchObject({ priceAmount: 530.5, sarfAmount: 30.5 });
    expect((await get(adult)).priceAmount).toBe(500);
    expect(await auditTripPrices(t.id)).toMatchObject({ differs: 0, groups: [] });
    await setPilgrimDiscount(user, kid, 10, null);
    expect((await get(kid)).priceAmount).toBe(520.5);
    await applyAccommodation(t.id, kid, { food: "1" }); // another edit keeps it
    expect((await get(kid)).priceAmount).toBe(520.5);
    await applyAccommodation(t.id, kid, { sarf: "PILGRIM" });
    expect((await get(kid)).priceAmount).toBe(540);
    await applyAccommodation(t.id, kid, { sarf: "COMPANY" });
    expect(await get(kid)).toMatchObject({ priceAmount: 490, sarfAmount: 0 });
    await applyAccommodation(t.id, kid, { sarf: "NONE" });
    expect((await get(kid)).priceAmount).toBe(520.5);
    await applyAccommodation(t.id, kid, { installments: "1" });
    expect((await get(kid)).priceAmount).toBe(0);
  });
});

describe("moving a pilgrim from one family to another", () => {
  it("moves under another head, out of the family, and keeps the rules (a head with members cannot leave; an empty family disappears)", async () => {
    const { t, mk } = await setup();
    const h1 = await mk(), h2 = await mk(), m = await mk(), other = await mk();
    await db.$transaction(async (tx) => {
      await applyFamilyChoice(tx, t.id, h1, { isHead: true, headOf: "" });
      await applyFamilyChoice(tx, t.id, h2, { isHead: true, headOf: "" });
      await applyFamilyChoice(tx, t.id, m, { isHead: false, headOf: h1 });
    });
    const fam = (id: string) => db.bookingGroupMember.findFirst({ where: { bookingId: id, group: { kind: "FAMILY" } } });
    const f1 = (await fam(h1))!.groupId, f2 = (await fam(h2))!.groupId;
    expect((await fam(m))!.groupId).toBe(f1);
    expect((await applyAccommodation(t.id, m, { headOf: h2 } as never)).ok).toBe(true);
    expect((await fam(m))!.groupId).toBe(f2);
    // the head with members cannot be moved
    const bad = await applyAccommodation(t.id, h2, { headOf: h1 } as never);
    expect(bad.ok).toBe(false);
    expect((await fam(h2))!.groupId).toBe(f2);
    // out of the family
    expect((await applyAccommodation(t.id, m, { headOf: "NONE" } as never)).ok).toBe(true);
    expect(await fam(m)).toBeNull();
    // a pilgrim without a family joins one; a non-head cannot be chosen as the target
    expect((await applyAccommodation(t.id, other, { headOf: h1 } as never)).ok).toBe(true);
    expect((await fam(other))!.groupId).toBe(f1);
    expect((await applyAccommodation(t.id, m, { headOf: other } as never)).ok).toBe(false);
    // the last member leaves a family: the head stays alone, nothing else breaks
    expect(await db.familyGroup.count()).toBe(2);
  });
});
