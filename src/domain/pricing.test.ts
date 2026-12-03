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
describe("child and infant discounts", () => {
  const base = { table, roomType: "DOUBLE" as const, noHousing: false, sarfByPilgrim: false, sarfAmount: null };
  it("an infant / a child gets the trip's own amount off; an adult and a trip without an amount are unchanged", () => {
    expect(computePrice({ ...base, ageGroup: "INFANT", infantDiscount: 100, childDiscount: 50 })).toMatchObject({ amount: 400, ageDiscount: 100 });
    expect(computePrice({ ...base, ageGroup: "CHILD", infantDiscount: 100, childDiscount: 50 })).toMatchObject({ amount: 450, ageDiscount: 50 });
    expect(computePrice({ ...base, ageGroup: "ADULT", infantDiscount: 100, childDiscount: 50 })).toMatchObject({ amount: 500, ageDiscount: 0 });
    expect(computePrice({ ...base, ageGroup: "INFANT", infantDiscount: null })).toMatchObject({ amount: 500, ageDiscount: 0 });
    expect(computePrice({ ...base })).toMatchObject({ amount: 500, ageDiscount: 0 }); // age unknown = adult
  });
  it("adds to the no-food discount, keeps cents, never goes below zero", () => {
    expect(computePrice({ ...base, withFood: false, noFoodDiscount: 25, ageGroup: "INFANT", infantDiscount: 100.5 })).toMatchObject({ amount: 374.5, foodDiscount: 25, ageDiscount: 100.5 });
    expect(computePrice({ ...base, ageGroup: "INFANT", infantDiscount: 9999 })).toMatchObject({ amount: 0 });
  });
});
describe("discount parts (the «الخصم» column)", () => {
  const t = { noFoodDiscount: 25, childDiscount: 50, infantDiscount: 100 };
  it("lists each reason with its amount", () => {
    expect(discountParts({ withFood: true, ageGroup: "ADULT" }, t)).toEqual([]);
    expect(discountParts({ withFood: false, ageGroup: "INFANT" }, t)).toEqual([{ reason: "بدون طعام", amount: 25 }, { reason: "رضيع", amount: 100 }]);
    expect(discountParts({ withFood: true, ageGroup: "CHILD" }, t)).toEqual([{ reason: "طفل", amount: 50 }]);
    expect(totalDiscount({ withFood: false, ageGroup: "CHILD" }, t)).toBe(75);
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
