"use server";
import { syncFamilyDiscounts } from "@/server/discounts";
import { linkBookings, unlinkBookings } from "@/server/links";
import { isMoney, round2 } from "@/domain/money";
import { revalidatePath } from "next/cache";
import { db } from "@/server/db";
import { AuthError, requirePermission, type SessionUser } from "@/server/auth";
import { normalizePassportNo } from "@/domain/passport";
import { checkPhone } from "@/domain/identity";
import { autoSeat, validateSeat } from "@/domain/seating";
import { overlapWarning } from "@/server/trips";
import { addPilgrimToTrips, overlapWarnings } from "@/server/bookings";
import { busRoleConflict, DEFAULT_SEATS, MAX_SEATS, moveBookingsToBus, setSeatsPerBus } from "@/server/buses";
import { freeOfficeBeds, gatherGroupInOfficeRooms } from "@/officeRooms/service";
import { applyAccommodation, accommodationFromForm, type Accommodation } from "@/server/accommodation";
import { setTransport, setTripTransportType, type TripTypeChange } from "@/server/transport";
import { mergeTripHotels, recalcTripPrices, saveTripHotels, type TripHotelInput } from "@/server/tripHotels";
import { fullNameAr } from "@/server/pilgrims";
import { getSetting } from "@/server/settings";
import { parseDate } from "@/domain/dates";
import { parseTripIdentity } from "@/domain/tripFields";
import { auditChanges } from "@/server/audit";

export type TripActionState = { error?: string; warning?: string; ok?: boolean };

async function guarded(perm: Parameters<typeof requirePermission>[0], fn: (u: SessionUser) => Promise<TripActionState>): Promise<TripActionState> {
  try { return await fn(await requirePermission(perm)); } catch (e) {
    if (e instanceof AuthError) return { error: e.message };
    throw e;
  }
}
const s = (f: FormData, k: string) => String(f.get(k) ?? "").trim();
const touch = (tripId: string) => revalidatePath(`/trips/${tripId}`, "layout");

export async function addBus(tripId: string, _p: TripActionState, f: FormData): Promise<TripActionState> {
  return guarded("trips.write", async () => {
    // the number is optional: an empty one becomes the next free number
    const existing = await db.bus.findMany({ where: { tripId }, select: { number: true } });
    const next = String(Math.max(0, ...existing.map((x) => (/^\d+$/.test(x.number) ? +x.number : 0))) + 1);
    const ph = checkPhone(s(f, "driverPhone"));
    if (ph.error) return { error: ph.error };
    const number = s(f, "number") || next;
    if (existing.some((x) => x.number === number)) return { error: "رقم الباص مستخدم في هذه الرحلة" };
    const { seatsPerBus } = await db.trip.findUniqueOrThrow({ where: { id: tripId }, select: { seatsPerBus: true } });
    const seats = +s(f, "seatCount") || seatsPerBus || DEFAULT_SEATS; // empty = the trip's seats per bus
    if (!Number.isInteger(seats) || seats < 1 || seats > MAX_SEATS) return { error: `عدد المقاعد يجب أن يكون بين 1 و${MAX_SEATS}` };
    await db.bus.create({ data: { tripId, number, name: s(f, "name") || null, driverName: s(f, "driverName") || null, driverPhone: ph.value, company: s(f, "company") || null, seatCount: seats } });
    touch(tripId); return { ok: true };
  });
}

/** Seats of each bus of this trip (empty = not set). */
export async function saveSeatsPerBus(tripId: string, _p: TripActionState, f: FormData): Promise<TripActionState> {
  return guarded("trips.write", async (u) => {
    if (await isArchived(tripId)) return { error: ARCHIVED_MSG };
    const raw = s(f, "seatsPerBus");
    const r = await setSeatsPerBus(u, tripId, raw === "" ? null : Number(raw), s(f, "applyExisting") === "1");
    if (!r.ok) return { error: r.error };
    touch(tripId);
    return { ok: true, warning: `تم الحفظ${r.changed ? ` — تغيّر ${r.changed} باص` : ""}${r.reseated ? `، وانتقل ${r.reseated} معتمر إلى مقعد آخر في نفس الباص` : ""}` };
  });
}

/** A bus can only be deleted when nobody sits on it; the user moves the pilgrims first. */
export async function deleteBus(tripId: string, busId: string): Promise<TripActionState> {
  return guarded("trips.write", async () => {
    const bus = await db.bus.findFirst({ where: { id: busId, tripId } });
    if (!bus) return { error: "الباص غير موجود" };
    if (await db.seatAssignment.count({ where: { busId } })) return { error: "انقل المعتمرين أولاً" };
    await db.bus.delete({ where: { id: busId } });
    touch(tripId); return { ok: true };
  });
}

/** Moves one or more pilgrims (their family/companion groups together) to another bus. */
export async function moveToBus(tripId: string, _p: TripActionState, f: FormData): Promise<TripActionState> {
  return guarded("seats.write", async () => {
    const targetBusId = s(f, "targetBusId");
    const ids = f.getAll("bookingIds").map(String);
    if (!targetBusId) return { error: "اختر الباص الهدف" };
    const r = await moveBookingsToBus(tripId, targetBusId, ids);
    if (!r.ok) return { error: r.error };
    touch(tripId); return { ok: true, warning: undefined };
  });
}

export async function addFlight(tripId: string, _p: TripActionState, f: FormData): Promise<TripActionState> {
  return guarded("trips.write", async () => {
    if (!s(f, "flightNo")) return { error: "رقم الرحلة الجوية مطلوب" };
    const dt = (k: string) => (s(f, k) ? new Date(s(f, k) + "+03:00") : null);
    await db.flight.create({ data: { tripId, flightNo: s(f, "flightNo"), airline: s(f, "airline") || null, departAt: dt("departAt"), arriveAt: dt("arriveAt"), ticketCount: +s(f, "ticketCount") || 0 } });
    touch(tripId); return { ok: true };
  });
}
export async function addCar(tripId: string, _p: TripActionState, f: FormData): Promise<TripActionState> {
  return guarded("trips.write", async () => {
    if (!s(f, "label")) return { error: "اسم/رقم السيارة مطلوب" };
    const ph = checkPhone(s(f, "driverPhone"));
    if (ph.error) return { error: ph.error };
    await db.groundCar.create({ data: { tripId, label: s(f, "label"), driverName: s(f, "driverName") || null, driverPhone: ph.value, capacity: +s(f, "capacity") || 4 } });
    touch(tripId); return { ok: true };
  });
}

export async function removeBooking(tripId: string, bookingId: string) {
  const u = await requirePermission("bookings.write");
  if (await db.payment.count({ where: { bookingId } })) return; // has money: cancel from the account page (reason + refund)
  await db.booking.update({ where: { id: bookingId }, data: { status: "CANCELLED", cancelledAt: new Date(), cancelReason: "إزالة من الرحلة" } });
  await db.seatAssignment.deleteMany({ where: { bookingId } });
  await freeOfficeBeds(db, [bookingId]);
  await db.$transaction((tx) => syncFamilyDiscounts(tx, u, tripId));
  touch(tripId);
}

export async function assignSeat(tripId: string, busId: string, seatNo: number, f: FormData): Promise<void> {
  await requirePermission("seats.write");
  const bookingId = s(f, "bookingId");
  if (!bookingId) return;
  const bus = await db.bus.findFirstOrThrow({ where: { id: busId, tripId } });
  const taken = await db.seatAssignment.findMany({ where: { busId }, select: { seatNo: true, bookingId: true } });
  const occ = new Map(taken.filter((t) => t.seatNo != null).map((t) => [t.seatNo!, t.bookingId]));
  if (validateSeat(seatNo, bus.seatCount, occ, bookingId)) return;
  const roleOwner = await db.booking.findUnique({ where: { id: bookingId }, select: { tripRole: true } });
  if (await busRoleConflict(db, busId, roleOwner?.tripRole ?? null, bookingId)) return; // one contractor / driver / assistant per bus
  const b = await db.booking.findFirst({ where: { id: bookingId, tripId, status: "ACTIVE" } });
  if (!b) return;
  await db.seatAssignment.upsert({ where: { bookingId }, create: { bookingId, busId, seatNo }, update: { busId, seatNo, ticketNo: null, carId: null } });
  touch(tripId);
}
export async function clearSeat(tripId: string, bookingId: string) {
  await requirePermission("seats.write");
  await db.seatAssignment.deleteMany({ where: { bookingId } });
  touch(tripId);
}

export async function autoSeatBus(tripId: string, busId: string) {
  await requirePermission("seats.write");
  const bus = await db.bus.findFirstOrThrow({ where: { id: busId, tripId } });
  const taken = await db.seatAssignment.findMany({ where: { busId } });
  const occ = new Map(taken.filter((t) => t.seatNo != null).map((t) => [t.seatNo!, t.bookingId]));
  const tripType = (await db.trip.findUniqueOrThrow({ where: { id: tripId }, select: { transportType: true } })).transportType;
  const unseated = await db.booking.findMany({
    where: { tripId, status: "ACTIVE", deletedAt: null, seat: null, OR: [{ transport: "BUS" }, ...(tripType === "LAND" ? [{ transport: null }] : [])] }, // only those who travel by bus
    include: { groups: true, pilgrim: true }, orderBy: { createdAt: "asc" },
  });
  const plan = autoSeat(bus.seatCount, occ, unseated.map((b) => ({ bookingId: b.id, groupId: b.groups[0]?.groupId ?? b.pilgrim.familyGroupId })));
  for (const [bookingId, seatNo] of plan) await db.seatAssignment.create({ data: { bookingId, busId, seatNo } });
  touch(tripId);
}

/** How this pilgrim travels: bus, car or flight (default: bus on land trips, flight on air trips). */
export async function saveTransport(tripId: string, bookingId: string, _p: TripActionState, f: FormData): Promise<TripActionState> {
  return guarded("seats.write", async (u) => {
    if (await isArchived(tripId)) return { error: ARCHIVED_MSG };
    const r = await setTransport(u, tripId, bookingId, { mode: s(f, "mode"), carId: s(f, "carId") || null, flightId: s(f, "flightId") || null });
    if (!r.ok) return { error: r.error };
    touch(tripId); return { ok: true };
  });
}

export async function createCompanionGroup(tripId: string, f: FormData) {
  const u = await requirePermission("bookings.write");
  const ids = f.getAll("bookingIds").map(String);
  const kind = s(f, "kind") === "FAMILY" ? "FAMILY" : "COMPANIONS";
  const max = await getSetting("maxCompanionGroup");
  if (ids.length < 2 || (kind === "COMPANIONS" && ids.length > max)) return; // the size limit is for companion groups; a family can be any size
  const bookings = await db.booking.findMany({ where: { id: { in: ids }, tripId, status: "ACTIVE" } });
  if (bookings.length !== ids.length) return;
  // every family has a head: the chosen one, else the first selected
  const head = ids.includes(s(f, "headBookingId")) ? s(f, "headBookingId") : ids[0];
  await db.$transaction(async (tx) => {
    // a family grouped again (e.g. with one more member) keeps its discount: taken from every discounted family that is wholly inside the new one
    const old = kind === "FAMILY" ? (await tx.familyGroup.findMany({ where: { kind: "FAMILY", discount: { gt: 0 }, members: { some: { bookingId: { in: ids } } } }, include: { members: { where: { booking: { status: "ACTIVE", deletedAt: null } } } } })).filter((o) => o.members.every((m) => ids.includes(m.bookingId))) : [];
    const g = await tx.familyGroup.create({ data: { kind, label: s(f, "label") || null, discount: old.reduce((n, o) => round2(n + o.discount), 0), discountReason: old.map((o) => o.discountReason).filter(Boolean).join(" + ") || null } });
    await tx.bookingGroupMember.deleteMany({ where: { bookingId: { in: ids } } });
    await tx.bookingGroupMember.createMany({ data: ids.map((bookingId) => ({ bookingId, groupId: g.id, isHead: kind === "FAMILY" && bookingId === head })) });
    await syncFamilyDiscounts(tx, u, tripId);
    await gatherGroupInOfficeRooms(tx, tripId, g.id); // the group shares an office room, no number typed
  });
  touch(tripId);
  revalidatePath(`/trips/${tripId}/office-rooms`);
}

/** Makes one member the head of his FAMILY group (exactly one head per family). */
export async function setFamilyHead(tripId: string, groupId: string, bookingId: string) {
  await requirePermission("bookings.write");
  const g = await db.familyGroup.findUnique({ where: { id: groupId }, include: { members: true } });
  if (!g || g.kind !== "FAMILY" || !g.members.some((m) => m.bookingId === bookingId)) return;
  await db.$transaction([
    db.bookingGroupMember.updateMany({ where: { groupId }, data: { isHead: false } }),
    db.bookingGroupMember.updateMany({ where: { groupId, bookingId }, data: { isHead: true } }),
  ]);
  touch(tripId);
}
export async function dissolveGroup(tripId: string, groupId: string) {
  const u = await requirePermission("bookings.write");
  await db.$transaction(async (tx) => { await tx.familyGroup.delete({ where: { id: groupId } }); await syncFamilyDiscounts(tx, u, tripId); }); // no family, no family discount
  touch(tripId);
}

export async function setTripHotels(tripId: string, f: FormData) {
  await requirePermission("trips.write");
  await db.trip.update({ where: { id: tripId }, data: {
    madinahHotelId: s(f, "madinahHotelId") || null, // Makkah hotels live in the priced table (saveHotelPrices)
    firstCity: s(f, "firstCity") === "MAKKAH" ? "MAKKAH" : "MADINAH",
    nightsMakkah: +s(f, "nightsMakkah") || 0, nightsMadinah: +s(f, "nightsMadinah") || 0,
  } });
  touch(tripId);
}

export async function saveAsProgram(tripId: string) {
  await requirePermission("programs.write");
  const t = await db.trip.findFirstOrThrow({ where: { id: tripId }, include: { buses: true } });
  // duration only when both dates are known; otherwise keep the template default (10 days)
  const days = t.departDate && t.returnDate ? Math.round((t.returnDate.getTime() - t.departDate.getTime()) / 86400000) : undefined;
  await db.program.create({ data: {
    name: t.name, transportType: t.transportType, nightsMakkah: t.nightsMakkah, nightsMadinah: t.nightsMadinah, firstCity: t.firstCity,
    makkahHotelId: t.makkahHotelId, madinahHotelId: t.madinahHotelId, capacity: t.capacity,
    busCount: t.buses.length, seatsPerBus: t.seatsPerBus ?? t.buses[0]?.seatCount ?? DEFAULT_SEATS, ...(days != null ? { durationDays: days } : {}),
  } });
  revalidatePath("/programs");
}

/** Edits only the three optional identity fields of a trip: code, departure date, return date. Empty values are stored as NULL and every change is audited. */
export async function updateTripBasics(tripId: string, _p: TripActionState, f: FormData): Promise<TripActionState> {
  return guarded("trips.write", async (u) => {
    if (await isArchived(tripId)) return { error: ARCHIVED_MSG };
    const id = parseTripIdentity({ tripNo: s(f, "tripNo"), departDate: s(f, "departDate"), returnDate: s(f, "returnDate") });
    if (!id.ok) return { error: id.error };
    if (id.tripNo && (await db.trip.findFirst({ where: { tripNo: id.tripNo, NOT: { id: tripId } } }))) return { error: "رقم الرحلة مستخدم" };
    try {
      await db.$transaction(async (tx) => {
        const before = await tx.trip.findUniqueOrThrow({ where: { id: tripId } });
        const after = await tx.trip.update({ where: { id: tripId }, data: { tripNo: id.tripNo, departDate: id.departDate, returnDate: id.returnDate } });
        await auditChanges(tx, u, "Trip", tripId, before, after, ["tripNo", "departDate", "returnDate"]);
      });
    } catch (e) {
      if ((e as { code?: string }).code === "P2002") return { error: "رقم الرحلة مستخدم" };
      throw e;
    }
    touch(tripId);
    revalidatePath("/trips");
    return { ok: true };
  });
}

/** Popup on the trip page: add an existing pilgrim to THIS trip only, optionally with his own hotels / room type / rooms. */
export async function addExistingPilgrim(tripId: string, pilgrimId: string, acc?: Accommodation): Promise<TripActionState> {
  return guarded("bookings.write", async () => {
    const pilgrim = await db.pilgrim.findFirst({ where: { id: pilgrimId, deletedAt: null } });
    if (!pilgrim) return { error: "المعتمر غير موجود" };
    const before = await db.booking.findUnique({ where: { pilgrimId_tripId: { pilgrimId, tripId } } });
    const r = await db.$transaction((tx) => addPilgrimToTrips(tx, pilgrimId, pilgrim.agentId, [tripId], { skipOfficeTrips: acc && Object.values(acc).some((v) => !!v) ? [tripId] : [] }));
    if (r.missing.length) return { error: "الرحلة غير موجودة" };
    if (r.skipped.length) return { error: "المعتمر مضاف مسبقاً لهذه الرحلة" };
    const wantsAcc = !!acc && Object.values(acc).some((v) => !!v);
    if (wantsAcc) {
      const booking = await db.booking.findUniqueOrThrow({ where: { pilgrimId_tripId: { pilgrimId, tripId } } });
      const res = await applyAccommodation(tripId, booking.id, acc!);
      if (!res.ok) {
        // keep the add atomic from the user's point of view: undo it
        if (before) { await db.seatAssignment.deleteMany({ where: { bookingId: booking.id } }); await db.booking.update({ where: { id: booking.id }, data: { status: "CANCELLED", cancelledAt: new Date(), cancelReason: "تراجع عن الإضافة" } }); }
        else await db.booking.delete({ where: { id: booking.id } });
        return { error: res.error };
      }
    }
    const warnings = await overlapWarnings(pilgrimId, [tripId]);
    touch(tripId);
    return { ok: true, warning: warnings[0]?.replace(/^[^:]*: /, "") };
  });
}

/** Edit one pilgrim's hotels / room type / rooms from the trip page. */
export async function setAccommodation(tripId: string, bookingId: string, _p: TripActionState, f: FormData): Promise<TripActionState> {
  const perm = (await requirePermission("rooming.write").then(() => "rooming.write" as const).catch(() => "bookings.write" as const));
  return guarded(perm, async () => {
    if (await isArchived(tripId)) return { error: ARCHIVED_MSG };
    const r = await applyAccommodation(tripId, bookingId, accommodationFromForm(f));
    touch(tripId); revalidatePath(`/trips/${tripId}/office-rooms`);
    return r.ok ? { ok: true } : { error: r.error };
  });
}

/** Adds / changes / clears a pilgrim's note (ملاحظات = his health notes) from the trip table, without opening the pilgrim. Needs both «ملاحظات» viewing and pilgrim editing rights. */
export async function savePilgrimNote(tripId: string, bookingId: string, _p: TripActionState, f: FormData): Promise<TripActionState> {
  return guarded("pilgrims.health", async (u) => {
    await requirePermission("pilgrims.write");
    if (await isArchived(tripId)) return { error: ARCHIVED_MSG };
    const note = String(f.get("note") ?? "").trim().slice(0, 1000);
    const b = await db.booking.findFirst({ where: { id: bookingId, tripId, deletedAt: null }, select: { pilgrimId: true } });
    if (!b) return { error: "الحجز غير موجود" };
    await db.$transaction(async (tx) => {
      const before = await tx.pilgrim.findUniqueOrThrow({ where: { id: b.pilgrimId } });
      const after = await tx.pilgrim.update({ where: { id: b.pilgrimId }, data: { healthNotes: note || null } });
      await auditChanges(tx, u, "Pilgrim", b.pilgrimId, before, after, ["healthNotes"] as never);
    });
    touch(tripId); revalidatePath("/pilgrims");
    return { ok: true };
  });
}

const TRIP_AUDITED = ["archivedAt", "tripNo", "name", "departDate", "returnDate", "capacity", "supervisorId", "status", "nightsMakkah", "nightsMadinah"] as const;

/** What changing the trip type did, for the person who saved. */
const typeChangeText = (c: TripTypeChange) => [
  c.seated ? `${c.seated} معتمر أخذ مقعداً في الباصات` : "", c.unseated ? `${c.unseated} مقعد باص أُفرغ` : "", c.repriced ? `${c.repriced} سعر تغيّر بمبلغ التصريف` : "",
  c.notRepriced ? `⚠ ${c.notRepriced} معتمر دفع أكثر من سعره بعد حذف التصريف فلم يتغيّر سعره — راجعه` : "", c.roleClashes.length ? `⚠ راجع الأدوار: ${c.roleClashes.join("، ")}` : "",
].filter(Boolean).join("، ");

/** Full edit of a trip (from the trips list), its transport type included. */
export async function updateTrip(tripId: string, _p: TripActionState, f: FormData): Promise<TripActionState> {
  return guarded("trips.write", async (u) => {
    if (await isArchived(tripId)) return { error: ARCHIVED_MSG };
    const id = parseTripIdentity({ tripNo: s(f, "tripNo"), departDate: s(f, "departDate"), returnDate: s(f, "returnDate") });
    if (!id.ok) return { error: id.error };
    if (!s(f, "name")) return { error: "اسم الرحلة مطلوب" };
    if (id.tripNo && (await db.trip.findFirst({ where: { tripNo: id.tripNo, NOT: { id: tripId } } }))) return { error: "رقم الرحلة مستخدم" };
    const status = ["OPEN", "FULL", "TRAVELLING", "RETURNED", "CANCELLED"].includes(s(f, "status")) ? (s(f, "status") as "OPEN") : "OPEN";
    const type = s(f, "transportType");
    let note = "";
    try {
      await db.$transaction(async (tx) => {
        const before = await tx.trip.findUniqueOrThrow({ where: { id: tripId } });
        const after = await tx.trip.update({ where: { id: tripId }, data: {
          tripNo: id.tripNo, name: s(f, "name"), departDate: id.departDate, returnDate: id.returnDate,
          capacity: Math.max(0, +s(f, "capacity") || 0), supervisorId: s(f, "supervisorId") || null, status,
          nightsMakkah: Math.max(0, +s(f, "nightsMakkah") || 0), nightsMadinah: Math.max(0, +s(f, "nightsMadinah") || 0),
        } });
        await auditChanges(tx, u, "Trip", tripId, before, after, TRIP_AUDITED);
        if ((type === "LAND" || type === "AIR") && type !== before.transportType) note = typeChangeText(await setTripTransportType(tx, u, tripId, type)) || "تغيّر نوع الرحلة";
      }, { timeout: 60_000 }); // a big trip gets a bus seat per pilgrim
    } catch (e) {
      if ((e as { code?: string }).code === "P2002") return { error: "رقم الرحلة مستخدم" };
      throw e;
    }
    touch(tripId); revalidatePath("/trips");
    return { ok: true, warning: note || undefined };
  });
}

/** Soft delete, always allowed. Active bookings are cancelled (seats and rooms freed); payments are kept untouched. */
export async function deleteTrip(tripId: string): Promise<TripActionState> {
  return guarded("trips.write", async (u) => {
    const trip = await db.trip.findFirst({ where: { id: tripId, deletedAt: null } });
    if (!trip) return { error: "الرحلة غير موجودة" };
    await db.$transaction(async (tx) => {
      const bookings = await tx.booking.findMany({ where: { tripId, status: "ACTIVE", deletedAt: null }, select: { id: true } });
      const ids = bookings.map((b) => b.id);
      await tx.seatAssignment.deleteMany({ where: { bookingId: { in: ids } } });
      await tx.roomAssignment.deleteMany({ where: { bookingId: { in: ids } } });
      await freeOfficeBeds(tx, ids);
      await tx.booking.updateMany({ where: { id: { in: ids } }, data: { status: "CANCELLED", cancelledAt: new Date(), cancelReason: "حذف الرحلة" } });
      await tx.trip.update({ where: { id: tripId }, data: { deletedAt: new Date() } });
      await tx.auditLog.create({ data: { userId: u.id, userName: u.name, entity: "Trip", entityId: tripId, field: "deleted", oldValue: trip.name, newValue: `تم الحذف (${ids.length} حجز أُلغي)` } });
    });
    revalidatePath("/trips");
    return { ok: true };
  });
}

const ARCHIVED_MSG = "هذه رحلة مؤرشفة: للعرض والطباعة فقط";

/** ADMIN and ACCOUNTANT: hides the trip from lists and pickers; everything stays in the database. Logged. */
export async function archiveTrip(tripId: string): Promise<TripActionState> {
  return guarded("trips.archive", async (u) => {
    const trip = await db.trip.findFirst({ where: { id: tripId, deletedAt: null, archivedAt: null } });
    if (!trip) return { error: "الرحلة غير موجودة أو مؤرشفة مسبقاً" };
    await db.$transaction(async (tx) => {
      const after = await tx.trip.update({ where: { id: tripId }, data: { archivedAt: new Date() } });
      await auditChanges(tx, u, "Trip", tripId, trip, after, ["archivedAt"]);
    });
    revalidatePath("/trips"); touch(tripId);
    return { ok: true };
  });
}

/** ADMIN only. */
export async function unarchiveTrip(tripId: string): Promise<TripActionState> {
  return guarded("trips.unarchive", async (u) => {
    const trip = await db.trip.findFirst({ where: { id: tripId, deletedAt: null, archivedAt: { not: null } } });
    if (!trip) return { error: "الرحلة غير مؤرشفة" };
    await db.$transaction(async (tx) => {
      const after = await tx.trip.update({ where: { id: tripId }, data: { archivedAt: null } });
      await auditChanges(tx, u, "Trip", tripId, trip, after, ["archivedAt"]);
    });
    revalidatePath("/trips"); touch(tripId);
    return { ok: true };
  });
}

async function isArchived(tripId: string) { return !!(await db.trip.findFirst({ where: { id: tripId, archivedAt: { not: null } }, select: { id: true } })); }

const KINDS = ["SINGLE", "DOUBLE", "TRIPLE", "QUAD", "QUINT", "SEXT", "SEPT"] as const;
const num = (v: string) => (v === "" ? null : Number(v));

/** Priced Makkah hotels of a trip: the hotels already on the trip (fields h_<id>_<TYPE>/h_<id>_NOHOUSING/h_<id>_remove) plus one new hotel (newHotel + new_<TYPE>). */
export async function saveHotelPrices(tripId: string, _p: TripActionState, f: FormData): Promise<TripActionState> {
  return guarded("prices.write", async (u) => {
    if (await isArchived(tripId)) return { error: ARCHIVED_MSG };
    const existing = await db.tripHotel.findMany({ where: { tripId } });
    const rows: TripHotelInput[] = [];
    const read = (key: string) => {
      const prices: TripHotelInput["prices"] = {};
      for (const k of KINDS) { const v = num(s(f, `${key}_${k}`)); if (v != null) { if (Number.isNaN(v)) return null; prices[k] = v; } }
      const nh = num(s(f, `${key}_NOHOUSING`));
      if (nh != null && Number.isNaN(nh)) return null;
      const food = num(s(f, `${key}_FOOD`));
      if (food != null && Number.isNaN(food)) return null;
      return { prices, noHousingPrice: nh, foodPrice: food };
    };
    for (const e of existing) {
      if (s(f, `h_${e.hotelId}_remove`)) continue;
      const r = read(`h_${e.hotelId}`); if (!r) return { error: "سعر غير صحيح" };
      rows.push({ hotelId: e.hotelId, ...r });
    }
    const nh = s(f, "newHotel");
    if (nh) {
      if (rows.some((r) => r.hotelId === nh)) return { error: "الفندق مضاف مسبقاً" };
      const r = read("new"); if (!r) return { error: "سعر غير صحيح" };
      rows.push({ hotelId: nh, ...r });
    }
    const res = await saveTripHotels(u, tripId, rows, s(f, "applyToExisting") === "1");
    if (!res.ok) return { error: res.error };
    touch(tripId); return { ok: true };
  });
}

/** Trip-level extras: default food option, تصريف amount (air) and the fixed agent commission with per-agent overrides (ag_<agentId>). */
export async function saveTripExtras(tripId: string, _p: TripActionState, f: FormData): Promise<TripActionState> {
  return guarded("prices.write", async (u) => {
    if (await isArchived(tripId)) return { error: ARCHIVED_MSG };
    const sarf = num(s(f, "sarfAmount")), noSarf = num(s(f, "noSarfAmount")), comm = num(s(f, "agentCommission")), noFood = num(s(f, "noFoodDiscount")), childD = num(s(f, "childPrice")), infantD = num(s(f, "infantPrice"));
    for (const v of [sarf, noSarf, comm, noFood, childD, infantD]) if (v != null && (!isMoney(v) || v < 0)) return { error: "المبلغ غير صحيح (حتى خانتين عشريتين)" };
    const agents = await db.agent.findMany({ where: { deletedAt: null }, select: { id: true } });
    for (const a of agents) { const v = num(s(f, `ag_${a.id}`)); if (v != null && !Number.isNaN(v) && v >= 0 && !isMoney(v)) return { error: "المبلغ غير صحيح (حتى خانتين عشريتين)" }; }
    await db.$transaction(async (tx) => {
      const before = await tx.trip.findUniqueOrThrow({ where: { id: tripId } });
      const after = await tx.trip.update({ where: { id: tripId }, data: { pickHotelManually: s(f, "pickHotelManually") === "1", foodDefault: s(f, "foodDefault") === "1", sarfAmount: f.has("sarfAmount") ? sarf : undefined, noSarfAmount: f.has("noSarfAmount") ? noSarf : undefined, /* not on a land trip's form: kept */ agentCommission: comm, noFoodDiscount: noFood, childPrice: childD, infantPrice: infantD } });
      await auditChanges(tx, u, "Trip", tripId, before, after, ["pickHotelManually", "foodDefault", "sarfAmount", "noSarfAmount", "agentCommission", "noFoodDiscount", "childPrice", "infantPrice"] as never);
      // hotels of this trip exempt from the no-food discount (the checked ones)
      const exempt = new Set(f.getAll("noFoodExempt").map(String));
      for (const th of await tx.tripHotel.findMany({ where: { tripId }, include: { hotel: true } })) {
        const want = exempt.has(th.hotelId);
        if (th.noFoodExempt !== want) {
          await tx.tripHotel.update({ where: { id: th.id }, data: { noFoodExempt: want } });
          await tx.auditLog.create({ data: { userId: u.id, userName: u.name, entity: "TripHotel", entityId: th.id, field: "noFoodExempt", oldValue: String(th.noFoodExempt), newValue: String(want) } });
        }
      }
      for (const a of agents) {
        const v = num(s(f, `ag_${a.id}`));
        if (v == null || Number.isNaN(v) || v < 0) await tx.tripAgentCommission.deleteMany({ where: { tripId, agentId: a.id } });
        else await tx.tripAgentCommission.upsert({ where: { tripId_agentId: { tripId, agentId: a.id } }, create: { tripId, agentId: a.id, amount: v }, update: { amount: v } });
      }
    });
    let note: string | undefined;
    if (s(f, "applyExisting") === "1") { const r = await recalcTripPrices(u, tripId); note = `أُعيد حساب أسعار المعتمرين: ${r.updated} سعر تغيّر.`; }
    touch(tripId); return { ok: true, warning: note };
  });
}

/** Trip data printed on the Hay'a manifest header (all optional). */
export async function saveHayaInfo(tripId: string, _p: TripActionState, f: FormData): Promise<TripActionState> {
  return guarded("trips.write", async (u) => {
    if (await isArchived(tripId)) return { error: ARCHIVED_MSG };
    const v = (k: string) => s(f, k).slice(0, 120) || null;
    await db.$transaction(async (tx) => {
      const before = await tx.trip.findUniqueOrThrow({ where: { id: tripId } });
      const after = await tx.trip.update({ where: { id: tripId }, data: { transportCompany: v("transportCompany"), departGovernorate: v("departGovernorate"), routeText: v("routeText"), sequenceNo: v("sequenceNo") } });
      await auditChanges(tx, u, "Trip", tripId, before, after, ["transportCompany", "departGovernorate", "routeText", "sequenceNo"] as never);
    });
    touch(tripId); return { ok: true };
  });
}

/** Recalculates the prices of every pilgrim of the trip from the hotel table (hand-typed prices are kept). */
export async function recalcPrices(tripId: string, _p: TripActionState, _f: FormData): Promise<TripActionState> {
  return guarded("prices.write", async (u) => {
    if (await isArchived(tripId)) return { error: ARCHIVED_MSG };
    const r = await recalcTripPrices(u, tripId);
    touch(tripId);
    const left = [r.skippedManual && `${r.skippedManual} بسعر يدوي (لم يُمسّ)`, r.noHotel && `${r.noHotel} بلا فندق مكة`, r.noRoomType && `${r.noRoomType} بلا نوع غرفة`, r.noTablePrice && `${r.noTablePrice} لا سعر لهم في الجدول`].filter(Boolean);
    return { ok: true, warning: `تم: ${r.updated} سعر تغيّر، ${r.unchanged} بلا تغيير.${left.length ? " تبقّى: " + left.join("، ") + "." : ""}` };
  });
}

/** Merges two hotel rows of the trip (a hotel entered twice): pilgrims move to the kept row and are re-priced from it. */
export async function mergeHotelRows(tripId: string, _p: TripActionState, f: FormData): Promise<TripActionState> {
  return guarded("prices.write", async (u) => {
    if (await isArchived(tripId)) return { error: ARCHIVED_MSG };
    const r = await mergeTripHotels(u, tripId, s(f, "from"), s(f, "into"));
    if (!r.ok) return { error: r.error };
    touch(tripId); return { ok: true, warning: `تم الدمج: نُقل ${r.moved} معتمر وأُعيد حساب أسعارهم من الصف المُبقى.` };
  });
}

class BulkError extends Error {}
const parseIds = (f: FormData): string[] => { try { const v = JSON.parse(String(f.get("ids") ?? "[]")); return Array.isArray(v) ? v.filter((x): x is string => typeof x === "string").slice(0, 500) : []; } catch { return []; } };

/** Sets hotel / room type / food / بدون سكن for every ticked pilgrim at once. A field left on «بلا تغيير» is not touched. All or nothing. */
export async function bulkAccommodation(tripId: string, _p: TripActionState, f: FormData): Promise<TripActionState> {
  return guarded("bookings.write", async () => {
    if (await isArchived(tripId)) return { error: ARCHIVED_MSG };
    const ids = parseIds(f);
    if (!ids.length) return { error: "علّم معتمراً واحداً على الأقل" };
    const keep = (k: string) => { const v = s(f, k); return v === "" || v === "__keep" ? undefined : v; };
    const acc: Accommodation = { makkahHotelId: keep("makkahHotelId"), roomType: keep("roomType"), food: keep("food"), housing: keep("housing") === "NO" ? "NO" : keep("housing") === "WITH" ? "" : undefined, sarf: keep("sarf") };
    if (Object.values(acc).every((v) => v === undefined)) return { error: "اختر شيئاً واحداً على الأقل لتعيينه" };
    try {
      await db.$transaction(async (tx) => {
        for (const id of ids) {
          const r = await applyAccommodation(tripId, id, acc, tx);
          if (!r.ok) {
            const b = await tx.booking.findUnique({ where: { id }, include: { pilgrim: true } });
            throw new BulkError(`${b ? fullNameAr(b.pilgrim) : "معتمر"}: ${r.error}`);
          }
        }
      }, { timeout: 60000 });
    } catch (e) { if (e instanceof BulkError) return { error: `لم يُحفظ شيء — ${e.message}` }; throw e; }
    touch(tripId); revalidatePath(`/trips/${tripId}/office-rooms`);
    return { ok: true, warning: `تم تعيين الإقامة لـ ${ids.length} معتمر.` };
  });
}

/** Sets the transport (bus / car / flight) of every ticked pilgrim at once. All or nothing. */
/** «ارتباط» for the ticked pilgrims: op=link puts them in one link (one colour), op=unlink takes them out. */
export async function bulkLink(tripId: string, _p: TripActionState, f: FormData): Promise<TripActionState> {
  return guarded("bookings.write", async (u) => {
    if (await isArchived(tripId)) return { error: ARCHIVED_MSG };
    const ids = parseIds(f);
    if (!ids.length) return { error: "علّم معتمراً واحداً على الأقل" };
    const unlink = s(f, "op") === "unlink";
    const r = await db.$transaction((tx) => (unlink ? unlinkBookings(tx, u, tripId, ids) : linkBookings(tx, u, tripId, ids, s(f, "note").trim().slice(0, 60) || null)));
    if (!r.ok) return { error: r.error };
    touch(tripId);
    return { ok: true, warning: unlink ? "تم فك الارتباط." : `تم الربط (${ids.length} معتمر).` };
  });
}

export async function bulkTransport(tripId: string, _p: TripActionState, f: FormData): Promise<TripActionState> {
  return guarded("seats.write", async (u) => {
    if (await isArchived(tripId)) return { error: ARCHIVED_MSG };
    const ids = parseIds(f);
    if (!ids.length) return { error: "علّم معتمراً واحداً على الأقل" };
    try {
      await db.$transaction(async (tx) => {
        for (const id of ids) {
          const r = await setTransport(u, tripId, id, { mode: s(f, "mode"), carId: s(f, "carId") || null, flightId: s(f, "flightId") || null }, tx);
          if (!r.ok) throw new BulkError(r.error);
        }
      }, { timeout: 60000 });
    } catch (e) { if (e instanceof BulkError) return { error: `لم يُحفظ شيء — ${e.message}` }; throw e; }
    touch(tripId);
    return { ok: true, warning: `تم تعيين وسيلة النقل لـ ${ids.length} معتمر.` };
  });
}
