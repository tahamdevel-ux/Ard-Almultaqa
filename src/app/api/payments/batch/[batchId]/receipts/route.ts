import { NextResponse } from "next/server";
import { db } from "@/server/db";
import { AuthError, requirePermission } from "@/server/auth";
import { canSeeTrip } from "@/server/trips";
import { renderBatchReceipts } from "@/outputs/render";

export const runtime = "nodejs";
export const maxDuration = 60;

/** Every receipt of one batch (a whole-family payment or a lump sum from an agent) in one PDF, one page per pilgrim. */
export async function GET(_r: Request, { params }: { params: Promise<{ batchId: string }> }) {
  try {
    const user = await requirePermission("payments.view");
    const { batchId } = await params;
    const pays = await db.payment.findMany({ where: { batchId }, include: { booking: { include: { trip: true } } }, orderBy: { receiptNo: "asc" } });
    if (!pays.length) return NextResponse.json({ error: "not found" }, { status: 404 });
    if (pays.some((p) => !canSeeTrip(user, p.booking.trip))) return NextResponse.json({ error: "forbidden" }, { status: 403 });
    const buf = await renderBatchReceipts(pays.map((p) => p.id));
    return new NextResponse(new Uint8Array(buf), { headers: { "Content-Type": "application/pdf", "Content-Disposition": `inline; filename="receipts-${pays[0].receiptNo}-${pays[pays.length - 1].receiptNo}.pdf"`, "Cache-Control": "private, no-store" } });
  } catch (e) {
    if (e instanceof AuthError) return NextResponse.json({ error: e.message }, { status: e.status });
    throw e;
  }
}
