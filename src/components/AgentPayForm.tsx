"use client";
import { useActionState, useState } from "react";
import { recordAgentPayment } from "@/app/(app)/bookings/[id]/actions";
import { DateInput } from "@/components/DateInput";

export type AgentOpen = { id: string; name: string; total: number; trips: { id: string; label: string; balance: number }[] };
const usd = (n: number) => `$${n.toLocaleString("en-US", { maximumFractionDigits: 2 })}`;

/** «دفعة من وكيل»: money the agent paid to the company as a lump sum. It is split automatically over his pilgrims that still owe (oldest trip first, after the commission). */
export function AgentPayForm({ agents, rate, today, initialAgent }: { agents: AgentOpen[]; rate: number; today: string; initialAgent?: string }) {
  const [agentId, setAgentId] = useState(initialAgent && agents.some((a) => a.id === initialAgent) ? initialAgent : "");
  const [tripId, setTripId] = useState("");
  const [st, action, pending] = useActionState(recordAgentPayment, {} as { error?: string; ok?: boolean; receiptNo?: number; parts?: number; batchId?: string });
  const agent = agents.find((a) => a.id === agentId);
  const left = agent ? (tripId ? agent.trips.find((t) => t.id === tripId)?.balance ?? 0 : agent.total) : 0;
  return (
    <form action={action} className="space-y-3">
      <div className="grid gap-2 sm:grid-cols-2">
        <div><label className="label" htmlFor="ap-agent">الوكيل *</label>
          <select id="ap-agent" name="agentId" className="input" value={agentId} onChange={(e) => { setAgentId(e.target.value); setTripId(""); }} required>
            <option value="" disabled>— اختر الوكيل —</option>
            {agents.map((a) => <option key={a.id} value={a.id}>{a.name} — متبقٍ {usd(a.total)}</option>)}
          </select></div>
        <div><label className="label" htmlFor="ap-trip">الرحلة (اختياري)</label>
          <select id="ap-trip" name="tripId" className="input" value={tripId} onChange={(e) => setTripId(e.target.value)} disabled={!agent}>
            <option value="">كل رحلات الوكيل</option>
            {agent?.trips.map((t) => <option key={t.id} value={t.id}>{t.label} — متبقٍ {usd(t.balance)}</option>)}
          </select></div>
      </div>
      {agent && <p className="rounded-lg bg-canvas px-3 py-2 text-sm">المتبقي على الوكيل بعد خصم عمولته{tripId ? " في هذه الرحلة" : ""}: <b>{usd(left)}</b>. الدفعة تُوزَّع تلقائياً على معتمريه الذين عليهم باقي (الرحلة الأقدم أولاً) ويأخذ كل معتمر وصلاً.</p>}
      <div className="flex flex-wrap items-end gap-2">
        <div><label className="label" htmlFor="ap-amount">المبلغ *</label><input id="ap-amount" name="amount" type="number" min="0.01" step="0.01" className="input w-32" dir="ltr" required /></div>
        <div><label className="label">العملة</label><select name="currency" defaultValue="USD" className="input w-24"><option value="USD">دولار</option><option value="IQD">دينار</option></select></div>
        <div><label className="label">سعر الصرف (إن كان بالدينار)</label><input name="rate" type="number" defaultValue={rate} className="input w-28" dir="ltr" /></div>
        <div><label className="label">الطريقة</label><select name="method" className="input w-24"><option value="CASH">نقداً</option><option value="TRANSFER">حوالة</option><option value="CARD">بطاقة</option><option value="OTHER">أخرى</option></select></div>
        <div><label className="label">التاريخ</label><DateInput name="paidAt" defaultValue={today} className="input w-28" /></div>
        <div><label className="label">ملاحظة</label><input name="note" className="input w-40" /></div>
        <button className="btn" disabled={pending || !agentId}>تسجيل دفعة الوكيل</button>
      </div>
      {st.error && <p role="alert" className="alert-bad">{st.error}</p>}
      {st.ok && <p role="status" className="rounded-lg border border-emerald-200 bg-emerald-50 px-3 py-2 text-sm font-bold text-emerald-800">تم تسجيل دفعة الوكيل وتوزيعها على {st.parts} معتمر{st.receiptNo ? ` — أول وصل رقم ${st.receiptNo}` : ""}. {st.batchId && <a className="underline" href={`/api/payments/batch/${st.batchId}/receipts`}>طباعة كل الوصولات (PDF)</a>}</p>}
    </form>
  );
}
