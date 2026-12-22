import Link from "@/components/Link";
import { requirePage } from "@/server/auth";
import { can } from "@/lib/permissions";
import { accountsOverview, paymentsLog } from "@/server/accounts";
import { parsePeriod, PERIOD_LABELS, type Period } from "@/domain/accounts";
import { remainingState } from "@/domain/labels";
import { formatMoney } from "@/domain/money";
import { formatDate } from "@/domain/dates";
import { tripLabel } from "@/lib/tripLabel";
import { Bar, StatCard } from "@/components/charts";
import { Icon } from "@/components/icons";

type Tab = "trips" | "pilgrims" | "agents" | "payments";
const TABS: [Tab, string][] = [["trips", "الرحلات"], ["pilgrims", "المعتمرين"], ["agents", "الوكلاء"], ["payments", "سجل الدفعات"]];
const usd = (n: number) => formatMoney(n, "USD");
const num = "px-3 py-2 text-right tabular-nums"; // money columns: right-aligned
const remainCls = (n: number) => { const k = remainingState(n).kind; return k === "owed" ? " font-bold text-red-700" : k === "extra" ? " font-bold text-green-800" : ""; };
const remainTxt = (n: number) => { const r = remainingState(n); return r.kind === "extra" ? `زيادة مدفوعة ${usd(r.abs)}` : usd(r.abs); };

export default async function AccountsPage({ searchParams }: { searchParams: Promise<Record<string, string | undefined>> }) {
  const user = await requirePage("payments.view");
  const sp = await searchParams;
  const period = parsePeriod(sp.period);
  const tab: Tab = (TABS.find(([k]) => k === sp.tab)?.[0]) ?? "trips";
  const q = (sp.q ?? "").replace(/\0/g, "").trim();
  const f = { period, trip: sp.trip || undefined, agent: sp.agent || undefined, onlyDue: sp.due === "1", hideArchived: sp.hideArchived === "1" };
  const data = await accountsOverview(f);
  const logData = tab === "payments" ? await paymentsLog(period, q, Number(sp.page) || 1) : null;
  const log = logData?.rows ?? [];
  const link = (over: Record<string, string | undefined>) => {
    const p = new URLSearchParams();
    const merged: Record<string, string | undefined> = { period: period === "all" ? undefined : period, tab, hideArchived: f.hideArchived ? "1" : undefined, ...over };
    for (const [k, v] of Object.entries(merged)) if (v) p.set(k, v);
    const s = p.toString();
    return "/accounts" + (s ? `?${s}` : "");
  };
  const PAGE = 100; // the pilgrims tab shows 100 bookings per page (thousands of rows made the page megabytes big)
  const pTotal = data.pilgrimRows.length, pPages = Math.max(1, Math.ceil(pTotal / PAGE)), pPage = Math.min(Math.max(1, Math.floor(Number(sp.page)) || 1), pPages);
  const pilgrimPage = data.pilgrimRows.slice((pPage - 1) * PAGE, pPage * PAGE);
  const filterTrip = f.trip ? data.tripRows.find((t) => t.trip.id === f.trip)?.trip : undefined;
  const filterAgent = f.agent ? data.agents.find((a) => a.id === f.agent) : undefined;

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h1 className="page-title">الحسابات</h1>
        {can(user.role, "payments.record") && <Link href="/accounts/pay" className="btn">تسجيل دفعة</Link>}
      </div>

      <nav aria-label="الفترة" className="flex flex-wrap gap-2 text-sm">
        {(["month", "3m", "all"] as Period[]).map((p) => (
          <Link key={p} href={link({ period: p === "all" ? undefined : p })} aria-current={p === period ? "true" : undefined}
            className={"rounded-lg px-3 py-1.5 font-bold " + (p === period ? "bg-brand text-white" : "bg-white border border-line text-brand-dark")}>{PERIOD_LABELS[p]}</Link>
        ))}
        <Link href={link({ hideArchived: f.hideArchived ? undefined : "1" })} className={"rounded-lg px-3 py-1.5 font-bold border " + (f.hideArchived ? "bg-brand text-white border-brand" : "bg-white border-line text-brand-dark")}>إخفاء الرحلات المؤرشفة</Link>
      </nav>
      {period !== "all" && <p className="text-xs text-brand-mid">الفترة تُحتسب حسب <b>تاريخ إنشاء الرحلة</b> في البطاقات وأقسام الرحلات والمعتمرين والوكلاء، وحسب <b>تاريخ الدفعة</b> في سجل الدفعات.</p>}

      <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
        <StatCard label="المطلوب" value={usd(data.totals.due)} icon={<Icon name="wallet" size={22} />} />
        <StatCard label="المستلم" value={usd(data.totals.received)} icon={<Icon name="check" size={22} />} tone="green" />
        <StatCard label="الباقي" value={usd(data.totals.remaining)} icon={<Icon name="alert" size={22} />} tone="red" />
        <StatCard label="عمولات الوكلاء" value={usd(data.totals.commission)} icon={<Icon name="agent" size={22} />} tone="gold" />
      </div>

      <nav aria-label="الأقسام" className="flex flex-wrap gap-1 border-b border-line">
        {TABS.map(([k, l]) => (
          <Link key={k} href={link({ tab: k, trip: undefined, agent: undefined, due: undefined, q: undefined })} aria-current={k === tab ? "page" : undefined}
            className={"-mb-px rounded-t-lg border border-b-0 px-4 py-2 text-sm font-bold " + (k === tab ? "border-line bg-white text-brand-dark" : "border-transparent text-brand-mid hover:text-brand-dark")}>{l}</Link>
        ))}
      </nav>

      {tab === "trips" && (
        <section className="card overflow-x-auto p-0">
          <table className="rt w-full">
            <thead><tr><th className="th">الرحلة</th><th className="th">المعتمرون</th><th className="th text-right">المطلوب</th><th className="th text-right">المستلم</th><th className="th text-right">الباقي</th><th className="th w-40">نسبة التسديد</th></tr></thead>
            <tbody>
              {data.tripRows.map((r) => (
                <tr key={r.trip.id} data-href={link({ tab: "pilgrims", trip: r.trip.id })} className="hover:bg-canvas">
                  <td className="td font-bold"><Link className="text-brand underline" href={link({ tab: "pilgrims", trip: r.trip.id })}>{tripLabel(r.trip)}</Link>{r.deleted && <span className="chip chip-bad ms-1" title="رحلة محذوفة: تظهر لأن عليها مبالغ مستلمة">محذوفة</span>}</td>
                  <td className="td">{r.pilgrims}</td>
                  <td className={num}>{usd(r.due)}</td><td className={num + " text-green-800"}>{usd(r.received)}</td>
                  <td className={num + remainCls(r.remaining)}>{remainTxt(r.remaining)}</td>
                  <td className="td"><Bar value={r.percent} max={100} tone={r.percent >= 100 ? "brand" : "gold"} /><span className="text-xs text-brand-mid">{r.percent}%</span></td>
                </tr>
              ))}
              {data.tripRows.length === 0 && <tr><td className="td text-center text-brand-mid" colSpan={6}>لا توجد رحلات في هذه الفترة</td></tr>}
            </tbody>
          </table>
        </section>
      )}

      {tab === "pilgrims" && (
        <section className="space-y-2">
          <div className="flex flex-wrap items-center gap-3 text-sm">
            {(filterTrip || filterAgent) && (
              <span className="chip chip-gray">{filterTrip ? `الرحلة: ${tripLabel(filterTrip)}` : `الوكيل: ${filterAgent?.name}`} <Link className="underline" href={link({ trip: undefined, agent: undefined })}>إزالة</Link></span>
            )}
            {filterAgent && <Link className="btn-secondary btn-sm" href={`/accounts/pay?agent=${filterAgent.id}`}>تسجيل دفعة من هذا الوكيل</Link>}
            <Link className={"rounded-lg border px-3 py-1.5 font-bold " + (f.onlyDue ? "bg-brand text-white" : "bg-white border-line text-brand-dark")}
              href={link({ trip: f.trip, agent: f.agent, due: f.onlyDue ? undefined : "1" })}>عليهم باقي فقط</Link>
          </div>
          <p className="text-xs text-brand-mid">لمعتمر مسجَّل عن طريق وكيل: المطلوب للشركة = السعر − عمولة الوكيل، والباقي بعد العمولة (كما في كشف الوكيل).</p>
          <div className="card overflow-x-auto p-0">
            <table className="rt w-full">
              <thead><tr><th className="th">الاسم</th><th className="th">الرحلة</th><th className="th">الوكيل</th><th className="th text-right">المطلوب</th><th className="th text-right">المستلم</th><th className="th text-right">الباقي</th></tr></thead>
              <tbody>
                {pilgrimPage.map((r) => (
                  <tr key={r.bookingId} data-href={`/bookings/${r.bookingId}`} className="hover:bg-canvas">
                    <td className="td font-bold"><Link className="text-brand underline" href={`/bookings/${r.bookingId}`}>{r.name}</Link>{r.status === "CANCELLED" && <span className="chip chip-bad ms-2">ملغى</span>}</td>
                    <td className="td">{tripLabel(r.trip)}{r.deleted && <span className="chip chip-bad ms-1">محذوفة</span>}</td><td className="td">{r.agent?.name ?? "—"}</td>
                    <td className={num}>{usd(r.net)}{r.commission > 0 && <div className="text-xs font-normal text-brand-mid" title="المطلوب للشركة = السعر − عمولة الوكيل">السعر {usd(r.due)} − عمولة {usd(r.commission)}</div>}</td><td className={num + " text-green-800"}>{usd(r.received)}</td>
                    <td className={num + remainCls(r.remainingNet)}>{remainTxt(r.remainingNet)}</td>
                  </tr>
                ))}
                {data.pilgrimRows.length === 0 && <tr><td className="td text-center text-brand-mid" colSpan={6}>لا توجد نتائج</td></tr>}
              </tbody>
            </table>
          </div>
          {pPages > 1 && (
            <nav className="flex items-center justify-between text-sm" aria-label="صفحات المعتمرين">
              {pPage > 1 ? <Link className="btn-secondary" href={link({ trip: f.trip, agent: f.agent, due: f.onlyDue ? "1" : undefined, page: String(pPage - 1) })}>السابق</Link> : <span />}
              <span className="text-brand-mid">صفحة {pPage} من {pPages} — {pTotal} حجز</span>
              {pPage < pPages ? <Link className="btn-secondary" href={link({ trip: f.trip, agent: f.agent, due: f.onlyDue ? "1" : undefined, page: String(pPage + 1) })}>التالي</Link> : <span />}
            </nav>
          )}
        </section>
      )}

      {tab === "agents" && (
        <section className="card overflow-x-auto p-0">
          <table className="rt w-full">
            <thead><tr><th className="th">الوكيل</th><th className="th">المعتمرون</th><th className="th text-right">المطلوب</th><th className="th text-right">مستلم عن طريقه</th><th className="th text-right">مستلم مباشر من معتمريه</th><th className="th text-right">الباقي</th><th className="th text-right">العمولة</th></tr></thead>
            <tbody>
              {data.agentRows.map((r) => (
                <tr key={r.agent.id} data-href={link({ tab: "pilgrims", agent: r.agent.id })} className="hover:bg-canvas">
                  <td className="td font-bold"><Link className="text-brand underline" href={link({ tab: "pilgrims", agent: r.agent.id })}>{r.agent.name}</Link></td>
                  <td className="td">{r.pilgrims}</td>
                  <td className={num}>{usd(r.net)}{r.commission > 0 && <div className="text-xs font-normal text-brand-mid" title="المطلوب للشركة = السعر − عمولة الوكيل">السعر {usd(r.due)} − عمولة {usd(r.commission)}</div>}</td><td className={num + " text-green-800"}>{usd(r.viaAgent)}</td><td className={num + " text-green-800"}>{usd(r.direct)}</td>
                  <td className={num + remainCls(r.remainingNet)}>{remainTxt(r.remainingNet)}</td><td className={num}>{usd(r.commission)}</td>
                </tr>
              ))}
              {data.agentRows.length === 0 && <tr><td className="td text-center text-brand-mid" colSpan={7}>لا يوجد وكلاء</td></tr>}
            </tbody>
          </table>
        </section>
      )}

      {tab === "payments" && (
        <section className="space-y-2">
          <form className="flex gap-2" action="/accounts">
            {period !== "all" && <input type="hidden" name="period" value={period} />}<input type="hidden" name="tab" value="payments" />
            <input name="q" defaultValue={q} className="input" placeholder="بحث برقم الوصل أو اسم المعتمر" aria-label="بحث في الدفعات" />
            <button className="btn-secondary">بحث</button>
          </form>
          {logData && (
            <div className="grid grid-cols-2 gap-3 text-center sm:grid-cols-4">
              {([["عدد الحركات", String(logData.count)], ["المستلم", usd(logData.totals.received)], ["المُسترد", usd(logData.totals.refunded)], ["الصافي", usd(logData.totals.net)]] as const).map(([l, v]) => (
                <div key={l} className="card"><div className="text-xs text-brand-mid">{l}</div><div className="font-bold tabular-nums">{v}</div></div>
              ))}
            </div>
          )}
          <div className="card overflow-x-auto p-0">
            <table className="rt w-full">
              <thead><tr>{["التاريخ", "رقم الوصل", "المعتمر", "الرحلة"].map((h) => <th key={h} className="th">{h}</th>)}<th className="th text-right">المبلغ (USD)</th><th className="th">بالدينار</th><th className="th">المصدر</th><th className="th">سجّلها</th></tr></thead>
              <tbody>
                {log.map((p) => {
                  const sign = p.kind === "PAYMENT" ? 1 : -1;
                  return (
                    <tr key={p.id} data-href={`/bookings/${p.bookingId}`} className="hover:bg-canvas">
                      <td className="td">{formatDate(p.paidAt)}</td>
                      <td className="td ltr"><a className="text-brand underline" href={`/api/payments/${p.id}/receipt`}>{p.receiptNo}</a>{p.kind === "REFUND" && <span className="chip chip-bad ms-1">استرداد</span>}</td>
                      <td className="td"><Link className="underline" href={`/bookings/${p.bookingId}`}>{p.pilgrimName}</Link></td>
                      <td className="td">{tripLabel(p.booking.trip)}</td>
                      <td className={num + (sign < 0 ? " text-red-700" : " text-green-800")}>{usd(sign * Number(p.credited))}</td>
                      <td className="td ltr">{p.currency === "IQD" ? `${p.amount.toLocaleString("en-US")} د.ع @ ${p.exchangeRate ?? ""}` : ""}</td>
                      <td className="td">{p.source === "AGENT" ? `عن طريق الوكيل${p.agentName ? ` (${p.agentName})` : ""}` : "مباشر"}</td>
                      <td className="td">{p.receivedByName}</td>
                    </tr>
                  );
                })}
                {log.length === 0 && <tr><td className="td text-center text-brand-mid" colSpan={8}>لا توجد دفعات</td></tr>}
              </tbody>
            </table>
          </div>
          {logData && logData.pages > 1 && (
            <nav className="flex items-center justify-between text-sm" aria-label="صفحات السجل">
              {logData.page > 1 ? <Link className="btn-secondary" href={link({ q: q || undefined, page: String(logData.page - 1) })}>السابق</Link> : <span />}
              <span className="text-brand-mid">صفحة {logData.page} من {logData.pages}</span>
              {logData.page < logData.pages ? <Link className="btn-secondary" href={link({ q: q || undefined, page: String(logData.page + 1) })}>التالي</Link> : <span />}
            </nav>
          )}
        </section>
      )}
    </div>
  );
}
