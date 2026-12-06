import { describe, expect, it } from "vitest";
import { computePrice, discountParts, noHousingError, resolveCommission, totalDiscount } from "./pricing";

const table = { prices: { DOUBLE: 500, TRIPLE: 450 }, noHousingPrice: 300 };
describe("computePrice", () => {
  it("room price of the hotel", () => expect(computePrice({ table, roomType: "DOUBLE", noHousing: false, sarfByPilgrim: false, sarfAmount: 50 })).toEqual({ ok: true, amount: 500, sarf: 0, foodDiscount: 0, ageDiscount: 0 }));
  it("adds sarf only when the pilgrim pays it", () => expect(computePrice({ table, roomType: "TRIPLE", noHousing: false, sarfByPilgrim: true, sarfAmount: 50 })).toEqual({ ok: true, amount: 500, sarf: 50, foodDiscount: 0, ageDiscount: 0 }));
  it("no-housing price ignores room type", () => expect(computePrice({ table, roomType: null, noHousing: true, sarfByPilgrim: false, sarfAmount: null })).toEqual({ ok: true, amount: 300, sarf: 0, foodDiscount: 0, ageDiscount: 0 }));
  it("errors", () => {
    expect(computePrice({ table: null, roomType: "DOUBLE", noHousing: false, sarfByPilgrim: false, sarfAmount: null }).ok).toBe(false);
    expect(computePrice({ table, roomType: "QUAD", noHousing: false, sarfByPilgrim: false, sarfAmount: null }).ok).toBe(false);
    expect(computePrice({ table: { prices: {}, noHousingPrice: null }, roomType: null, noHousing: true, sarfByPilgrim: false, sarfAmount: null }).ok).toBe(false);
    expect(computePrice({ table, roomType: null, noHousing: false, sarfByPilgrim: false, sarfAmount: null }).ok).toBe(false);
  });
});
describe("no-food discount", () => {
  it("is taken off only when the pilgrim has no food, and only when the trip sets it", () => {
    const base = { table, roomType: "DOUBLE" as const, noHousing: false, sarfByPilgrim: false, sarfAmount: null };
    expect(computePrice({ ...base, withFood: false, noFoodDiscount: 25 })).toEqual({ ok: true, amount: 475, sarf: 0, foodDiscount: 25, ageDiscount: 0 });
    expect(computePrice({ ...base, withFood: true, noFoodDiscount: 25 })).toEqual({ ok: true, amount: 500, sarf: 0, foodDiscount: 0, ageDiscount: 0 });
    expect(computePrice({ ...base, withFood: false, noFoodDiscount: null })).toEqual({ ok: true, amount: 500, sarf: 0, foodDiscount: 0, ageDiscount: 0 });
    expect(computePrice({ ...base })).toEqual({ ok: true, amount: 500, sarf: 0, foodDiscount: 0, ageDiscount: 0 }); // food unknown = with food
  });
  it("works with sarf and no-housing, with cents, and never goes below zero", () => {
    expect(computePrice({ table, roomType: "TRIPLE", noHousing: false, sarfByPilgrim: true, sarfAmount: 50, withFood: false, noFoodDiscount: 12.5 })).toMatchObject({ amount: 487.5, sarf: 50, foodDiscount: 12.5, ageDiscount: 0 });
    expect(computePrice({ table, roomType: null, noHousing: true, sarfByPilgrim: false, sarfAmount: null, withFood: false, noFoodDiscount: 40 })).toMatchObject({ amount: 260 });
    expect(computePrice({ table, roomType: "DOUBLE", noHousing: false, sarfByPilgrim: false, sarfAmount: null, withFood: false, noFoodDiscount: 9999 })).toMatchObject({ amount: 0 });
  });
});
describe("child and infant prices", () => {
  const base = { table, roomType: "DOUBLE" as const, noHousing: false, sarfByPilgrim: false, sarfAmount: null };
  it("an infant / a child pays the trip's own price instead of the room price; an adult and a trip without a price are unchanged", () => {
    expect(computePrice({ ...base, ageGroup: "INFANT", infantPrice: 100, childPrice: 300 })).toMatchObject({ amount: 100 });
    expect(computePrice({ ...base, ageGroup: "CHILD", infantPrice: 100, childPrice: 300 })).toMatchObject({ amount: 300 });
    expect(computePrice({ ...base, ageGroup: "ADULT", infantPrice: 100, childPrice: 300 })).toMatchObject({ amount: 500 });
    expect(computePrice({ ...base, ageGroup: "INFANT", infantPrice: null })).toMatchObject({ amount: 500 });
    expect(computePrice({ ...base })).toMatchObject({ amount: 500 }); // age unknown = adult
    expect(computePrice({ ...base, roomType: null, ageGroup: "CHILD", childPrice: 300 })).toMatchObject({ amount: 300 }); // no room type needed
    expect(computePrice({ ...base, ageGroup: "INFANT", infantPrice: 0 })).toMatchObject({ amount: 0 }); // a free infant
  });
  it("still takes the no-food discount and adds sarf; keeps cents", () => {
    expect(computePrice({ ...base, withFood: false, noFoodDiscount: 25, ageGroup: "INFANT", infantPrice: 100.5 })).toMatchObject({ amount: 75.5, foodDiscount: 25 });
    expect(computePrice({ ...base, sarfByPilgrim: true, sarfAmount: 50, ageGroup: "CHILD", childPrice: 300 })).toMatchObject({ amount: 350, sarf: 50 });
  });
  it("installments (أقساط): the account is zero whatever the room, age or sarf", () => {
    expect(computePrice({ ...base, installments: true })).toEqual({ ok: true, amount: 0, sarf: 0, foodDiscount: 0, ageDiscount: 0 });
    expect(computePrice({ ...base, installments: true, sarfByPilgrim: true, sarfAmount: 50, ageGroup: "CHILD", childPrice: 300 })).toMatchObject({ amount: 0, sarf: 0 });
    expect(computePrice({ ...base, installments: false })).toMatchObject({ amount: 500 });
  });
});
describe("discount parts (the «الخصم» column)", () => {
  const t = { noFoodDiscount: 25, childPrice: 300, infantPrice: 100 };
  it("lists the no-food discount only (a child / infant price is a price, not a discount)", () => {
    expect(discountParts({ withFood: true, ageGroup: "ADULT" }, t)).toEqual([]);
    expect(discountParts({ withFood: false, ageGroup: "INFANT" }, t)).toEqual([{ reason: "بدون طعام", amount: 25 }]);
    expect(discountParts({ withFood: true, ageGroup: "CHILD" }, t)).toEqual([]);
    expect(totalDiscount({ withFood: false, ageGroup: "CHILD" }, t)).toBe(25);
  });
});
describe("commission / no housing", () => {
  it("resolves", () => { expect(resolveCommission(20, 10)).toBe(20); expect(resolveCommission(null, 10)).toBe(10); expect(resolveCommission(undefined, null)).toBe(0); expect(resolveCommission(0, 10)).toBe(0); });
  it("no-housing head rules", () => {
    expect(noHousingError({ hasHead: false, headBookingHotelId: null, hotelId: "a" })).not.toBeNull();
    expect(noHousingError({ hasHead: true, headBookingHotelId: "b", hotelId: "a" })).not.toBeNull();
    expect(noHousingError({ hasHead: true, headBookingHotelId: "a", hotelId: "a" })).toBeNull();
  });
});
