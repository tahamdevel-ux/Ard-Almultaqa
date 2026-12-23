import { describe, it, expect, beforeEach, afterAll } from "vitest";
import { db } from "./db";
import { applyAccommodation } from "./accommodation";
import { addPilgrimToTrips } from "./bookings";
import { applyFamilyChoice } from "./families";
import { setFamilyDiscount, setPilgrimDiscount, syncFamilyDiscounts } from "./discounts";
import { addPayment, cancelBooking, familyAccount, moveToTrip, setBookingPrice } from "./payments";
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
const get = (id: string) => db.booking.findUniqueOrThrow({ where: { id } });
const price = async (id: string) => (await get(id)).priceAmount;
const pay = (id: string, amount: number) => addPayment(user, id, { kind: "PAYMENT", amount, currency: "USD", method: "CASH", paidAt: D("2026-01-01") });

async function setup() {
  const h = await db.hotel.create({ data: { officialName: "Makkah One", city: "MAKKAH" } });
  const t = await db.trip.create({ data: { name: "رحلة", transportType: "LAND", capacity: 20, noFoodDiscount: 25 } });
  await db.tripHotel.create({ data: { tripId: t.id, hotelId: h.id, prices: { create: [{ roomType: "DOUBLE", amount: 500 }, { roomType: "TRIPLE", amount: 400 }] } } });
  const mk = async (headOf?: string) => {
    const p = await db.pilgrim.create({ data: { motherName: "ام", firstName: "أ", fatherName: "ب", grandfatherName: "ج", familyName: "د", gender: "MALE", birthDate: D("1980-01-01"), passportNo: `DS${++n}-X`, enGivenName: "A", enSurname: "B", passportExpiry: D("2035-01-01") } });
    await addPilgrimToTrips(db, p.id, null, [t.id]);
    const id = (await db.booking.findFirstOrThrow({ where: { pilgrimId: p.id, tripId: t.id } })).id;
    if (headOf !== undefined) expect(await db.$transaction((tx) => applyFamilyChoice(tx, t.id, id, { isHead: !headOf, headOf }))).toBeNull();
    expect(await applyAccommodation(t.id, id, { makkahHotelId: h.id, roomType: "DOUBLE", food: "1" })).toEqual({ ok: true });
    return id;
  };
  const family = async () => { const a = await mk(""), b = await mk(a), c = await mk(a); return { a, b, c, g: (await db.bookingGroupMember.findFirstOrThrow({ where: { bookingId: a } })).groupId }; };
  return { h, t, mk, family };
}

describe("a pilgrim's own discount", () => {
  it("lowers his price only, adds up with no-food, survives room changes and recalculation, and is removed cleanly", async () => {
    const { t, mk } = await setup();
    const a = await mk(), other = await mk();
    expect(await setPilgrimDiscount(user, a, 50, "صديق")).toEqual({ ok: true });
    expect([await price(a), await price(other)]).toEqual([450, 500]);
    await applyAccommodation(t.id, a, { food: "0" });
    expect(await price(a)).toBe(425);
    await applyAccommodation(t.id, a, { roomType: "TRIPLE" });
    expect(await price(a)).toBe(325);
    await recalcTripPrices(user, t.id);
    expect(await price(a)).toBe(325);
    expect(await auditTripPrices(t.id)).toMatchObject({ differs: 0, groups: [] });
    await setPilgrimDiscount(user, a, 0, "x");
    expect(await get(a)).toMatchObject({ priceAmount: 375, discountReason: null });
    expect(await db.auditLog.count({ where: { entityId: a, field: "discount" } })).toBe(2);
  });

  it("works on a hand-typed price; refuses more than the price, less than what was paid, no price, installments, an archived trip", async () => {
    const { t, mk } = await setup();
    const a = await mk();
    await setBookingPrice(user, a, { roomType: "DOUBLE", amount: 460 });
    await setPilgrimDiscount(user, a, 60, null);
    expect(await price(a)).toBe(400);
    await setPilgrimDiscount(user, a, 10, null);
    expect(await price(a)).toBe(450);
    expect((await setPilgrimDiscount(user, a, 461, null)).ok).toBe(false);
    expect((await pay(a, 440)).ok).toBe(true);
    expect((await setPilgrimDiscount(user, a, 21, null)).ok).toBe(false);
    expect((await setPilgrimDiscount(user, a, 20, null)).ok).toBe(true);
    expect((await setPilgrimDiscount(user, a, -5, null)).ok).toBe(false);
    expect((await setPilgrimDiscount(user, a, NaN, null)).ok).toBe(false);
    const i = await mk();
    await applyAccommodation(t.id, i, { installments: "1" });
    expect((await setPilgrimDiscount(user, i, 5, null)).ok).toBe(false);
    await db.trip.update({ where: { id: t.id }, data: { archivedAt: new Date() } });
    expect((await setPilgrimDiscount(user, a, 0, null)).ok).toBe(false);
  });
});

describe("a family's discount", () => {
  it("is split over the members, adds up with a member's own, and the family account shows the lower total", async () => {
    const { t, family } = await setup();
    const { a, b, c, g } = await family();
    expect(await setFamilyDiscount(user, g, 100, "عائلة كبيرة")).toEqual({ ok: true });
    expect([await price(a), await price(b), await price(c)]).toEqual([466.66, 466.67, 466.67]);
    await setPilgrimDiscount(user, b, 50, null);
    expect(await price(b)).toBe(416.67);
    const acc = (await familyAccount(g))!;
    expect(acc.totals[0].price).toBe(1350);
    expect(acc.members.find((m) => m.bookingId === b)!.discounts.map((d) => d.reason)).toEqual(["خاص بالمعتمر", "العائلة (عائلة كبيرة)"]);
    const before = await db.auditLog.count();
    await db.$transaction((tx) => syncFamilyDiscounts(tx, user, t.id)); // running it again changes nothing
    expect(await db.auditLog.count()).toBe(before);
    await recalcTripPrices(user, t.id);
    expect((await familyAccount(g))!.totals[0].price).toBe(1350);
    expect((await auditTripPrices(t.id)).differs).toBe(0);
    await setFamilyDiscount(user, g, 0, null);
    expect([await price(a), await price(b), await price(c)]).toEqual([500, 450, 500]);
  });

  it("stays whole when members join, leave or cancel; who leaves pays the full price", async () => {
    const { t, mk, family } = await setup();
    const { a, b, c, g } = await family();
    await setFamilyDiscount(user, g, 90, null);
    const d = await mk(a);
    expect([await price(a), await price(d)]).toEqual([477.5, 477.5]);
    expect((await applyAccommodation(t.id, d, { headOf: "NONE" })).ok).toBe(true);
    expect([await price(a), await price(b), await price(c), await price(d)]).toEqual([470, 470, 470, 500]);
    expect((await cancelBooking(user, c, "سبب")).ok).toBe(true);
    expect([await price(a), await price(b)]).toEqual([455, 455]);
    await applyAccommodation(t.id, b, { installments: "1" }); // zero account takes no share
    expect([await price(a), await price(b)]).toEqual([410, 0]);
    await applyAccommodation(t.id, b, { installments: "0" });
    expect([await price(a), await price(b)]).toEqual([455, 455]);
    await db.$transaction(async (tx) => { await tx.familyGroup.delete({ where: { id: g } }); await syncFamilyDiscounts(tx, user, t.id); });
    expect([await price(a), await price(b)]).toEqual([500, 500]);
  });

  it("never takes a member below what he paid, and refuses more than the family still owes", async () => {
    const { family } = await setup();
    const { a, b, c, g } = await family();
    await pay(a, 500); await pay(b, 490);
    expect((await setFamilyDiscount(user, g, 511, null)).ok).toBe(false);
    expect(await setFamilyDiscount(user, g, 100, null)).toEqual({ ok: true });
    expect([await price(a), await price(b), await price(c)]).toEqual([500, 490, 410]);
  });

  it("a member moved to another trip keeps his price; his share leaves the family's total", async () => {
    const { family } = await setup();
    const { a, b, c, g } = await family();
    await setFamilyDiscount(user, g, 90, "ق");
    const t2 = await db.trip.create({ data: { name: "أخرى", transportType: "LAND", capacity: 10 } });
    const r = await moveToTrip(user, c, t2.id);
    expect(r.ok).toBe(true);
    expect(await get((r as { id: string }).id)).toMatchObject({ priceAmount: 470, discount: 30, familyDiscount: 0, discountReason: "خصم العائلة (ق)" });
    expect([await price(a), await price(b)]).toEqual([470, 470]);
    expect((await db.familyGroup.findUniqueOrThrow({ where: { id: g } })).discount).toBe(60);
  });
});
