import { describe, it, expect, beforeEach, afterAll } from "vitest";
import { db } from "@/server/db";
import { addPilgrimToTrips } from "@/server/bookings";
import { cancelBooking, moveToTrip } from "@/server/payments";
import { assignOfficeRooms, gatherGroupInOfficeRooms, moveOfficeMembers, createOfficeRoom, deleteOfficeRoom, moveOfficeMember, renumberOfficeRooms, rerunAssignment } from "./service";
import { roomLabel } from "@/domain/officeRooms";

const D = (s: string) => new Date(s + "T00:00:00Z");
const user = { id: "acc1", username: "acc", name: "المحاسب", role: "ACCOUNTANT" as const };
async function wipe() {
  await db.officeRoomMember.deleteMany(); await db.officeRoom.deleteMany();
  await db.payment.deleteMany(); await db.auditLog.deleteMany(); await db.roomAssignment.deleteMany(); await db.seatAssignment.deleteMany();
  await db.bookingGroupMember.deleteMany(); await db.familyGroup.deleteMany(); await db.booking.deleteMany(); await db.bus.deleteMany(); await db.tripPrice.deleteMany();
  await db.trip.deleteMany(); await db.pilgrim.deleteMany(); await db.agent.deleteMany();
}
beforeEach(wipe);
afterAll(wipe);

let n = 0;
const pilgrim = (o: { gender?: "MALE" | "FEMALE"; agentId?: string } = {}) => db.pilgrim.create({ data: { firstName: `م${++n}`, fatherName: "ب", grandfatherName: "ج", familyName: "د", gender: o.gender ?? "MALE", birthDate: D("1980-01-01"),
  passportNo: `A${String(40000000 + n)}`, enGivenName: "A", enSurname: "B", passportExpiry: D("2035-01-01"), agentId: o.agentId } });
const trip = (type: "AIR" | "LAND" = "AIR") => db.trip.create({ data: { name: "رحلة", transportType: type, capacity: 50 } });
const rooms = (tripId: string) => db.officeRoom.findMany({ where: { tripId }, include: { members: true }, orderBy: [{ code: "asc" }, { seq: "asc" }] });
const add = async (tripId: string, p: { id: string; agentId: string | null }) => { await addPilgrimToTrips(db, p.id, p.agentId, [tripId]); return db.booking.findFirstOrThrow({ where: { pilgrimId: p.id, tripId } }); };

describe("office rooms: automatic assignment", () => {
  it("every new booking lands in an office room; men and women apart; capacity respected", async () => {
    const t = await trip();
    const men = await Promise.all(Array.from({ length: 5 }, () => pilgrim()));
    const w = await pilgrim({ gender: "FEMALE" });
    for (const p of [...men, w]) await add(t.id, p);
    const rs = await rooms(t.id);
    expect(rs.reduce((s, r) => s + r.members.length, 0)).toBe(6);
    expect(rs.every((r) => r.members.length <= r.capacity)).toBe(true);
    expect(rs.filter((r) => r.category === "WOMEN")).toHaveLength(1);
    expect(rs.find((r) => r.category === "MEN")!.members).toHaveLength(4); // default capacity 4
    expect(rs.map(roomLabel).sort()).toEqual(["1", "2", "3"]);
  });

  it("capacity comes from the room type paid for", async () => {
    const t = await trip();
    const ps = await Promise.all(Array.from({ length: 3 }, () => pilgrim()));
    const bs = [];
    for (const p of ps) bs.push(await add(t.id, p));
    // the rooms were made without a type; pilgrims with a TRIPLE booking placed afterwards fill rooms of 3
    const t2 = await trip();
    const more = await Promise.all(Array.from({ length: 4 }, () => pilgrim()));
    for (const p of more) await db.booking.create({ data: { pilgrimId: p.id, tripId: t2.id, roomType: "TRIPLE" } });
    await assignOfficeRooms(db as never, t2.id).catch(() => null);
    await db.$transaction((tx) => assignOfficeRooms(tx, t2.id));
    const rs = await rooms(t2.id);
    expect(rs.map((r) => r.capacity).sort()).toEqual([3, 3]);
    expect(rs.every((r) => r.roomType === "TRIPLE")).toBe(true);
  });

  it("no agent letters on rooms: even an agent with a code gets plain numbers 1, 2…", async () => {
    const a = await db.agent.create({ data: { name: "أ", roomCode: "a" } });
    const t = await trip();
    for (let i = 0; i < 5; i++) await add(t.id, await pilgrim({ agentId: a.id }));
    await add(t.id, await pilgrim());
    const labels = (await rooms(t.id)).map(roomLabel).sort();
    expect(labels).toEqual(["1", "2", "3"]); // one agent per room on air: 4 + 1 of the agent, 1 plain
  });

  it("a cancelled booking frees its bed but the room keeps its number; the bed is reused", async () => {
    const t = await trip();
    const p1 = await pilgrim(), p2 = await pilgrim();
    const b1 = await add(t.id, p1); await add(t.id, p2);
    expect((await cancelBooking(user, b1.id, "اختبار")).ok).toBe(true);
    let rs = await rooms(t.id);
    expect(rs).toHaveLength(1); expect(rs[0].members).toHaveLength(1);
    await add(t.id, await pilgrim());
    rs = await rooms(t.id);
    expect(rs).toHaveLength(1); expect(rs[0].members).toHaveLength(2);
    await add(t.id, await pilgrim()); await add(t.id, await pilgrim()); await add(t.id, await pilgrim()); // 5th pilgrim opens room 2
    expect((await rooms(t.id)).map((r) => r.seq).sort()).toEqual([1, 2]);
  });

  it("moving a pilgrim to another trip leaves the old room and is assigned in the new trip", async () => {
    const t1 = await trip(), t2 = await trip();
    const p = await pilgrim();
    const b = await add(t1.id, p);
    const r = await moveToTrip(user, b.id, t2.id);
    expect(r.ok).toBe(true);
    expect((await rooms(t1.id))[0].members).toHaveLength(0);
    expect((await rooms(t2.id)).reduce((s, x) => s + x.members.length, 0)).toBe(1);
  });
});

describe("office rooms: manual changes", () => {
  it("manual move (MANUAL), capacity and lock rules, warnings never move anyone", async () => {
    const t = await trip();
    const b: Awaited<ReturnType<typeof add>>[] = [];
    for (let i = 0; i < 5; i++) b.push(await add(t.id, await pilgrim()));
    const rs = await rooms(t.id);
    const [full, other] = [rs.find((r) => r.members.length === 4)!, rs.find((r) => r.members.length === 1)!];
    expect((await db.$transaction((tx) => moveOfficeMember(tx, t.id, b[4].id, full.id)))).toEqual({ ok: false, error: "الغرفة ممتلئة" });
    expect((await db.$transaction((tx) => moveOfficeMember(tx, t.id, full.members[0].bookingId, other.id))).ok).toBe(true);
    expect((await db.officeRoomMember.findUniqueOrThrow({ where: { bookingId: full.members[0].bookingId } })).assignedBy).toBe("MANUAL");
    await db.officeRoom.update({ where: { id: other.id }, data: { locked: true } });
    expect((await db.$transaction((tx) => moveOfficeMember(tx, t.id, full.members[1].bookingId, other.id)))).toEqual({ ok: false, error: "الغرفة مقفلة" });
    // a woman dragged into a men's room: allowed, shown as a warning, nobody is moved
    const w = await add(t.id, await pilgrim({ gender: "FEMALE" }));
    const menRoom = (await rooms(t.id)).find((r) => r.category === "MEN" && !r.locked && r.members.length < r.capacity)!;
    expect((await db.$transaction((tx) => moveOfficeMember(tx, t.id, w.id, menRoom.id))).ok).toBe(true);
    expect((await db.officeRoomMember.findUniqueOrThrow({ where: { bookingId: w.id } })).officeRoomId).toBe(menRoom.id);
  });

  it("re-run keeps locked rooms and MANUAL members, re-places only the AUTO members of unlocked rooms", async () => {
    const t = await trip();
    const bs = [];
    for (let i = 0; i < 6; i++) bs.push(await add(t.id, await pilgrim()));
    const rs = await rooms(t.id);
    const lockedRoom = rs[0];
    await db.officeRoom.update({ where: { id: lockedRoom.id }, data: { locked: true } });
    const manual = rs[1].members[0];
    await db.officeRoomMember.update({ where: { id: manual.id }, data: { assignedBy: "MANUAL" } });
    await db.$transaction((tx) => rerunAssignment(tx, t.id));
    const after = await rooms(t.id);
    expect(after.find((r) => r.id === lockedRoom.id)!.members.map((m) => m.bookingId).sort()).toEqual(lockedRoom.members.map((m) => m.bookingId).sort());
    expect((await db.officeRoomMember.findUniqueOrThrow({ where: { bookingId: manual.bookingId } })).officeRoomId).toBe(rs[1].id);
    expect(after.reduce((s, r) => s + r.members.length, 0)).toBe(6);
  });

  it("new room, delete only when empty, admin renumber closes gaps", async () => {
    const t = await trip();
    for (let i = 0; i < 9; i++) await add(t.id, await pilgrim()); // rooms 1,2,3
    await db.$transaction((tx) => createOfficeRoom(tx, t.id));
    let rs = await rooms(t.id);
    expect(rs).toHaveLength(4);
    expect((await db.$transaction((tx) => deleteOfficeRoom(tx, t.id, rs[0].id))).ok).toBe(false); // has pilgrims
    const empty = rs.find((r) => r.members.length === 0)!;
    expect((await db.$transaction((tx) => deleteOfficeRoom(tx, t.id, empty.id))).ok).toBe(true);
    await db.officeRoom.update({ where: { id: rs[2].id }, data: { seq: 9 } });
    await db.$transaction((tx) => renumberOfficeRooms(tx, t.id));
    rs = await rooms(t.id);
    expect(rs.map((r) => r.seq).sort()).toEqual([1, 2, 3]);
  });

  it("a group formed later is gathered into one office room automatically, hand-placed and locked members stay", async () => {
    const t = await trip();
    const ps = [] as { id: string }[];
    for (let i = 0; i < 6; i++) ps.push(await pilgrim());
    const bookings: string[] = [];
    for (const p of ps) { await addPilgrimToTrips(db, p.id, null, [t.id]); bookings.push((await db.booking.findFirstOrThrow({ where: { pilgrimId: p.id, tripId: t.id } })).id); }
    await db.booking.updateMany({ where: { id: { in: bookings } }, data: { roomType: "QUAD" } });
    const roomOf = async (id: string) => (await db.officeRoomMember.findUniqueOrThrow({ where: { bookingId: id } })).officeRoomId;
    // 6 men: a room of 4 and a room of 2. Make the first and the last a family: they must end up together.
    expect(await roomOf(bookings[0])).not.toBe(await roomOf(bookings[5]));
    const g = await db.familyGroup.create({ data: { kind: "FAMILY" } });
    await db.bookingGroupMember.createMany({ data: [{ bookingId: bookings[0], groupId: g.id, isHead: true }, { bookingId: bookings[5], groupId: g.id }] });
    await db.$transaction((tx) => gatherGroupInOfficeRooms(tx, t.id, g.id));
    expect(await roomOf(bookings[0])).toBe(await roomOf(bookings[5]));
    // a member placed by hand is not taken away
    const g2 = await db.familyGroup.create({ data: { kind: "FAMILY" } });
    await db.officeRoomMember.update({ where: { bookingId: bookings[2] }, data: { assignedBy: "MANUAL" } });
    const before = await roomOf(bookings[2]);
    await db.bookingGroupMember.createMany({ data: [{ bookingId: bookings[2], groupId: g2.id, isHead: true }, { bookingId: bookings[3], groupId: g2.id }] });
    await db.$transaction((tx) => gatherGroupInOfficeRooms(tx, t.id, g2.id));
    expect(await roomOf(bookings[2])).toBe(before);
  });

  it("moving several pilgrims at once: to a room, to a new room, out; all or nothing", async () => {
    const t = await trip();
    const ids: string[] = [];
    for (let i = 0; i < 6; i++) { const p = await pilgrim(); await addPilgrimToTrips(db, p.id, null, [t.id]); ids.push((await db.booking.findFirstOrThrow({ where: { pilgrimId: p.id, tripId: t.id } })).id); }
    await db.booking.updateMany({ where: { id: { in: ids } }, data: { roomType: "DOUBLE" } });
    await db.officeRoomMember.deleteMany({ where: { officeRoom: { tripId: t.id } } }); await db.officeRoom.deleteMany({ where: { tripId: t.id } });
    await db.$transaction((tx) => assignOfficeRooms(tx, t.id)); // 3 rooms of 2
    const roomOf = async (id: string) => (await db.officeRoomMember.findUniqueOrThrow({ where: { bookingId: id } })).officeRoomId;
    const r0 = await roomOf(ids[0]), r1 = await roomOf(ids[2]);
    expect(r0).not.toBe(r1);
    // a room of 2 that is full cannot take 2 more: nothing moves
    const bad = await db.$transaction((tx) => moveOfficeMembers(tx, t.id, [ids[2], ids[3]], r0));
    expect(bad.ok).toBe(false);
    expect(await roomOf(ids[2])).toBe(r1);
    // a new room for two of them
    const ok = await db.$transaction((tx) => moveOfficeMembers(tx, t.id, [ids[0], ids[2]], "new"));
    expect(ok.ok).toBe(true);
    expect(await roomOf(ids[0])).toBe(await roomOf(ids[2]));
    // a locked source room refuses
    await db.officeRoom.update({ where: { id: await roomOf(ids[4]) }, data: { locked: true } });
    expect((await db.$transaction((tx) => moveOfficeMembers(tx, t.id, [ids[4]], "none"))).ok).toBe(false);
    // out of every room
    expect((await db.$transaction((tx) => moveOfficeMembers(tx, t.id, [ids[0]], "none"))).ok).toBe(true);
    expect(await db.officeRoomMember.count({ where: { bookingId: ids[0] } })).toBe(0);
  });
});

describe("office rooms: a family always shares one room", () => {
  const roomOf = async (id: string) => (await db.officeRoomMember.findUniqueOrThrow({ where: { bookingId: id } })).officeRoomId;
  it("members added later and edited later end up with their head", async () => {
    const { createPilgrimWithTrips } = await import("@/server/pilgrims");
    const t = await trip("LAND");
    const base = { firstName: "ن", fatherName: "ب", grandfatherName: "ج", familyName: "د", gender: "MALE" as const, birthDate: D("1980-01-01"), passportExpiry: D("2035-01-01"), enGivenName: "A", enSurname: "B", passportType: "IRAQI" as const, nationality: "IRAQI" };
    const mk = (no: string) => ({ ...base, passportNo: no }) as never;
    const r1 = await createPilgrimWithTrips(user as never, mk("A50000001"), [t.id], {}, { [t.id]: { isHead: true, headOf: "" } });
    const head = (r1 as { bookingIds: Record<string, string> }).bookingIds[t.id];
    // a stranger takes the next place, then a family member is added: he must join the head, not the stranger's room
    const stranger = await pilgrim(); await add(t.id, stranger);
    const r2 = await createPilgrimWithTrips(user as never, mk("A50000002"), [t.id], {}, { [t.id]: { isHead: false, headOf: head } });
    const member = (r2 as { bookingIds: Record<string, string> }).bookingIds[t.id];
    expect(await roomOf(member)).toBe(await roomOf(head));
    // each one was alone before the link: linking an existing booking (older data) and pressing «وزّع تلقائياً» gathers them
    const p3 = await pilgrim(); const b3 = await add(t.id, p3);
    const p4 = await pilgrim(); const b4 = await add(t.id, p4);
    const g = await db.familyGroup.create({ data: { kind: "FAMILY" } });
    await db.bookingGroupMember.createMany({ data: [{ bookingId: b3.id, groupId: g.id, isHead: true }, { bookingId: b4.id, groupId: g.id }] });
    await db.$transaction((tx) => rerunAssignment(tx, t.id));
    expect(await roomOf(b3.id)).toBe(await roomOf(b4.id));
  });

  it("changing a family member's room type moves the whole family together", async () => {
    const { applyAccommodation } = await import("@/server/accommodation");
    const t = await trip("LAND");
    const p1 = await pilgrim(); const b1 = await add(t.id, p1);
    const p2 = await pilgrim(); const b2 = await add(t.id, p2);
    await db.booking.updateMany({ where: { id: { in: [b1.id, b2.id] } }, data: { priceManual: true, priceAmount: 800 } }); await db.booking.update({ where: { id: b1.id }, data: { roomType: "DOUBLE" } });
    const g = await db.familyGroup.create({ data: { kind: "FAMILY" } });
    await db.bookingGroupMember.createMany({ data: [{ bookingId: b1.id, groupId: g.id, isHead: true }, { bookingId: b2.id, groupId: g.id }] });
    await db.officeRoomMember.deleteMany(); await db.officeRoom.deleteMany();
    await db.$transaction(async (tx) => { await assignOfficeRooms(tx, t.id, [b1.id]); await db.$executeRawUnsafe("select 1"); });
    await db.$transaction((tx) => assignOfficeRooms(tx, t.id, [b2.id]));
    // force them apart (as old data had them), both AUTO
    const r = await db.officeRoom.create({ data: { tripId: t.id, seq: 99, capacity: 4, category: "MEN" } });
    await db.officeRoomMember.update({ where: { bookingId: b2.id }, data: { officeRoomId: r.id } });
    expect(await roomOf(b1.id)).not.toBe(await roomOf(b2.id));
    const res = await applyAccommodation(t.id, b2.id, { roomType: "DOUBLE" } as never);
    expect(res.ok).toBe(true);
    expect(await roomOf(b1.id)).toBe(await roomOf(b2.id));
  });

  it("a new Makkah hotel moves an automatically placed pilgrim to a room of that hotel; سداسية and سباعية rooms hold 6 and 7", async () => {
    const { applyAccommodation } = await import("@/server/accommodation");
    const t = await trip("LAND");
    const h1 = await db.hotel.create({ data: { officialName: "H1", city: "MAKKAH" } }), h2 = await db.hotel.create({ data: { officialName: "H2", city: "MAKKAH" } });
    const th1 = await db.tripHotel.create({ data: { tripId: t.id, hotelId: h1.id, prices: { create: [{ roomType: "SEPT", amount: 300 }] } } });
    const th2 = await db.tripHotel.create({ data: { tripId: t.id, hotelId: h2.id, prices: { create: [{ roomType: "SEPT", amount: 320 }, { roomType: "SEXT", amount: 340 }] } } });
    const p = await pilgrim(); const b = await add(t.id, p);
    await db.booking.update({ where: { id: b.id }, data: { priceManual: true, priceAmount: 300 } });
    expect((await applyAccommodation(t.id, b.id, { makkahHotelId: h1.id, roomType: "SEPT" } as never)).ok).toBe(true);
    let m = await db.officeRoomMember.findUniqueOrThrow({ where: { bookingId: b.id }, include: { officeRoom: true } });
    expect(m.officeRoom.tripHotelId).toBe(th1.id);
    expect(m.officeRoom.capacity).toBe(7);
    expect((await applyAccommodation(t.id, b.id, { makkahHotelId: h2.id, roomType: "SEXT" } as never)).ok).toBe(true);
    m = await db.officeRoomMember.findUniqueOrThrow({ where: { bookingId: b.id }, include: { officeRoom: true } });
    expect(m.officeRoom.tripHotelId).toBe(th2.id);
    expect(m.officeRoom.capacity).toBe(6);
  });
});
