import { describe, it, expect, beforeEach, afterAll } from "vitest";
import ExcelJS from "exceljs";
import { db } from "@/server/db";
import { addPilgrimToTrips } from "@/server/bookings";
import { renderFlightList, renderManifest, renderTripManifestXlsx } from "./render";

const D = (s: string) => new Date(s + "T00:00:00Z");
async function wipe() {
  await db.payment.deleteMany(); await db.auditLog.deleteMany(); await db.officeRoomMember.deleteMany(); await db.officeRoom.deleteMany(); await db.seatAssignment.deleteMany();
  await db.bookingGroupMember.deleteMany(); await db.familyGroup.deleteMany(); await db.booking.deleteMany(); await db.bus.deleteMany(); await db.flight.deleteMany(); await db.trip.deleteMany(); await db.pilgrim.deleteMany();
}
beforeEach(wipe); afterAll(wipe);
let n = 0;
const sheetRows = async (buf: Buffer) => { const wb = new ExcelJS.Workbook(); await wb.xlsx.load(buf as never); const ws = wb.worksheets[0]; const out: string[][] = []; ws.eachRow((r) => out.push((r.values as unknown[]).slice(1).map((v) => String(v ?? "")))); return out; };

describe("pilgrim notes in the bus list and the flight list", () => {
  it("a «ملاحظات» column appears only for roles allowed to see health notes, and only when someone has a note", async () => {
    const t = await db.trip.create({ data: { name: "رحلة", transportType: "LAND", capacity: 5 } });
    const bus = await db.bus.create({ data: { tripId: t.id, number: "1", seatCount: 40 } });
    for (const notes of ["يحتاج كرسياً متحركاً", null]) {
      const p = await db.pilgrim.create({ data: { firstName: `ن${++n}`, fatherName: "ب", grandfatherName: "ج", familyName: "د", gender: "MALE", birthDate: D("1950-01-01"), passportNo: `N${95000000 + n}`, enGivenName: "A", enSurname: "B", passportExpiry: D("2035-01-01"), healthNotes: notes } });
      await addPilgrimToTrips(db, p.id, null, [t.id]);
    }
    const withNotes = await sheetRows(await renderManifest(t.id, bus.id, "xlsx", true));
    expect(withNotes.some((r) => r.includes("ملاحظات"))).toBe(true);
    expect(withNotes.some((r) => r.includes("يحتاج كرسياً متحركاً"))).toBe(true);
    // the Excel list also carries food, hotel, housing, phone, gender, agent, passport expiry, birth date and the English surname
    const head = withNotes.find((r) => r.includes("المقعد"))!;
    expect(head).toEqual(["المقعد", "الاسم بالعربي", "Name (passport)", "اللقب بالإنكليزي", "رقم الجواز", "ملاحظات", "اسم الأم", "الطعام", "الفندق", "نوع التسكين", "رقم الهاتف", "الجنس", "الفئة", "الوكيل", "تاريخ نفاذ الجواز", "تاريخ الميلاد"]);
    const person = withNotes.find((r) => r.includes("يحتاج كرسياً متحركاً"))!;
    expect(person).toEqual(expect.arrayContaining(["مع طعام", "ذكر", "بالغ", "01/01/2035", "01/01/1950", "B"]));
    const without = await sheetRows(await renderManifest(t.id, bus.id, "xlsx", false));
    expect(without.some((r) => r.includes("ملاحظات") || r.includes("يحتاج كرسياً متحركاً"))).toBe(false);
    const flight = await sheetRows(await renderFlightList(t.id, "xlsx", true));
    expect(flight.some((r) => r.includes("يحتاج كرسياً متحركاً"))).toBe(true);
    // the air list has the same extra columns as the bus list
    const fhead = flight.find((r) => r.includes("Name as in passport"))!;
    expect(fhead).toEqual(["#", "Name as in passport", "الاسم بالعربي", "اللقب بالإنكليزي", "رقم الجواز", "وسيلة النقل", "ملاحظات", "اسم الأم", "الطعام", "الفندق", "نوع التسكين", "رقم الهاتف", "الجنس", "الفئة", "الوكيل", "تاريخ نفاذ الجواز", "تاريخ الميلاد"]);
    const fperson = flight.find((r) => r.includes("يحتاج كرسياً متحركاً"))!;
    expect(fperson).toEqual(expect.arrayContaining(["مع طعام", "ذكر", "بالغ", "01/01/2035", "01/01/1950", "B"]));
    // nobody has a note: no empty column even for allowed roles
    await db.pilgrim.updateMany({ data: { healthNotes: null } });
    const none = await sheetRows(await renderManifest(t.id, bus.id, "xlsx", true));
    expect(none.some((r) => r.includes("ملاحظات"))).toBe(false);
  });
});

describe("whole-trip bus Excel", () => {
  it("one sheet lists every bus with a bus column, seated people by bus and seat, unseated last", async () => {
    const t = await db.trip.create({ data: { name: "رحلة", transportType: "LAND", capacity: 5 } });
    const b1 = await db.bus.create({ data: { tripId: t.id, number: "1", seatCount: 40 } });
    const b2 = await db.bus.create({ data: { tripId: t.id, number: "2", seatCount: 40 } });
    const ids: string[] = [];
    for (let i = 0; i < 3; i++) {
      const p = await db.pilgrim.create({ data: { firstName: `ك${++n}`, fatherName: "ب", grandfatherName: "ج", familyName: "د", gender: "MALE", birthDate: D("1980-01-01"), passportNo: `K${96000000 + n}`, enGivenName: "A", enSurname: "B", passportExpiry: D("2035-01-01") } });
      await addPilgrimToTrips(db, p.id, null, [t.id]);
      ids.push(p.id);
    }
    const bk = await db.booking.findMany({ where: { tripId: t.id }, orderBy: { createdAt: "asc" } });
    await db.seatAssignment.upsert({ where: { bookingId: bk[0].id }, update: { busId: b2.id, seatNo: 3 }, create: { bookingId: bk[0].id, busId: b2.id, seatNo: 3 } });
    await db.seatAssignment.upsert({ where: { bookingId: bk[1].id }, update: { busId: b1.id, seatNo: 5 }, create: { bookingId: bk[1].id, busId: b1.id, seatNo: 5 } });
    await db.seatAssignment.deleteMany({ where: { bookingId: bk[2].id } });
    const rows = await sheetRows(await renderTripManifestXlsx(t.id));
    const head = rows.find((r) => r.includes("الباص"))!;
    expect(head[0]).toBe("الباص");
    const data = rows.slice(rows.indexOf(head) + 1);
    expect(data.map((r) => r[0])).toEqual(["باص 1", "باص 2", "بدون باص"]);
  });
});
