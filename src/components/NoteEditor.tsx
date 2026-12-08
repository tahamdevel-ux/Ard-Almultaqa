"use client";
import { useActionState, useState } from "react";
import { usePopover } from "@/components/usePopover";
import type { TripActionState } from "@/app/(app)/trips/actions";

/** The pilgrim's note (ملاحظات) in the trip table: shown as text, with a small edit button that opens a box to add or change it without leaving the trip page. */
export function NoteEditor({ action, note, canEdit, name }: { action: (p: TripActionState, f: FormData) => Promise<TripActionState>; note: string; canEdit: boolean; name: string }) {
  const [st, fa, pending] = useActionState(action, {} as TripActionState);
  const pop = usePopover(st.ok ? st : null);
  const [isOpen, setIsOpen] = useState(false); // the form exists only while open: a trip page has one per pilgrim
  return (
    <div className="text-sm">
      <div className="whitespace-pre-line">{note || <span className="text-brand-mid">—</span>}</div>
      {canEdit && (
        <details ref={pop} className="relative mt-1" onToggle={(e) => setIsOpen((e.currentTarget as HTMLDetailsElement).open)}>
          <summary className="btn-ghost btn-sm inline-flex cursor-pointer list-none" aria-label={`${note ? "تعديل" : "إضافة"} ملاحظة ${name}`}>{note ? "✎ تعديل" : "＋ ملاحظة"}</summary>
          {isOpen && (
            <form action={fa} className="absolute end-0 z-30 mt-1 w-72 max-w-[85vw] space-y-2 rounded-xl border border-line bg-white p-3 shadow-xl">
              <label className="label" htmlFor={"note-" + name}>ملاحظة عن {name}</label>
              <textarea id={"note-" + name} name="note" defaultValue={note} rows={4} maxLength={1000} className="input w-full" autoFocus />
              <div className="flex items-center gap-2">
                <button className="btn btn-sm" disabled={pending}>حفظ</button>
                {st.error && <p role="alert" className="text-xs font-bold text-red-700">{st.error}</p>}
              </div>
            </form>
          )}
        </details>
      )}
    </div>
  );
}
