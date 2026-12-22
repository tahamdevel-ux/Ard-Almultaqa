import Link from "@/components/Link";
import { db } from "@/server/db";
import { requirePage } from "@/server/auth";
import { getSetting } from "@/server/settings";
import { fullNameAr } from "@/server/pilgrims";
import { agentOpenBookings } from "@/server/payments";
import { formatDate } from "@/domain/dates";
import { round2 } from "@/domain/money";
import { tripLabel } from "@/lib/tripLabel";
import { AccountsPayForm } from "@/components/AccountsPayForm";
import { AgentPayForm, type AgentOpen } from "@/components/AgentPayForm";

export default async function PayPage({ searchParams }: { searchParams: Promise<{ booking?: string; agent?: string }> }) {
  await requirePage("payments.record");
  const { booking, agent } = await searchParams;
  const forAgent = agent !== undefined; // «?agent=» (empty) opens the agent form with nothing chosen
  const rate = await getSetting("usdRate");
  const today = formatDate(new Date(Date.UTC(new Date().getFullYear(), new Date().getMonth(), new Date().getDate())));
  const tab = (href: string, label: string, on: boolean) => (
    <Link href={href} aria-current={on ? "page" : undefined} className={"rounded-full border px-4 py-1.5 text-sm font-bold " + (on ? "border-brand bg-brand text-white" : "border-line bg-white text-brand-dark hover:bg-canvas")}>{label}</Link>
  );

  let body: React.ReactNode;
  if (forAgent) {
    // agents with an open balance (after their commission), with their trips, for the lump-sum form
    const agents = await db.agent.findMany({ where: { deletedAt: null }, orderBy: { name: "asc" }, select: { id: true, name: true } });
    const trips = new Map((await db.trip.findMany({ where: { deletedAt: null }, select: { id: true, tripNo: true, name: true } })).map((t) => [t.id, tripLabel(t)]));
    const list: AgentOpen[] = [];
    for (const a of agents) {
      const open = await agentOpenBookings(a.id);
      if (!open.length) continue;
      const byTrip = new Map<string, number>();
      for (const b of open) byTrip.set(b.tripId, round2((byTrip.get(b.tripId) ?? 0) + b.balance));
      list.push({ id: a.id, name: a.name, total: round2(open.reduce((n, b) => n + b.balance, 0)), trips: [...byTrip].map(([id, balance]) => ({ id, label: trips.get(id) ?? id, balance })) });
    }
    body = (
      <>
        <AgentPayForm agents={list} rate={rate} today={today} initialAgent={agent} />
        <p className="mt-2 text-xs text-brand-mid">لدفعة سلّمها الوكيل للشركة دفعة واحدة دون تحديد معتمر. لا تتجاوز المتبقي عليه بعد العمولة؛ وتظهر كدفعة «عن طريق الوكيل» في حساب كل معتمر.</p>
      </>
    );
  } else {
    const [bookings, agents] = await Promise.all([
      db.booking.findMany({
        where: { status: "ACTIVE", deletedAt: null, trip: { deletedAt: null, archivedAt: null } }, include: { pilgrim: true, trip: true },
        orderBy: [{ trip: { createdAt: "desc" } }, { tripId: "desc" }, { createdAt: "asc" }],
      }),
      db.agent.findMany({ where: { deletedAt: null }, orderBy: { name: "asc" }, select: { id: true, name: true } }),
    ]);
    body = (
      <>
        <AccountsPayForm bookings={bookings.map((b) => ({ id: b.id, label: `${fullNameAr(b.pilgrim)} (${b.pilgrim.passportNo})`, trip: tripLabel(b.trip), agentId: b.agentId }))}
          agents={agents} rate={rate} today={today} initialBooking={booking} />
        <p className="mt-2 text-xs text-brand-mid">يُحسب المبلغ بالدولار؛ عند الدفع بالدينار اكتب سعر الصرف وقت التسديد. الدفعة لا تتجاوز المتبقي على الحجز.</p>
      </>
    );
  }
  return (
    <div className="space-y-4">
      <div className="flex items-center justify-between"><h1 className="page-title">تسجيل دفعة</h1><Link href="/accounts" className="btn-secondary">رجوع للحسابات</Link></div>
      <div className="flex flex-wrap gap-2" role="group" aria-label="نوع الدفعة">{tab("/accounts/pay", "دفعة معتمر", !forAgent)}{tab("/accounts/pay?agent=", "دفعة من وكيل", forAgent)}</div>
      <section className="card">{body}</section>
    </div>
  );
}
