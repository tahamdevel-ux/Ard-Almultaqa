"use client";
import { startTransition, useActionState, useState } from "react";
import { DateInput } from "@/components/DateInput";
import { updateTrip, type TripActionState } from "@/app/(app)/trips/actions";

type Init = { transportType: "LAND" | "AIR"; tripNo: string; name: string; departDate: string; returnDate: string; capacity: string; supervisorId: string; status: string; nightsMakkah: string; nightsMadinah: string };

export function TripEditForm({ tripId, initial, supervisors, statuses }: { tripId: string; initial: Init; supervisors: { id: string; name: string }[]; statuses: { value: string; label: string }[] }) {
  const [state, action, pending] = useActionState(updateTrip.bind(null, tripId), {} as TripActionState);
  const [type, setType] = useState(initial.transportType);
  const changed = type !== initial.transportType;
  // sent by hand: React empties a form back to its first values after an action, so the type would show (and next time save) the old one
  const submit = (e: React.FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    if (changed && !window.confirm(`تحويل الرحلة من ${type === "AIR" ? "بر إلى جو" : "جو إلى بر"}؟`)) return;
    const data = new FormData(e.currentTarget);
    startTransition(() => action(data));
  };
  return (
    <form onSubmit={submit} className="card grid gap-3 sm:grid-cols-3">
      <div><label className="label" htmlFor="e-tripNo">رقم الرحلة</label><input id="e-tripNo" name="tripNo" defaultValue={initial.tripNo} className="input" dir="ltr" /></div>
      <div><label className="label" htmlFor="e-name">اسم البرنامج *</label><input id="e-name" name="name" defaultValue={initial.name} className="input" required /></div>
      <div><label className="label" htmlFor="e-status">الحالة</label><select id="e-status" name="status" defaultValue={initial.status} className="input">{statuses.map((s) => <option key={s.value} value={s.value}>{s.label}</option>)}</select></div>
      <div><label className="label" htmlFor="e-type">نوع الرحلة</label><select id="e-type" name="transportType" value={type} onChange={(e) => setType(e.target.value as Init["transportType"])} className="input"><option value="LAND">بري</option><option value="AIR">جوي</option></select></div>
      {changed && (
        <ul className="alert-warn list-disc space-y-1 ps-8 text-sm sm:col-span-3">
          {type === "AIR" ? <><li>تُفرغ مقاعد الباصات، إلا من اخترت له الباص بنفسك أو كان في سيارة. الباصات نفسها تبقى.</li><li>يظهر خيار «التصريف» ومبالغه في إعدادات الرحلة. أضف الرحلة الجوية من «وسائل النقل».</li></>
            : <><li>يأخذ كل معتمر مقعداً في الباص تلقائياً والعوائل متجاورة، إلا من كان في سيارة.</li><li>يُحذف مبلغ التصريف من الأسعار (اختيار كل معتمر محفوظ ويرجع إذا أرجعت الرحلة جوية).</li></>}
          <li>أسعار الفنادق والغرف والدفعات لا تتغير — عدّل أسعار الفنادق من إعدادات الرحلة إذا اختلفت.</li>
        </ul>
      )}
      <div><label className="label" htmlFor="e-depart">تاريخ الذهاب</label><DateInput id="e-depart" name="departDate" defaultValue={initial.departDate} className="input" /></div>
      <div><label className="label" htmlFor="e-return">تاريخ العودة</label><DateInput id="e-return" name="returnDate" defaultValue={initial.returnDate} className="input" /></div>
      <div><label className="label" htmlFor="e-cap">السعة القصوى</label><input id="e-cap" name="capacity" type="number" min={0} defaultValue={initial.capacity} className="input" dir="ltr" /></div>
      <div><label className="label" htmlFor="e-nm">ليالي مكة</label><input id="e-nm" name="nightsMakkah" type="number" min={0} defaultValue={initial.nightsMakkah} className="input" dir="ltr" /></div>
      <div><label className="label" htmlFor="e-nd">ليالي المدينة</label><input id="e-nd" name="nightsMadinah" type="number" min={0} defaultValue={initial.nightsMadinah} className="input" dir="ltr" /></div>
      <div><label className="label" htmlFor="e-sup">المشرف</label><select id="e-sup" name="supervisorId" defaultValue={initial.supervisorId} className="input"><option value="">—</option>{supervisors.map((s) => <option key={s.id} value={s.id}>{s.name}</option>)}</select></div>
      <div className="sm:col-span-3 flex items-center gap-3">
        <button className="btn" disabled={pending}>{pending ? "جارٍ الحفظ…" : "حفظ التعديلات"}</button>
        {state.error && <span role="alert" className="text-sm font-bold text-red-700">{state.error}</span>}
        {state.ok && <span role="status" className="text-sm font-bold text-emerald-800">تم الحفظ{state.warning ? ` — ${state.warning}` : ""}</span>}
      </div>
    </form>
  );
}
