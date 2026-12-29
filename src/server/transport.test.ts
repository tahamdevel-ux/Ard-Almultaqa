import { describe, it, expect, beforeEach, afterAll } from "vitest";
import { db } from "./db";
import { addPilgrimToTrips } from "./bookings";
import { setTransport, setTripTransportType } from "./transport";
import { applyAccommodation } from "./accommodation";
import { addPayment } from "./payments";
import { auditTripPrices } from "./tripHotels";
import { defaultMode, effectiveMode, transportText } from "@/domain/transport";

const user = { id: "u1", username: "a", name: "مدير", role: "ADMIN" as const };
const D = (s: string) => new Date(s + "T00:00:00Z");
async function wipe() {
  await db.officeRoomMember.deleteMany(); await db.officeRoom.deleteMany(); await db.payment.deleteMany(); await db.auditLog.deleteMany(); await db.seatAssignment.deleteMany();
  await db.bookingGroupMember.deleteMany(); await db.familyGroup.deleteMany(); await db.booking.deleteMany(); await db.tripHotelPrice.deleteMany(); await db.tripHotel.deleteMany(); await db.bus.deleteMany(); await db.groundCar.deleteMany(); await db.flight.deleteMany(); await db.tripPrice.deleteMany(); await db.trip.deleteMany(); await db.pilgrim.deleteMany();
}
beforeEach(wipe); afterAll(wipe);
let n = 0;
async function book(tripId: string) {
  const p = await db.pilgrim.create({ data: { motherName: "ام", firstName: "أ", fatherName: "ب", grandfatherName: "ج", familyName: "د", gender: "MALE", birthDate: D("1980-01-01"), passportNo: `TR${++n}${Date.now()}`.slice(0, 9), enGivenName: "A", enSurname: "B", passportExpiry: D("2035-01-01") } });
  await addPilgrimToTrips(db, p.id, null, [tripId]);
  return db.booking.findFirstOrThrow({ where: { pilgrimId: p.id, tripId }, include: { seat: true } });
}

const change = (tripId: string, type: "LAND" | "AIR") => db.$transaction((tx) => setTripTransportType(tx, user, tripId, type));
const full = (id: string) => db.booking.findUniqueOrThrow({ where: { id }, include: { seat: true } });

describe("changing a trip between land and air", () => {
  it("land to air frees the bus seats of those who follow the trip; cars stay; back to land seats them again", async () => {
    const t = await db.trip.create({ data: { name: "بر", transportType: "LAND", capacity: 20 } });
    const car = await db.groundCar.create({ data: { tripId: t.id, label: "كيا" } }), fl = await db.flight.create({ data: { tripId: t.id, flightNo: "EP1" } });
    const a = await book(t.id), inCar = await book(t.id), flying = await book(t.id);
    await setTransport(user, t.id, inCar.id, { mode: "CAR", carId: car.id });
    await setTransport(user, t.id, flying.id, { mode: "FLIGHT", flightId: fl.id });
    expect(await change(t.id, "AIR")).toMatchObject({ unseated: 1, seated: 0, repriced: 0 });
    expect((await full(a.id)).seat).toBeNull();
    expect(await full(inCar.id)).toMatchObject({ transport: "CAR", seat: { carId: car.id } });
    expect(await full(flying.id)).toMatchObject({ transport: null, seat: { flightId: fl.id } }); // the flight is now the default
    expect(await db.bus.count({ where: { tripId: t.id } })).toBe(1);
    expect(await change(t.id, "AIR")).toMatchObject({ unseated: 0 }); // nothing to do
    await setTransport(user, t.id, a.id, { mode: "BUS" });
    const seat = (await full(a.id)).seat!;
    expect(await change(t.id, "LAND")).toMatchObject({ seated: 1 });
    expect(await full(a.id)).toMatchObject({ transport: null, seat: { busId: seat.busId, seatNo: seat.seatNo } });
    expect(await full(flying.id)).toMatchObject({ transport: null, seat: { flightId: null, seatNo: 2 } });
    expect((await full(inCar.id)).seat?.carId).toBe(car.id);
    expect(await db.auditLog.count({ where: { entity: "Trip", field: "transportType" } })).toBe(2);
  });

  it("air to land opens buses, seats families next to each other, and reports two drivers on one bus", async () => {
    const t = await db.trip.create({ data: { name: "جو", transportType: "AIR", capacity: 20, seatsPerBus: 3 } });
    const [a, b, c, d] = [await book(t.id), await book(t.id), await book(t.id), await book(t.id)];
    await db.familyGroup.create({ data: { kind: "FAMILY", members: { create: [{ bookingId: a.id, isHead: true }, { bookingId: c.id }] } } });
    await db.booking.updateMany({ where: { id: { in: [a.id, b.id] } }, data: { tripRole: "DRIVER" } });
    expect(await change(t.id, "LAND")).toMatchObject({ seated: 4, roleClashes: ["2 سايق في باص 1"] });
    expect([(await full(a.id)).seat?.seatNo, (await full(c.id)).seat?.seatNo, (await full(b.id)).seat?.seatNo, (await full(d.id)).seat?.seatNo]).toEqual([1, 2, 3, 1]);
    expect(await db.bus.count({ where: { tripId: t.id } })).toBe(2);
  });

  it("تصريف leaves the price on land and comes back on air; a hand-typed price and one already paid are not lowered", async () => {
    const h = await db.hotel.create({ data: { officialName: `Makkah T${Date.now()}`, city: "MAKKAH" } });
    const t = await db.trip.create({ data: { name: "جو", transportType: "AIR", capacity: 20, sarfAmount: 50 } });
    await db.tripHotel.create({ data: { tripId: t.id, hotelId: h.id, prices: { create: [{ roomType: "DOUBLE", amount: 500 }] } } });
    const [a, plain, manual, paid] = [await book(t.id), await book(t.id), await book(t.id), await book(t.id)];
    for (const b of [a, manual, paid]) await applyAccommodation(t.id, b.id, { makkahHotelId: h.id, roomType: "DOUBLE", sarf: "PILGRIM" });
    await applyAccommodation(t.id, plain.id, { makkahHotelId: h.id, roomType: "DOUBLE" });
    await db.booking.update({ where: { id: manual.id }, data: { priceManual: true } });
    expect((await addPayment(user, paid.id, { kind: "PAYMENT", amount: 540, currency: "USD", method: "CASH", paidAt: D("2026-01-01") })).ok).toBe(true);
    const prices = async () => (await Promise.all([a, plain, manual, paid].map((b) => full(b.id)))).map((b) => b.priceAmount);
    expect(await prices()).toEqual([550, 500, 550, 550]);
    expect(await change(t.id, "LAND")).toMatchObject({ repriced: 1, notRepriced: 1 });
    expect(await prices()).toEqual([500, 500, 550, 550]);
    await applyAccommodation(t.id, a.id, { food: "1" }); // editing on land does not bring it back
    expect((await full(a.id)).priceAmount).toBe(500);
    expect((await auditTripPrices(t.id)).differs).toBe(1); // only the one who paid more
    expect(await change(t.id, "AIR")).toMatchObject({ repriced: 1, notRepriced: 0 });
    expect(await prices()).toEqual([550, 500, 550, 550]);
    expect((await auditTripPrices(t.id)).differs).toBe(0);
  });
});

describe("transport per pilgrim", () => {
  it("defaults: bus on land trips, flight on air trips", () => {
    expect(defaultMode("LAND")).toBe("BUS"); expect(defaultMode("AIR")).toBe("FLIGHT");
    expect(effectiveMode(null, "LAND")).toBe("BUS"); expect(effectiveMode("CAR", "LAND")).toBe("CAR");
    expect(transportText("BUS", { bus: { number: "2", name: null }, seatNo: 14 })).toBe("باص 2 / مقعد 14");
  });

  it("land trip: seated on a bus by default; car frees the seat; back to bus seats him again", async () => {
    const t = await db.trip.create({ data: { name: "بر", transportType: "LAND", capacity: 20 } });
    const car = await db.groundCar.create({ data: { tripId: t.id, label: "كيا" } });
    const b = await book(t.id);
    expect(b.seat?.busId).toBeTruthy(); expect(b.transport).toBeNull();
    expect((await setTransport(user, t.id, b.id, { mode: "CAR", carId: car.id })).ok).toBe(true);
    let after = await db.booking.findUniqueOrThrow({ where: { id: b.id }, include: { seat: true } });
    expect(after.transport).toBe("CAR"); expect(after.seat).toMatchObject({ busId: null, seatNo: null, carId: car.id });
    expect((await setTransport(user, t.id, b.id, { mode: "BUS" })).ok).toBe(true);
    after = await db.booking.findUniqueOrThrow({ where: { id: b.id }, include: { seat: true } });
    expect(after.transport).toBeNull(); // bus is the default of a land trip
    expect(after.seat?.busId).toBeTruthy(); expect(after.seat?.carId).toBeNull();
  });

  it("a car needs one of the trip's own cars; a flight must belong to the trip", async () => {
    const t = await db.trip.create({ data: { name: "بر", transportType: "LAND", capacity: 20 } });
    const other = await db.trip.create({ data: { name: "أخرى", transportType: "AIR", capacity: 20 } });
    const foreign = await db.groundCar.create({ data: { tripId: other.id, label: "x" } });
    const foreignFlight = await db.flight.create({ data: { tripId: other.id, flightNo: "EP1" } });
    const b = await book(t.id);
    expect((await setTransport(user, t.id, b.id, { mode: "CAR" })).ok).toBe(false);
    expect((await setTransport(user, t.id, b.id, { mode: "CAR", carId: foreign.id })).ok).toBe(false);
    expect((await setTransport(user, t.id, b.id, { mode: "FLIGHT", flightId: foreignFlight.id })).ok).toBe(false);
    expect((await setTransport(user, t.id, b.id, { mode: "boat" })).ok).toBe(false);
  });

  it("air trip: default is the flight; he can be put on a named flight, or on a bus", async () => {
    const t = await db.trip.create({ data: { name: "جو", transportType: "AIR", capacity: 20 } });
    const fl = await db.flight.create({ data: { tripId: t.id, flightNo: "EP123" } });
    const b = await book(t.id);
    expect(b.seat).toBeNull(); expect(effectiveMode(b.transport, "AIR")).toBe("FLIGHT");
    expect((await setTransport(user, t.id, b.id, { mode: "FLIGHT", flightId: fl.id })).ok).toBe(true);
    expect((await db.seatAssignment.findUniqueOrThrow({ where: { bookingId: b.id } })).flightId).toBe(fl.id);
    expect((await setTransport(user, t.id, b.id, { mode: "BUS" })).ok).toBe(true);
    const after = await db.booking.findUniqueOrThrow({ where: { id: b.id }, include: { seat: true } });
    expect(after.transport).toBe("BUS"); expect(after.seat?.busId).toBeTruthy(); expect(after.seat?.flightId).toBeNull();
  });
});
