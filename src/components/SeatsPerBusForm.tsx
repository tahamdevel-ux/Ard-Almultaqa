"use client";
import { useActionState } from "react";
import { saveSeatsPerBus, type TripActionState } from "@/app/(app)/trips/actions";

/** Seats of each bus of this trip. */
export function SeatsPerBusForm({ tripId, value }: { tripId: string; value: number | null }) {
  const [st, action, pending] = useActionState(saveSeatsPerBus.bind(null, tripId), {} as TripActionState);
  return (
    <form action={action} className="flex flex-wrap items-end gap-3 rounded-lg border border-line bg-canvas p-3">
      <div><label className="label" htmlFor="seatsPerBus">عدد المقاعد لكل باص في هذه الرحلة</label>
        <input key={value ?? ""} id="seatsPerBus" name="seatsPerBus" type="number" min={1} max={100} step={1} className="input w-40" dir="ltr" defaultValue={value ?? ""} placeholder="48" /></div>
      <label className="flex items-center gap-2 pb-2 text-sm"><input type="checkbox" name="applyExisting" value="1" defaultChecked className="h-4 w-4" />تطبيق على الباصات الحالية (الباص المسمّى يبقى على عدده)</label>
      <button className="btn" disabled={pending}>{pending ? "جارٍ الحفظ…" : "حفظ عدد المقاعد"}</button>
      {st.error && <span role="alert" className="text-sm font-bold text-red-700">{st.error}</span>}
      {st.ok && <span role="status" className="text-sm font-bold text-emerald-800">{st.warning}</span>}
    </form>
  );
}
