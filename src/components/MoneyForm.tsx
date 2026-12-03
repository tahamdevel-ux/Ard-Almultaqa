"use client";
import { useActionState, type ReactNode } from "react";
import type { FormState } from "@/app/(app)/bookings/[id]/actions";

export function MoneyForm({ action, children, submit, danger, confirm }: { action: (p: FormState, f: FormData) => Promise<FormState>; children: ReactNode; submit: string; danger?: boolean; confirm?: string }) {
  const [st, fa, pending] = useActionState(action, {} as FormState);
  return (
    <form action={fa} className="flex flex-wrap items-end gap-2" onSubmit={(e) => { if (confirm && !window.confirm(confirm)) e.preventDefault(); }}>
      {children}
      <button className={danger ? "btn-danger" : "btn"} disabled={pending}>{submit}</button>
      {st.error && <span role="alert" className="text-sm font-bold text-red-700">{st.error}</span>}
      {st.ok && <span role="status" className="text-sm font-bold text-green-800">تم{st.parts && st.parts > 1 ? ` — وُزّعت على ${st.parts} أفراد، ولكل فرد وصله الخاص (أول وصل رقم ${st.receiptNo}): تجدها في عمود «الوصولات» أمام كل اسم` : st.receiptNo ? ` — وصل رقم ${st.receiptNo}` : ""}{st.batchId && <> — <a className="underline" href={`/api/payments/batch/${st.batchId}/receipts`}>طباعة كل وصولات الدفعة (PDF)</a></>}</span>}
    </form>
  );
}
