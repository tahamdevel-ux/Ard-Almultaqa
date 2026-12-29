import { db } from "./db";
import type { SessionUser } from "./auth";
import { auditChanges } from "./audit";
import { ensureFirstBus, seatOnBus, withTripLock } from "./buses";
import { syncFamilyDiscounts } from "./discounts";
import type { DbTx } from "./db";
import { paidTotal, round2 } from "@/domain/money";
import { TRIP_ROLE_LABELS, type TripRole } from "@/domain/tripRoles";
import { isMode, type TransportMode } from "@/domain/transport";

export type TransportResult = { ok: true } | { ok: false; error: string };

/**
 * Sets how one pilgrim travels. BUS puts him on a free bus seat (keeping his seat if he already has one); CAR needs one of the trip's
 * cars; FLIGHT optionally names one of the trip's flights. Leaving the bus frees the seat. All-or-nothing under the trip lock.
 */
export async function setTransport(user: SessionUser, tripId: string, bookingId: string, input: { mode: string; carId?: string | null; flightId?: string | null }, client: Parameters<typeof withTripLock>[0] = db): Promise<TransportResult> {
  if (!isMode(input.mode)) return { ok: false, error: "اختر وسيلة النقل" };
  const mode: TransportMode = input.mode;
  return withTripLock(client, tripId, async (tx) => {
    const b = await tx.booking.findFirst({ where: { id: bookingId, tripId, status: "ACTIVE", deletedAt: null }, include: { seat: true, trip: true } });
    if (!b) return { ok: false, error: "الحجز غير موجود" } as TransportResult;
    if (mode === "CAR") {
      if (!input.carId) return { ok: false, error: "اختر السيارة" } as TransportResult;
      if (!(await tx.groundCar.findFirst({ where: { id: input.carId, tripId } }))) return { ok: false, error: "السيارة ليست من هذه الرحلة" } as TransportResult;
      await tx.seatAssignment.upsert({ where: { bookingId }, create: { bookingId, carId: input.carId }, update: { carId: input.carId, busId: null, seatNo: null, flightId: null } });
    } else if (mode === "FLIGHT") {
      if (input.flightId && !(await tx.flight.findFirst({ where: { id: input.flightId, tripId } }))) return { ok: false, error: "الرحلة الجوية ليست من هذه الرحلة" } as TransportResult;
      if (input.flightId) await tx.seatAssignment.upsert({ where: { bookingId }, create: { bookingId, flightId: input.flightId }, update: { flightId: input.flightId, busId: null, seatNo: null, carId: null } });
      else await tx.seatAssignment.deleteMany({ where: { bookingId } });
    } else if (!b.seat?.busId) {
      await tx.seatAssignment.deleteMany({ where: { bookingId } });
      await seatOnBus(tx, tripId, bookingId);
    }
    // the trip's default mode is stored as "no choice", so a later change of the trip type keeps meaning what it says
    const isDefault = mode === (b.trip.transportType === "LAND" ? "BUS" : "FLIGHT");
    const after = await tx.booking.update({ where: { id: bookingId }, data: { transport: isDefault ? null : mode } });
    await auditChanges(tx, user, "Booking", bookingId, b, after, ["transport"] as never);
    return { ok: true } as TransportResult;
  });
}

export interface TripTypeChange { seated: number; unseated: number; repriced: number; notRepriced: number; roleClashes: string[] }

/**
 * Turns a land trip into an air trip or back. Pilgrims without a choice of their own follow the trip: to land = everyone gets a bus seat
 * (families one after another), to air = their bus seats are freed (the buses stay). Whoever was explicitly put on the other means keeps it, and so do cars.
 * Prices change only by the تصريف amount, which belongs to air trips: it leaves the price on land and comes back (each pilgrim's choice is kept) on air;
 * never below what was paid, and never a hand-typed price. Hotels, rooms, payments and hotel prices are untouched.
 */
export async function setTripTransportType(tx: DbTx, user: SessionUser, tripId: string, type: "LAND" | "AIR"): Promise<TripTypeChange> {
  return withTripLock(tx, tripId, async (tx) => {
    const out: TripTypeChange = { seated: 0, unseated: 0, repriced: 0, notRepriced: 0, roleClashes: [] };
    const before = await tx.trip.findUniqueOrThrow({ where: { id: tripId } });
    if (before.transportType === type) return out;
    const trip = await tx.trip.update({ where: { id: tripId }, data: { transportType: type } });
    await auditChanges(tx, user, "Trip", tripId, before, trip, ["transportType"]);
    // a choice equal to the new default is stored as «no choice» (see setTransport); it keeps its seat or flight
    await tx.booking.updateMany({ where: { tripId, transport: type === "LAND" ? "BUS" : "FLIGHT" }, data: { transport: null } });
    const active = { tripId, status: "ACTIVE", deletedAt: null } as const;
    if (type === "AIR") {
      out.unseated = (await tx.seatAssignment.deleteMany({ where: { busId: { not: null }, booking: { tripId, transport: null } } })).count;
    } else {
      await tx.seatAssignment.deleteMany({ where: { flightId: { not: null }, booking: { tripId, transport: null } } });
      await ensureFirstBus(tx, tripId);
      const waiting = await tx.booking.findMany({ where: { ...active, transport: null, seat: null }, include: { groups: true, pilgrim: { select: { familyGroupId: true } } }, orderBy: [{ createdAt: "asc" }, { id: "asc" }] });
      const groupOf = (b: (typeof waiting)[number]) => b.groups[0]?.groupId ?? b.pilgrim.familyGroupId ?? b.id;
      const together = new Map<string, string[]>(); // families stay next to each other, in the order their first member was added
      for (const b of waiting) together.set(groupOf(b), [...(together.get(groupOf(b)) ?? []), b.id]);
      for (const id of [...together.values()].flat()) { await seatOnBus(tx, tripId, id); out.seated++; }
      const holders = await tx.booking.findMany({ where: { ...active, tripRole: { in: ["CONTRACTOR", "DRIVER", "ASSISTANT"] }, seat: { busId: { not: null } } }, include: { seat: { include: { bus: true } } } });
      const count = new Map<string, number>();
      for (const h of holders) { const k = `${TRIP_ROLE_LABELS[h.tripRole as TripRole]} في باص ${h.seat!.bus!.number}`; count.set(k, (count.get(k) ?? 0) + 1); }
      out.roleClashes = [...count].filter(([, n]) => n > 1).map(([k, n]) => `${n} ${k}`);
    }
    for (const b of await tx.booking.findMany({ where: { ...active, priceManual: false, installments: false, priceAmount: { not: null } }, include: { payments: true } })) {
      const sarf = type === "LAND" ? 0 : Math.max(0, (b.sarfNotEntitled ? trip.noSarfAmount : b.sarfByPilgrim ? trip.sarfAmount : 0) ?? 0);
      if (sarf === b.sarfAmount) continue;
      const price = Math.max(0, round2(b.priceAmount! - b.sarfAmount + sarf));
      if (price < b.priceAmount! && price < paidTotal(b.payments.map((p) => ({ kind: p.kind, credited: Number(p.credited) }))) - 0.005) { out.notRepriced++; continue; }
      const after = await tx.booking.update({ where: { id: b.id }, data: { priceAmount: price, sarfAmount: sarf } });
      await auditChanges(tx, user, "Booking", b.id, b, after, ["priceAmount", "sarfAmount"] as never);
      out.repriced++;
    }
    await syncFamilyDiscounts(tx, user, tripId);
    return out;
  });
}
