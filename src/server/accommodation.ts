import type { Prisma } from "@prisma/client";
import { db, type DbTx } from "./db";
import { withTripLock } from "./buses";
import { assignOfficeRooms, gatherFamilyOfBooking, placeInRoomByLabel } from "@/officeRooms/service";
import { busRoleConflict } from "./buses";
import { isTripRole, type TripRole } from "@/domain/tripRoles";
import { computePrice, type RoomKind, priceAdjust, tripFor, type AgeGroup } from "@/domain/pricing";
import { checkNoHousing } from "./tripHotels";
import { canPlace, ROOM_BEDS, type Occupant } from "@/domain/rooming";
import { ageOn } from "@/domain/mahram";
import { moveToFamily } from "./families";
import { syncFamilyDiscounts } from "./discounts";
import { paidTotal } from "@/domain/money";

type Tx = DbTx;
type City = "MAKKAH" | "MADINAH";
export type Accommodation = {
  makkahHotelId?: string | null; madinahHotelId?: string | null; roomType?: string | null;
  makkahRoomNo?: string; madinahRoomNo?: string;
  /** internal office room label (a1 / 2): empty = automatic */
  officeRoom?: string;
  /** role on the bus: CONTRACTOR / DRIVER / ASSISTANT, "" = none (only changes when the key is present) */
  tripRole?: string;
  /** "NO" = بدون سكن, "" = with housing; undefined = unchanged */
  housing?: string;
  /** "1" with food / "0" without; undefined = unchanged */
  food?: string;
  /** "1" pays by installments (اقساط) / "0" not; undefined = unchanged */
  installments?: string;
  /** "ADULT" | "CHILD" | "INFANT"; undefined = unchanged */
  ageGroup?: string;
  /** the plan when installments are on: "11" or "15" (months); undefined = unchanged (11 for a new plan) */
  installmentMonths?: string;
  /** air: "PILGRIM" = تصريف المعتمر (added to the due), "COMPANY" = تصريف الشركة, "NONE" = لا يستحق التصريف (only under 18); undefined = unchanged */
  sarf?: string;
  /** the family: the booking id of the head to move him under, "NONE" = out of his family; undefined / "" = unchanged */
  headOf?: string;
};
export type AccResult = { ok: true } | { ok: false; error: string };

const CITY_LABEL: Record<City, string> = { MAKKAH: "مكة", MADINAH: "المدينة" };

/** Per-trip accommodation inside one form: field names carry the trip id (e.g. makkahRoomNo__<tripId>). */
export function accommodationForTrip(f: FormData, tripId: string): Accommodation | undefined {
  const g = (k: string) => String(f.get(`${k}__${tripId}`) ?? "").trim();
  const a: Accommodation = { makkahHotelId: g("makkahHotelId") || null, madinahHotelId: g("madinahHotelId") || null, roomType: g("roomType") || null, makkahRoomNo: g("makkahRoomNo"), madinahRoomNo: g("madinahRoomNo"), officeRoom: g("officeRoom"), tripRole: g("tripRole"), ...opt(f, tripId) };
  return a.makkahHotelId || a.roomType || a.makkahRoomNo || a.madinahRoomNo || a.officeRoom || a.tripRole || a.housing !== undefined || a.food !== undefined || a.sarf !== undefined || a.headOf || a.installments !== undefined || a.installmentMonths !== undefined || a.ageGroup !== undefined ? a : undefined; // hotels alone (= the defaults) need no extra work
}

function opt(f: FormData, tripId?: string) {
  const sfx = tripId ? `__${tripId}` : "";
  const o = (k: string) => (f.has(k + sfx) ? String(f.get(k + sfx) ?? "").trim() : undefined);
  const last = (k: string) => (f.has(k + sfx) ? String(f.getAll(k + sfx).pop() ?? "").trim() : undefined); // a check box sends «0» (hidden) then «1» when ticked
  return { headOf: o("headOf"), housing: o("housing"), food: o("food"), sarf: o("sarf"), installments: last("installments"), installmentMonths: o("installmentMonths"), ageGroup: o("ageGroup") };
}

export class AccommodationError extends Error {}

/** Read the accommodation fields out of a form (names: makkahHotelId, madinahHotelId, roomType, makkahRoomNo, madinahRoomNo). */
export function accommodationFromForm(f: FormData): Accommodation {
  const g = (k: string) => String(f.get(k) ?? "").trim();
  return { makkahHotelId: g("makkahHotelId") || null, madinahHotelId: g("madinahHotelId") || null, roomType: g("roomType") || null, makkahRoomNo: g("makkahRoomNo"), madinahRoomNo: g("madinahRoomNo"), officeRoom: g("officeRoom"), tripRole: g("tripRole"), ...opt(f) };
}

async function placeInRoom(tx: Tx, tripId: string, bookingId: string, city: City, hotelId: string | null, roomType: string | null, roomNo: string): Promise<string | null> {
  if (!roomNo) { await tx.roomAssignment.deleteMany({ where: { bookingId, city } }); return null; }
  if (!hotelId) return `اختر فندق ${CITY_LABEL[city]} قبل كتابة رقم الغرفة`;
  let room = await tx.room.findUnique({ where: { tripId_city_roomNo: { tripId, city, roomNo } } });
  if (room) {
    if (room.hotelId !== hotelId) return `الغرفة ${roomNo} في ${CITY_LABEL[city]} مسجّلة في فندق آخر`;
    if (roomType && room.type !== roomType) return `الغرفة ${roomNo} من نوع آخر (${room.type})`;
  } else {
    if (!roomType || !(roomType in ROOM_BEDS)) return "اختر نوع الغرفة لإنشاء غرفة جديدة";
    room = await tx.room.create({ data: { tripId, city, hotelId, roomNo, type: roomType as keyof typeof ROOM_BEDS, beds: ROOM_BEDS[roomType as keyof typeof ROOM_BEDS] } });
  }
  const full = await tx.room.findUniqueOrThrow({ where: { id: room.id }, include: { assignments: { include: { booking: { include: { pilgrim: { select: { gender: true } }, groups: true } } } } } });
  const me = await tx.booking.findUniqueOrThrow({ where: { id: bookingId }, include: { pilgrim: { select: { gender: true } }, groups: true } });
  const occ: Occupant = { bookingId, gender: me.pilgrim.gender, groupIds: me.groups.map((g) => g.groupId) };
  const err = canPlace({
    id: full.id, roomNo: full.roomNo, beds: full.beds,
    occupants: full.assignments.map((a): Occupant => ({ bookingId: a.bookingId, gender: a.booking.pilgrim.gender, groupIds: a.booking.groups.map((g) => g.groupId) })),
  }, occ);
  if (err) return `غرفة ${roomNo}: ${err}`;
  await tx.roomAssignment.upsert({ where: { bookingId_city: { bookingId, city } }, create: { roomId: room.id, bookingId, city }, update: { roomId: room.id } });
  return null;
}

/**
 * Sets a pilgrim's own hotels, room type and rooms on one trip. Empty room number = not housed in that city yet.
 * The room type also sets the booking's price from the trip's price list when the booking has none.
 * All-or-nothing: any problem (room full, wrong gender mix, room in another hotel) changes nothing.
 */
export async function applyAccommodation(tripId: string, bookingId: string, a: Accommodation, client: Tx | typeof db = db): Promise<AccResult> {
  return withTripLock(client, tripId, async (tx) => {
    const b = await tx.booking.findFirst({ where: { id: bookingId, tripId, status: "ACTIVE", deletedAt: null } });
    if (!b) return { ok: false, error: "الحجز غير موجود" } as AccResult;
    const trip = await tx.trip.findUniqueOrThrow({ where: { id: tripId } });
    const mk = a.makkahHotelId || trip.makkahHotelId, md = a.madinahHotelId || trip.madinahHotelId;
    const data: Prisma.BookingUncheckedUpdateInput = {};
    if (a.makkahHotelId !== undefined) data.makkahHotelId = a.makkahHotelId || null; // a partial save never wipes the hotel
    if (a.madinahHotelId !== undefined) data.madinahHotelId = a.madinahHotelId || null;
    if (a.roomType) data.roomType = a.roomType;
    if (a.food !== undefined) data.withFood = a.food !== "0";
    if (a.ageGroup !== undefined) data.ageGroup = a.ageGroup === "INFANT" ? "INFANT" : a.ageGroup === "CHILD" ? "CHILD" : "ADULT";
    if (a.installments !== undefined || a.installmentMonths !== undefined) {
      const on = a.installments !== undefined ? a.installments === "1" : b.installments;
      const asked = a.installmentMonths === "15" ? 15 : a.installmentMonths === "11" ? 11 : null;
      data.installments = on;
      data.installmentMonths = on ? asked ?? b.installmentMonths ?? 11 : null; // a plan is 11 or 15 months; 11 when nothing was said
    }
    if (a.housing !== undefined) data.noHousing = a.housing === "NO";
    if (a.sarf !== undefined) {
      if (a.sarf === "NONE") {
        const p = await tx.pilgrim.findUniqueOrThrow({ where: { id: b.pilgrimId }, select: { birthDate: true } });
        if (ageOn(p.birthDate, trip.departDate ?? new Date()) >= 18) throw new RollbackError("«لا يستحق التصريف» لمن عمره أقل من 18 سنة فقط");
      }
      data.sarfByPilgrim = a.sarf === "PILGRIM";
      data.sarfNotEntitled = a.sarf === "NONE";
    }
    if (a.headOf) {
      const err = await moveToFamily(tx, tripId, bookingId, a.headOf);
      if (err) throw new RollbackError(err);
    }
    const offered = await tx.tripHotel.findMany({ where: { tripId }, include: { prices: true } });
    if (offered.length) {
      // priced Makkah hotels exist: the pilgrim's Makkah hotel must be one of them and decides the price
      // the price comes ONLY from an explicit choice: the hotel picked now, else the one already on the booking, else the trip's only priced hotel.
      // Never from the trip's old default hotel (that silently priced pilgrims from a stale list).
      const th = a.makkahHotelId ? offered.find((h) => h.hotelId === a.makkahHotelId) ?? null
        : offered.find((h) => h.id === b.tripHotelId) ?? (offered.length === 1 && !trip.pickHotelManually ? offered[0] : null); // «اختيار الفندق يدوياً»: never auto-assign
      if (a.makkahHotelId && !th) throw new RollbackError("فندق مكة غير مُدرج في أسعار الرحلة");
      if (th) data.tripHotelId = th.id;
      const noHousing = a.housing !== undefined ? a.housing === "NO" : b.noHousing;
      const roomType = (a.roomType ?? b.roomType ?? null) as RoomKind | null;
      const sarfByPilgrim = a.sarf !== undefined ? a.sarf === "PILGRIM" : b.sarfByPilgrim;
      const sarfNotEntitled = a.sarf !== undefined ? a.sarf === "NONE" : b.sarfNotEntitled;
      const installments = a.installments !== undefined || a.installmentMonths !== undefined ? (a.installments !== undefined ? a.installments === "1" : b.installments) : b.installments;
      const ageGroup = (a.ageGroup ?? b.ageGroup) as AgeGroup;
      if (th && noHousing) {
        const err = await checkNoHousing(tx, tripId, bookingId, th.id);
        if (err) throw new RollbackError(err);
      }
      if (!th && (noHousing || roomType) && !b.priceManual && b.priceAmount == null) throw new RollbackError("اختر فندق مكة — هو الذي يحدد السعر");
      if (th && !b.priceManual && (noHousing || roomType || installments || b.installments)) { // a price typed by hand is never recomputed
        const r = computePrice({ table: { prices: Object.fromEntries(th.prices.map((p) => [p.roomType, p.amount])), noHousingPrice: th.noHousingPrice }, roomType, noHousing, sarfByPilgrim, sarfAmount: trip.sarfAmount, ...priceAdjust({ withFood: a.food !== undefined ? a.food !== "0" : b.withFood, ageGroup, installments, sarfNotEntitled, discount: b.discount, familyDiscount: b.familyDiscount }, tripFor(trip, th)) });
        if (!r.ok) throw new RollbackError(r.error);
        if (installments && !b.installments) { // the account becomes zero: refuse when money was already received
          const paid = paidTotal((await tx.payment.findMany({ where: { bookingId } })).map((p) => ({ kind: p.kind, credited: Number(p.credited) })));
          if (paid > 0.005) throw new RollbackError(`لا يمكن جعله أقساطاً: دفع ${paid}$ — سجّل استرداداً أولاً`);
        }
        data.priceAmount = r.amount; data.sarfAmount = r.sarf; data.priceCurrency = "USD";
      }
    }
    if (a.tripRole !== undefined) {
      const role: TripRole | null = isTripRole(a.tripRole) ? a.tripRole : null;
      const seat = await tx.seatAssignment.findUnique({ where: { bookingId } });
      const clash = await busRoleConflict(tx, seat?.busId ?? null, role, bookingId);
      if (clash) throw new RollbackError(clash);
      data.tripRole = role;
    }
    // a new Makkah hotel: an automatically placed pilgrim leaves his old room (it belongs to the old hotel) and is placed again below
    if (typeof data.tripHotelId === "string" && data.tripHotelId !== b.tripHotelId) await tx.officeRoomMember.deleteMany({ where: { bookingId, assignedBy: "AUTO", officeRoom: { locked: false } } });
    await tx.booking.update({ where: { id: bookingId }, data });
    await syncFamilyDiscounts(tx, null, tripId); // his family or his price may have changed
    for (const [city, hotelId, no] of [["MAKKAH", mk, a.makkahRoomNo ?? ""], ["MADINAH", md, a.madinahRoomNo ?? ""]] as const) {
      const err = await placeInRoom(tx, tripId, bookingId, city, hotelId, a.roomType ?? b.roomType ?? null, no);
      if (err) throw new RollbackError(err);
    }
    if (a.officeRoom) {
      const r = await placeInRoomByLabel(tx, tripId, bookingId, a.officeRoom);
      if (!r.ok) throw new RollbackError(r.error);
    } else if (!(await tx.officeRoomMember.findUnique({ where: { bookingId } }))) {
      await assignOfficeRooms(tx, tripId, [bookingId]); // rooming waited for the hotel / room type chosen here
    }
    if (!a.officeRoom) await gatherFamilyOfBooking(tx, tripId, bookingId); // a family stays in one room after its hotel / room type changes
    return { ok: true } as AccResult;
  }).catch((e) => { if (e instanceof RollbackError) return { ok: false, error: e.message } as AccResult; throw e; });
}

class RollbackError extends Error {}
