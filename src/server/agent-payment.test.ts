import { describe, it, expect, beforeEach, afterAll } from "vitest";
import { db } from "./db";
import { addAgentPayment, agentOpenBookings } from "./payments";
import { accountsOverview } from "./accounts";
import { agentStatementData } from "@/outputs/viewmodels";

const D = (s: string) => new Date(s + "T00:00:00Z");
const user = { id: "u1", username: "a", name: "المحاسب", role: "ACCOUNTANT" as const };
async function wipe() {
  await db.payment.deleteMany(); await db.auditLog.deleteMany(); await db.seatAssignment.deleteMany(); await db.booking.deleteMany(); await db.bus.deleteMany();
  await db.tripAgentCommission.deleteMany(); await db.trip.deleteMany(); await db.pilgrim.deleteMany(); await db.agent.deleteMany();
}
beforeEach(wipe); afterAll(wipe);
let n = 0;
const pilgrim = (agentId: string) => db.pilgrim.create({ data: { firstName: `م${++n}`, fatherName: "ب", grandfatherName: "ج", familyName: "د", gender: "MALE", birthDate: D("1980-01-01"), passportNo: `A${String(96000000 + n)}`, enGivenName: "A", enSurname: "B", passportExpiry: D("2035-01-01"), agentId } });
const base = { method: "CASH" as const, paidAt: D("2026-12-01") };

async function setup() {
  const agent = await db.agent.create({ data: { name: "وكيل", phones: [] } });
  const old = await db.trip.create({ data: { name: "قديمة", transportType: "AIR", capacity: 9, agentCommission: 25, createdAt: new Date("2026-01-01T00:00:00Z") } });
  const neu = await db.trip.create({ data: { name: "جديدة", transportType: "AIR", capacity: 9, agentCommission: 25, createdAt: new Date("2026-02-01T00:00:00Z") } });
  const b: string[] = [];
  for (const [t, price] of [[old, 475], [old, 475], [neu, 475]] as const) {
    const p = await pilgrim(agent.id);
    b.push((await db.booking.create({ data: { pilgrimId: p.id, tripId: t.id, agentId: agent.id, priceAmount: price } })).id);
  }
  return { agent, old, neu, b };
}

describe("a lump-sum payment from an agent", () => {
  it("is split over his pilgrims that still owe (after the 25 commission each), oldest trip first, one receipt per pilgrim", async () => {
    const { agent, b } = await setup();
    expect((await agentOpenBookings(agent.id)).map((x) => x.balance)).toEqual([450, 450, 450]);
    const r = await addAgentPayment(user as never, agent.id, { amount: 1000, currency: "USD", ...base });
    expect(r.ok).toBe(true); expect((r as { parts?: number }).parts).toBe(3);
    const paid = async (id: string) => (await db.payment.findMany({ where: { bookingId: id } })).reduce((n, p) => n + Number(p.credited), 0);
    expect([await paid(b[0]), await paid(b[1]), await paid(b[2])]).toEqual([450, 450, 100]); // the newest trip takes what is left
    const pays = await db.payment.findMany({ where: { booking: { agentId: agent.id } } });
    expect(pays.every((p) => p.source === "AGENT" && p.sourceAgentId === agent.id && p.kind === "PAYMENT")).toBe(true);
    expect(new Set(pays.map((p) => p.receiptNo)).size).toBe(3);
    // accounts screen and agent statement agree: 1350 due after commission, 1000 received, 350 left
    const row = (await accountsOverview({ period: "all" })).agentRows[0];
    expect(row).toMatchObject({ net: 1350, remainingNet: 350, viaAgent: 1000 });
    expect((await agentStatementData(agent.id)).sum.dueToCompany).toBe(350);
  });

  it("can be limited to one trip, refuses more than the agent owes, never half-saves", async () => {
    const { agent, neu, b } = await setup();
    expect((await addAgentPayment(user as never, agent.id, { amount: 450, currency: "USD", tripId: neu.id, ...base })).ok).toBe(true);
    expect(await db.payment.count({ where: { bookingId: b[2] } })).toBe(1);
    expect(await db.payment.count({ where: { bookingId: { in: [b[0], b[1]] } } })).toBe(0);
    const tooMuch = await addAgentPayment(user as never, agent.id, { amount: 901, currency: "USD", ...base });
    expect(tooMuch.ok).toBe(false);
    expect(await db.payment.count()).toBe(1);
    expect((await addAgentPayment(user as never, agent.id, { amount: 900, currency: "USD", ...base })).ok).toBe(true);
    expect(await agentOpenBookings(agent.id)).toHaveLength(0);
    expect((await addAgentPayment(user as never, agent.id, { amount: 10, currency: "USD", ...base })).ok).toBe(false); // nothing left
  });

  it("a dinar payment needs the rate and is converted per pilgrim", async () => {
    const { agent } = await setup();
    expect((await addAgentPayment(user as never, agent.id, { amount: 1400000, currency: "IQD", ...base })).ok).toBe(false); // no rate
    const r = await addAgentPayment(user as never, agent.id, { amount: 1400000, currency: "IQD", rate: 1400, ...base });
    expect(r.ok).toBe(true); // = $1000
    expect((await accountsOverview({ period: "all" })).agentRows[0]).toMatchObject({ viaAgent: 1000, remainingNet: 350 });
  });
});
