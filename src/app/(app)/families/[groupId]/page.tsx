import { Breadcrumbs } from "@/components/Breadcrumbs";
import Link from "@/components/Link";
import { notFound, redirect } from "next/navigation";
import { db } from "@/server/db";
import { requirePage } from "@/server/auth";
import { can } from "@/lib/permissions";
import { canSeeTrip } from "@/server/trips";
import { getSetting } from "@/server/settings";
import { familyAccount } from "@/server/payments";
import { formatDate } from "@/domain/dates";
import { tripLabel } from "@/lib/tripLabel";
import { formatMoney } from "@/domain/money";
import { ROOM_TYPE_LABELS } from "@/domain/rooming";
import { DiscountFields } from "@/components/DiscountEditor";
import { MoneyForm } from "@/components/MoneyForm";
import { DateInput } from "@/components/DateInput";
import { PaymentSourceFields } from "@/components/PaymentSourceFields";
import { payFamily } from "./actions";

const METHOD = { CASH: "نقداً", TRANSFER: "حوالة", CARD: "بطاقة", OTHER: "أخرى" } as const;

export default async function FamilyPage({ params }: { params: Promise<{ groupId: string }> }) {
  const user = await requirePage("payments.view");
  const { groupId } = await params;
  const fam = await familyAccount(groupId);
  if (!fam || !fam.tripId) notFound();
  const trip = await db.trip.findUniqueOrThrow({ where: { id: fam.tripId } });
  if (!canSeeTrip(user, trip)) redirect("/forbidden");
  const head = fam.members.find((m) => m.isHead);
  const rate = await getSetting("usdRate");
  const wp = can(user.role, "payments.record");
  const agents = await db.agent.findMany({ where: { deletedAt: null }, orderBy: { name: "asc" }, select: { id: true, name: true } });
  const today = formatDate(new Date(Date.UTC(new Date().getFullYear(), new Date().getMonth(), new Date().getDate())));
  const cur = fam.members.find((m) => m.price != null)?.currency ?? "USD";
  // payments recorded for the whole family at once: one batch each, with a link that prints every member's receipt together
  const batchMap = new Map<string, { id: string; paidAt: Date; currency: typeof cur; total: number; count: number }>();
  for (const r of fam.members.flatMap((m) => m.receipts)) {
    if (!r.batchId || r.kind !== "PAYMENT") continue;
    const b = batchMap.get(r.batchId) ?? { id: r.batchId, paidAt: r.paidAt, currency: r.currency, total: 0, count: 0 };
    b.total = Math.round((b.total + r.amount) * 100) / 100; b.count += 1; batchMap.set(r.batchId, b);
  }
  const batches = [...batchMap.values()].sort((a, b) => b.paidAt.getTime() - a.paidAt.getTime());

  return (
    <div className="space-y-4">
      <Breadcrumbs items={[{ label: "الرحلات", href: "/trips" }, { label: tripLabel(trip), href: `/trips/${trip.id}` }, { label: "حساب الأسرة" }]} />
      <div>
        <h1 className="page-title">حساب الأسرة{head ? ` — ${head.pilgrimName}` : ""}</h1>
        <p className="text-sm text-brand-mid"><Link className="underline" href={`/trips/${trip.id}`}>{tripLabel(trip)}</Link> · {fam.members.length} أفراد · رب الأسرة: {head?.pilgrimName ?? "غير محدد"}</p>
      </div>
      <div className="grid gap-3 sm:grid-cols-3">
        {fam.totals.map((t) => (
          <div key={t.currency} className="contents">
            <div className="card text-center"><div className="text-xs text-brand-mid">مجموع الأسعار</div><div className="text-lg font-bold">{formatMoney(t.price, t.currency)}</div></div>
            <div className="card text-center"><div className="text-xs text-brand-mid">مجموع المدفوع</div><div className="text-lg font-bold text-green-800">{formatMoney(t.paid, t.currency)}</div></div>
            <div className="card text-center"><div className="text-xs text-brand-mid">المتبقي على الأسرة</div><div className={"text-lg font-bold " + (t.balance > 0 ? "text-red-700" : "")}>{formatMoney(t.balance, t.currency)}</div></div>
          </div>
        ))}
      </div>
      <section className="card overflow-x-auto p-0">
        <table className="w-full">
          <thead><tr>{["الاسم", "الغرفة", "الخصم", "السعر", "المدفوع", "المتبقي", "الوصولات", ""].map((h) => <th key={h} className="th">{h}</th>)}</tr></thead>
          <tbody>
            {fam.members.map((m) => (
              <tr key={m.bookingId} data-href={`/bookings/${m.bookingId}`}>
                <td className="td font-bold">{m.pilgrimName}{m.isHead && <span className="chip chip-ok ms-2">رب الأسرة</span>}</td>
                <td className="td">{m.roomType ? ROOM_TYPE_LABELS[m.roomType as keyof typeof ROOM_TYPE_LABELS] : "—"}</td>
                <td className="td text-sm">{m.discounts.length ? m.discounts.map((d, i) => <div key={i}><b className="text-emerald-800">{formatMoney(d.amount, "USD")}</b> <span className="text-xs text-brand-mid">{d.reason}</span></div>) : <span className="text-brand-mid">—</span>}</td>
                <td className="td">{m.price == null ? <span className="chip chip-warn">بلا سعر</span> : formatMoney(m.price, m.currency)}</td>
                <td className="td">{formatMoney(m.paid, m.currency)}</td>
                <td className="td">{m.balance == null ? "—" : formatMoney(m.balance, m.currency)}</td>
                <td className="td text-sm">
                  {m.receipts.length ? m.receipts.map((r) => (
                    <a key={r.id} className="me-2 inline-block underline" href={`/api/payments/${r.id}/receipt`} title={r.kind === "REFUND" ? "وصل استرداد" : "وصل دفعة"}>وصل {r.receiptNo}{r.kind === "REFUND" ? " (استرداد)" : ""}</a>
                  )) : <span className="text-brand-mid">—</span>}
                </td>
                <td className="td"><Link className="underline" href={`/bookings/${m.bookingId}`}>حسابه</Link></td>
              </tr>
            ))}
          </tbody>
        </table>
      </section>
      {batches.length > 0 && (
        <section className="card space-y-2">
          <h2 className="font-bold">دفعات الأسرة</h2>
          <ul className="space-y-1 text-sm">
            {batches.map((b) => (
              <li key={b.id} className="flex flex-wrap items-center gap-x-3 gap-y-1">
                <span>{formatDate(b.paidAt)}</span><b>{formatMoney(b.total, b.currency)}</b><span className="text-brand-mid">{b.count} وصولات (لكل فرد وصله)</span>
                <a className="underline" href={`/api/payments/batch/${b.id}/receipts`}>طباعة كل وصولات الدفعة (PDF)</a>
              </li>
            ))}
          </ul>
        </section>
      )}
      {wp && (
        <section className="card space-y-2">
          <h2 className="font-bold">استلام دفعة للأسرة</h2>
          <MoneyForm action={payFamily.bind(null, groupId)} submit="تسجيل دفعة الأسرة">
            <div><label className="label">المبلغ</label><input name="amount" type="number" min="0.01" step="0.01" className="input w-32" dir="ltr" required /></div>
            <div><label className="label">العملة</label><select name="currency" defaultValue={cur} className="input w-24"><option value="USD">دولار</option><option value="IQD">دينار</option></select></div>
            <div><label className="label">سعر الصرف (إن كان بالدينار)</label><input name="rate" type="number" defaultValue={rate} className="input w-28" dir="ltr" /></div>
            <div><label className="label">الطريقة</label><select name="method" className="input w-24">{Object.entries(METHOD).map(([k, l]) => <option key={k} value={k}>{l}</option>)}</select></div>
            <div><label className="label">التاريخ</label><DateInput name="paidAt" defaultValue={today} className="input w-28" /></div>
            <PaymentSourceFields agents={agents} />
            <div><label className="label">ملاحظة</label><input name="note" className="input w-40" /></div>
          </MoneyForm>
          <p className="text-xs text-brand-mid">يُوزَّع المبلغ على أفراد الأسرة بدءاً برب الأسرة، كل فرد حتى ما يتبقى عليه، ويحصل كل فرد على وصله الخاص فيبقى حسابه صحيحاً.</p>
        </section>
      )}
      {can(user.role, "prices.write") && !trip.archivedAt && (
        <section className="card max-w-sm space-y-2">
          <h2 className="font-bold">خصم العائلة</h2>
          <DiscountFields family={{ groupId, amount: fam.group.discount, reason: fam.group.discountReason, count: fam.members.length }} />
        </section>
      )}
    </div>
  );
}
