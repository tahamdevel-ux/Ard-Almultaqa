import { describe, it, expect, beforeEach, afterAll } from "vitest";
import { db } from "./db";
import { applyAccommodation } from "./accommodation";
import { addPilgrimToTrips } from "./bookings";
import { setPilgrimDiscount } from "./discounts";
import { auditTripPrices, recalcTripPrices, saveTripHotels } from "./tripHotels";

const user = { id: "u1", username: "a", name: "مدير", role: "ADMIN" as const };
const D = (s: string) => new Date(s + "T00:00:00Z");
async function wipe() {
  await db.payment.deleteMany(); await db.auditLog.deleteMany(); await db.officeRoomMember.deleteMany(); await db.officeRoom.deleteMany(); await db.seatAssignment.deleteMany();
  await db.bookingGroupMember.deleteMany(); await db.familyGroup.deleteMany(); await db.booking.deleteMany(); await db.bus.deleteMany();
  await db.tripHotelPrice.deleteMany(); await db.tripHotel.deleteMany(); await db.trip.deleteMany(); await db.pilgrim.deleteMany(); await db.hotel.deleteMany();
}
beforeEach(wipe); afterAll(wipe);
let n = 0;

async function setup(discount: number | null) {
  const h = await db.hotel.create({ data: { officialName: "Makkah One", city: "MAKKAH" } });
  const t = await db.trip.create({ data: { name: "رحلة", transportType: "LAND", capacity: 10, noFoodDiscount: discount } });
  await db.tripHotel.create({ data: { tripId: t.id, hotelId: h.id, prices: { create: [{ roomType: "DOUBLE", amount: 500 }] } } });
  const mk = async () => {
    const p = await db.pilgrim.create({ data: { motherName: "ام", firstName: "أ", fatherName: "ب", grandfatherName: "ج", familyName: "د", gender: "MALE", birthDate: D("1980-01-01"), passportNo: `NF${++n}-X`, enGivenName: "A", enSurname: "B", passportExpiry: D("2035-01-01") } });
    await addPilgrimToTrips(db, p.id, null, [t.id]);
    return (await db.booking.findFirstOrThrow({ where: { pilgrimId: p.id, tripId: t.id } })).id;
  };
  return { h, t, mk };
}

describe("«بدون طعام» discount of the trip", () => {
  it("a pilgrim without food is priced lower by the trip's amount; switching food back and forth follows; a trip without the amount changes nothing", async () => {
    const { h, t, mk } = await setup(25);
    const a = await mk(), b = await mk();
    expect((await applyAccommodation(t.id, a, { makkahHotelId: h.id, roomType: "DOUBLE", food: "1" } as never)).ok).toBe(true);
    expect((await applyAccommodation(t.id, b, { makkahHotelId: h.id, roomType: "DOUBLE", food: "0" } as never)).ok).toBe(true);
    const price = async (id: string) => (await db.booking.findUniqueOrThrow({ where: { id } })).priceAmount;
    expect(await price(a)).toBe(500);
    expect(await price(b)).toBe(475);
    expect((await applyAccommodation(t.id, a, { food: "0" } as never)).ok).toBe(true); // food only: the price follows
    expect(await price(a)).toBe(475);
    expect((await applyAccommodation(t.id, b, { food: "1" } as never)).ok).toBe(true);
    expect(await price(b)).toBe(500);
    // the price table audit does not call a discounted price «different»
    const audit = await auditTripPrices(t.id);
    expect(audit.differs).toBe(0);
    expect(audit.groups).toHaveLength(0);
    // no amount set = no discount
    const { h: h2, t: t2, mk: mk2 } = await setup(null);
    const c = await mk2();
    expect((await applyAccommodation(t2.id, c, { makkahHotelId: h2.id, roomType: "DOUBLE", food: "0" } as never)).ok).toBe(true);
    expect(await price(c)).toBe(500);
  });

  it("a hand-typed price is never touched; raising the discount and re-calculating reprices the pilgrims without food", async () => {
    const { h, t, mk } = await setup(10);
    const a = await mk(), manual = await mk();
    await applyAccommodation(t.id, a, { makkahHotelId: h.id, roomType: "DOUBLE", food: "0" } as never);
    await applyAccommodation(t.id, manual, { makkahHotelId: h.id, roomType: "DOUBLE", food: "0" } as never);
    await db.booking.update({ where: { id: manual }, data: { priceManual: true, priceAmount: 444 } });
    await db.trip.update({ where: { id: t.id }, data: { noFoodDiscount: 30 } });
    await recalcTripPrices(user as never, t.id);
    expect((await db.booking.findUniqueOrThrow({ where: { id: a } })).priceAmount).toBe(470);
    expect((await db.booking.findUniqueOrThrow({ where: { id: manual } })).priceAmount).toBe(444);
  });

  it("child / infant: the trip's own price replaces the room price, follows an age-group change, stays out of the price audit's differences", async () => {
    const { h, t, mk } = await setup(25);
    await db.trip.update({ where: { id: t.id }, data: { childPrice: 300, infantPrice: 100 } });
    const a = await mk(), b = await mk();
    await applyAccommodation(t.id, a, { makkahHotelId: h.id, roomType: "DOUBLE", food: "1", ageGroup: "INFANT" } as never);
    await applyAccommodation(t.id, b, { makkahHotelId: h.id, roomType: "DOUBLE", food: "0", ageGroup: "CHILD" } as never);
    const price = async (id: string) => (await db.booking.findUniqueOrThrow({ where: { id } })).priceAmount;
    expect(await price(a)).toBe(100); // the infant price (not the room price 500)
    expect(await price(b)).toBe(275); // the child price 300 - no food 25
    await applyAccommodation(t.id, a, { ageGroup: "ADULT" } as never);
    expect(await price(a)).toBe(500);
    await applyAccommodation(t.id, a, { ageGroup: "CHILD" } as never);
    expect(await price(a)).toBe(300);
    const audit = await auditTripPrices(t.id);
    expect(audit.differs).toBe(0);
    expect(audit.groups).toHaveLength(0);
    expect((await db.booking.findUniqueOrThrow({ where: { id: b } })).ageGroup).toBe("CHILD");
  });

  it("a hotel of the trip can be exempt: no-food pilgrims there get no discount, others still do; un-exempting and re-calculating restores it", async () => {
    const { h, t, mk } = await setup(25);
    const h2 = await db.hotel.create({ data: { officialName: "Makkah Two", city: "MAKKAH" } });
    await db.tripHotel.create({ data: { tripId: t.id, hotelId: h2.id, prices: { create: [{ roomType: "DOUBLE", amount: 500 }] } } });
    const a = await mk(), b = await mk();
    const price = async (id: string) => (await db.booking.findUniqueOrThrow({ where: { id } })).priceAmount;
    await db.tripHotel.update({ where: { tripId_hotelId: { tripId: t.id, hotelId: h2.id } }, data: { noFoodExempt: true } });
    await applyAccommodation(t.id, a, { makkahHotelId: h.id, roomType: "DOUBLE", food: "0" } as never);
    await applyAccommodation(t.id, b, { makkahHotelId: h2.id, roomType: "DOUBLE", food: "0" } as never);
    expect(await price(a)).toBe(475); // not exempt
    expect(await price(b)).toBe(500); // exempt hotel: no discount
    expect((await auditTripPrices(t.id)).differs).toBe(0);
    await db.tripHotel.update({ where: { tripId_hotelId: { tripId: t.id, hotelId: h2.id } }, data: { noFoodExempt: false } });
    await recalcTripPrices(user as never, t.id);
    expect(await price(b)).toBe(475);
  });

  it("a hotel's food price is added for a pilgrim with food; without food he pays the room price with no discount; other hotels keep the trip's discount", async () => {
    const { h, t, mk } = await setup(25);
    const h2 = await db.hotel.create({ data: { officialName: "Makkah Two", city: "MAKKAH" } });
    const save = (food: number | null, apply: boolean) => saveTripHotels(user, t.id, [{ hotelId: h.id, noHousingPrice: null, prices: { DOUBLE: 500 } }, { hotelId: h2.id, noHousingPrice: null, foodPrice: food, prices: { DOUBLE: 500 } }], apply);
    expect((await save(-1, false)).ok).toBe(false);
    expect((await save(null, false)).ok).toBe(true);
    const a = await mk(), b = await mk(), c = await mk(), manual = await mk();
    const price = async (id: string) => (await db.booking.findUniqueOrThrow({ where: { id } })).priceAmount;
    await applyAccommodation(t.id, a, { makkahHotelId: h2.id, roomType: "DOUBLE", food: "1" });
    await applyAccommodation(t.id, b, { makkahHotelId: h2.id, roomType: "DOUBLE", food: "0" });
    await applyAccommodation(t.id, c, { makkahHotelId: h.id, roomType: "DOUBLE", food: "0" });
    await applyAccommodation(t.id, manual, { makkahHotelId: h2.id, roomType: "DOUBLE", food: "1" });
    await db.booking.update({ where: { id: manual }, data: { priceManual: true } });
    expect([await price(a), await price(b), await price(c)]).toEqual([500, 475, 475]);
    await save(40.5, false); // not applied to the existing pilgrims
    expect([await price(a), await price(b)]).toEqual([500, 475]);
    expect(await save(40.5, true)).toEqual({ ok: true, repriced: 2 });
    expect([await price(a), await price(b), await price(c), await price(manual)]).toEqual([540.5, 500, 475, 500]);
    expect(await auditTripPrices(t.id)).toMatchObject({ differs: 0, groups: [] });
    await applyAccommodation(t.id, b, { food: "1" });
    expect(await price(b)).toBe(540.5);
    await setPilgrimDiscount(user, b, 10, null);
    expect(await price(b)).toBe(530.5);
    await applyAccommodation(t.id, b, { makkahHotelId: h.id }); // another hotel: no food price there
    expect(await price(b)).toBe(490);
  });

  it("«اختيار الفندق يدوياً»: with one priced hotel a booking without a hotel is NOT given it automatically (a trip without the option still is)", async () => {
    const { h, t, mk } = await setup(null);
    const a = await mk();
    await db.trip.update({ where: { id: t.id }, data: { pickHotelManually: true } });
    const r = await applyAccommodation(t.id, a, { roomType: "DOUBLE" } as never);
    expect((await db.booking.findUniqueOrThrow({ where: { id: a } })).tripHotelId).toBeNull();
    expect(r.ok).toBe(false); // no hotel chosen: asked to pick one, nothing assigned
    await recalcTripPrices(user as never, t.id);
    expect((await db.booking.findUniqueOrThrow({ where: { id: a } })).tripHotelId).toBeNull();
    // an explicit choice still works
    expect((await applyAccommodation(t.id, a, { makkahHotelId: h.id, roomType: "DOUBLE" } as never)).ok).toBe(true);
    expect((await db.booking.findUniqueOrThrow({ where: { id: a } })).tripHotelId).not.toBeNull();
    // and without the option the only hotel is still assigned
    await db.trip.update({ where: { id: t.id }, data: { pickHotelManually: false } });
    const b = await mk();
    await applyAccommodation(t.id, b, { roomType: "DOUBLE" } as never);
    expect((await db.booking.findUniqueOrThrow({ where: { id: b } })).tripHotelId).not.toBeNull();
  });
});
