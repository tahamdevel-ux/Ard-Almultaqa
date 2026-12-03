import { describe, it, expect, beforeEach, afterAll } from "vitest";
import { db } from "./db";
import { addFamilyPayment, familyAccount } from "./payments";

const user = { id: "acc1", username: "acc", name: "المحاسب", role: "ACCOUNTANT" as const };
const D = (s: string) => new Date(s + "T00:00:00Z");
async function wipe() {
  await db.payment.deleteMany(); await db.auditLog.deleteMany(); await db.seatAssignment.deleteMany(); await db.bookingGroupMember.deleteMany(); await db.familyGroup.deleteMany();
  await db.booking.deleteMany(); await db.bus.deleteMany(); await db.tripPrice.deleteMany(); await db.trip.deleteMany(); await db.pilgrim.deleteMany();
}
beforeEach(wipe);
afterAll(wipe);

async function family(prices: (number | null)[]) {
  const trip = await db.trip.create({ data: { name: "رحلة", transportType: "AIR", capacity: 20 } });
  const g = await db.familyGroup.create({ data: { kind: "FAMILY" } });
  const ids: string[] = [];
  for (let i = 0; i < prices.length; i++) {
    const p = await db.pilgrim.create({ data: { firstName: `فرد${i}`, fatherName: "ب", grandfatherName: "ج", familyName: "د", gender: "MALE", birthDate: D("1980-01-01"), passportNo: `F${i}-${Date.now()}`, enGivenName: "A", enSurname: "B", passportExpiry: D("2032-01-01") } });
    const b = await db.booking.create({ data: { pilgrimId: p.id, tripId: trip.id, priceAmount: prices[i], priceCurrency: "USD" } });
    await db.bookingGroupMember.create({ data: { bookingId: b.id, groupId: g.id, isHead: i === 0 } });
    ids.push(b.id);
  }
  return { g, ids };
}

describe("family account", () => {
  it("sums prices and payments of all members, head first", async () => {
    const { g, ids } = await family([1000, 800, 800]);
    await addFamilyPayment(user, g.id, { amount: 500, currency: "USD", method: "CASH", paidAt: D("2026-10-01") });
    const a = (await familyAccount(g.id))!;
    expect(a.members[0].isHead).toBe(true);
    expect(a.totals).toEqual([{ currency: "USD", price: 2600, paid: 500, balance: 2100 }]);
    expect(a.members.find((m) => m.bookingId === ids[0])!.paid).toBe(500); // head's own balance takes it first
  });

  it("splits a payment over members up to what each owes; every member gets his own receipt", async () => {
    const { g, ids } = await family([1000, 800, 800]);
    const r = await addFamilyPayment(user, g.id, { amount: 1500, currency: "USD", method: "CASH", paidAt: D("2026-10-01") });
    expect(r.ok).toBe(true);
    const pays = await db.payment.findMany({ where: { bookingId: { in: ids } }, orderBy: { receiptNo: "asc" } });
    expect(pays.map((p) => p.amount)).toEqual([1000, 500]);
    expect(new Set(pays.map((p) => p.receiptNo)).size).toBe(2);
    // the family page lists each member's own receipts, and the result says how many members were paid
    expect((r as { parts?: number }).parts).toBe(2);
    const acc = (await familyAccount(g.id))!;
    const byBooking = new Map(acc.members.map((m) => [m.bookingId, m.receipts]));
    expect(byBooking.get(ids[0])!.map((x) => x.receiptNo)).toEqual([pays[0].receiptNo]);
    expect(byBooking.get(ids[1])!.map((x) => x.receiptNo)).toEqual([pays[1].receiptNo]);
    expect(byBooking.get(ids[2])).toEqual([]); // nothing was paid for him
  });

  it("the payments of one family payment share a batch; each receipt names the family and the whole amount; one PDF holds them all", async () => {
    const { renderBatchReceipts, receiptHtml } = await import("@/outputs/render");
    const { g, ids } = await family([1000, 800, 800]);
    const r = await addFamilyPayment(user, g.id, { amount: 1500, currency: "USD", method: "CASH", paidAt: D("2026-10-01") });
    const batchId = (r as { batchId?: string }).batchId!;
    expect(batchId).toBeTruthy();
    const pays = await db.payment.findMany({ where: { bookingId: { in: ids } }, orderBy: { receiptNo: "asc" } });
    expect(pays.every((p) => p.batchId === batchId && (p.batchLabel ?? "").startsWith("حساب أسرة"))).toBe(true);
    const html = await receiptHtml(pays[0].id);
    expect(html).toContain("ضمن دفعة جماعية");
    expect(html).toContain("حساب أسرة");
    expect(html).toContain("إجمالي الدفعة الجماعية");
    expect(html).toContain("$1,500");
    const pdf = await renderBatchReceipts(pays.map((p) => p.id));
    expect(pdf.subarray(0, 4).toString()).toBe("%PDF");
    expect((pdf.toString("latin1").match(/\/Type\s*\/Page[^s]/g) ?? []).length).toBe(2); // one page per member
    // a payment of one pilgrim alone has no batch
    const solo = await family([50]);
    const { addPayment } = await import("./payments");
    const one = await addPayment(user, solo.ids[0], { kind: "PAYMENT", amount: 10, currency: "USD", method: "CASH", paidAt: D("2026-10-01") });
    expect((await db.payment.findUniqueOrThrow({ where: { id: (one as { id: string }).id } })).batchId).toBeNull();
  });

  it("refuses more than the family still owes", async () => {
    const { g } = await family([100, 100]);
    expect((await addFamilyPayment(user, g.id, { amount: 201, currency: "USD", method: "CASH", paidAt: D("2026-10-01") })).ok).toBe(false);
    expect(await db.payment.count()).toBe(0);
  });

  it("is all-or-nothing: if one member's payment fails nothing is recorded", async () => {
    const { g } = await family([100, 100]);
    // a fractional rate fails on the first member's payment; no receipt may be left behind
    const r = await addFamilyPayment(user, g.id, { amount: 140000, currency: "IQD", rate: 1400.5, method: "CASH", paidAt: D("2026-10-01") });
    expect(r.ok).toBe(false);
    expect(await db.payment.count()).toBe(0);
  });

  it("splits cents exactly and a dinar payment clears a balance with cents", async () => {
    const { g, ids } = await family([100.5, 50.25]);
    expect((await addFamilyPayment(user, g.id, { amount: 150.75, currency: "USD", method: "CASH", paidAt: D("2026-10-01") })).ok).toBe(true);
    expect((await familyAccount(g.id))!.totals).toEqual([{ currency: "USD", price: 150.75, paid: 150.75, balance: 0 }]);
    const pays = await db.payment.findMany({ where: { bookingId: { in: ids } }, orderBy: { receiptNo: "asc" } });
    expect(pays.map((p) => p.amount)).toEqual([100.5, 50.25]);
    // a balance of $33.33 is cleared by exactly 46,662 dinars at 1400 (this used to leave a fraction behind)
    const f2 = await family([33.33]);
    expect((await addFamilyPayment(user, f2.g.id, { amount: 46662, currency: "IQD", rate: 1400, method: "CASH", paidAt: D("2026-10-01") })).ok).toBe(true);
    expect((await familyAccount(f2.g.id))!.totals[0].balance).toBe(0);
  });

  it("dinar payments at a rate are converted and split", async () => {
    const { g } = await family([100, 100]);
    const r = await addFamilyPayment(user, g.id, { amount: 210000, currency: "IQD", rate: 1400, method: "CASH", paidAt: D("2026-10-01") }); // = $150
    expect(r.ok).toBe(true);
    const a = (await familyAccount(g.id))!;
    expect(a.totals[0].paid).toBe(150);
    expect((await addFamilyPayment(user, g.id, { amount: 5000, currency: "IQD", method: "CASH", paidAt: D("2026-10-01") })).ok).toBe(false); // no rate
  });
});
