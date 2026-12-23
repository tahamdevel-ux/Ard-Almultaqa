"use client";
import { useActionState, useState } from "react";
import { usePopover } from "@/components/usePopover";
import { saveDiscount } from "@/app/(app)/bookings/discountActions";
import type { FormState } from "@/app/(app)/bookings/[id]/actions";

export type DiscountValue = { amount: number; reason: string | null };
export type DiscountFamily = DiscountValue & { groupId: string; count: number };

/** Amount + reason of a discount for one pilgrim, or for his whole family when he has one. */
export function DiscountFields({ bookingId, own, family }: { bookingId?: string; own?: DiscountValue; family?: DiscountFamily }) {
  const [st, fa, pending] = useActionState(saveDiscount, {} as FormState);
  const [target, setTarget] = useState(own ? "PILGRIM" : "FAMILY");
  const cur = target === "FAMILY" ? family : own;
  return (
    <form action={fa} className="space-y-2">
      {bookingId && <input type="hidden" name="bookingId" value={bookingId} />}
      {family && <input type="hidden" name="groupId" value={family.groupId} />}
      {own && family ? (
        <label className="block"><span className="label">الخصم لمن؟</span>
          <select name="target" className="input" value={target} onChange={(e) => setTarget(e.target.value)}>
            <option value="PILGRIM">هذا المعتمر فقط</option><option value="FAMILY">العائلة كلها ({family.count} أفراد)</option>
          </select></label>
      ) : <input type="hidden" name="target" value={target} />}
      <div key={target} className="space-y-2">
        <label className="block"><span className="label">مبلغ الخصم $ {target === "FAMILY" ? "(مجموع العائلة)" : ""}</span><input name="amount" type="number" min="0" step="0.01" dir="ltr" className="input" defaultValue={cur?.amount || ""} placeholder="0" /></label>
        <label className="block"><span className="label">السبب (اختياري)</span><input name="reason" maxLength={200} className="input" defaultValue={cur?.reason ?? ""} /></label>
      </div>
      <p className="text-xs text-brand-mid">{target === "FAMILY" ? "يُقسَّم المبلغ بالتساوي على أفراد العائلة. " : ""}لإلغاء الخصم اترك المبلغ فارغاً.</p>
      <div className="flex flex-wrap items-center gap-2">
        <button className="btn btn-sm" disabled={pending}>حفظ الخصم</button>
        {st.error && <span role="alert" className="text-xs font-bold text-red-700">{st.error}</span>}
        {st.ok && <span role="status" className="text-xs font-bold text-emerald-800">تم الحفظ</span>}
      </div>
      {st.ok && <DoneMark />}
    </form>
  );
}
/** Tells the popover around the form that the save went through (it closes itself). */
function DoneMark() { return <span hidden data-done ref={(el) => { const d = el?.closest("details"); if (d) d.open = false; }} />; }

/** The small «خصم» button of a row in the trip table. */
export function DiscountEditor({ name, ...p }: { name: string; bookingId: string; own: DiscountValue; family?: DiscountFamily }) {
  const pop = usePopover(null);
  const [isOpen, setIsOpen] = useState(false); // the form exists only while open: a trip page has one per pilgrim
  const has = p.own.amount > 0 || (p.family?.amount ?? 0) > 0;
  return (
    <details ref={pop} className="relative mt-1" onToggle={(e) => setIsOpen((e.currentTarget as HTMLDetailsElement).open)}>
      <summary className="btn-ghost btn-sm inline-flex cursor-pointer list-none" aria-label={`${has ? "تعديل" : "إضافة"} خصم ${name}`}>{has ? "✎ تعديل" : "＋ خصم"}</summary>
      {isOpen && <div className="absolute end-0 z-30 mt-1 w-64 max-w-[85vw] rounded-xl border border-line bg-white p-3 text-start shadow-xl"><DiscountFields {...p} /></div>}
    </details>
  );
}
