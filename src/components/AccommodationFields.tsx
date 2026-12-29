"use client";
import { useActionState, useState, createContext, useContext } from "react";
import { usePopover } from "@/components/usePopover";
import { agePriceOf, computePrice, sarfLabel, tripFor } from "@/domain/pricing";
import type { TripActionState } from "@/app/(app)/trips/actions";

export type HotelOpt = { id: string; name: string; city: "MAKKAH" | "MADINAH" };
export type AccValues = { makkahHotelId: string; madinahHotelId: string; roomType: string; makkahRoomNo: string; madinahRoomNo: string; officeRoom?: string; tripRole?: string; housing?: string; food?: string; sarf?: string; installments?: string; installmentMonths?: string; ageGroup?: string; headOf?: string; minor?: boolean; familyHeadName?: string; discount?: number };
export type PricedHotel = { id: string; name: string };
/** Price table of one priced hotel (USD), for the live price line. */
export type PriceTables = Record<string, { prices: Record<string, number>; noHousing: number | null; noFoodExempt?: boolean; foodPrice?: number | null }>;
const TYPES = [["", "—"], ["SINGLE", "سنكل"], ["DOUBLE", "ثنائية"], ["TRIPLE", "ثلاثية"], ["QUAD", "رباعية"], ["QUINT", "خماسية"], ["SEXT", "سداسية"], ["SEPT", "سباعية"]];

/** Hotel per city, room type and room numbers for one pilgrim. Names match accommodationFromForm(). */
export function AccommodationFields({ manualHotel, hotels, values, onChange, idPrefix = "acc", nameSuffix = "", priced, air, tables, sarfAmount, noSarfAmount, noFoodDiscount, childPrice, infantPrice, heads }: { manualHotel?: boolean; heads?: { bookingId: string; name: string }[]; hotels: HotelOpt[]; priced?: PricedHotel[]; air?: boolean; tables?: PriceTables; sarfAmount?: number | null; noSarfAmount?: number | null; noFoodDiscount?: number | null; childPrice?: number | null; infantPrice?: number | null; values: AccValues; onChange?: (v: AccValues) => void; idPrefix?: string; nameSuffix?: string }) {
  const set = (k: keyof AccValues) => (e: React.ChangeEvent<HTMLSelectElement | HTMLInputElement>) => onChange?.({ ...values, [k]: e.target.value });
  const preview = (() => {
    if (!tables || !Object.keys(tables).length) return null;
    const tb = tables[values.makkahHotelId] ?? (!manualHotel && priced && priced.length === 1 ? tables[priced[0].id] : undefined);
    if (!tb) return { text: "اختر فندق مكة لعرض السعر", ok: false };
    const r = computePrice({ table: { prices: tb.prices, noHousingPrice: tb.noHousing }, roomType: (values.roomType || null) as never, noHousing: values.housing === "NO", sarfByPilgrim: !!air && values.sarf === "PILGRIM", sarfAmount: sarfAmount ?? null, sarfNotEntitled: !!air && values.sarf === "NONE", noSarfAmount: noSarfAmount ?? null, withFood: values.food !== "0", ...tripFor({ noFoodDiscount: noFoodDiscount ?? null }, tb), ageGroup: (values.ageGroup as never) || "ADULT", childPrice: childPrice ?? null, infantPrice: infantPrice ?? null, installments: values.installments === "1", customDiscount: values.discount ?? 0 });
    if (!r.ok) return { text: r.error, ok: false };
    if (values.installments === "1") return { text: "أقساط: حسابه صفر (لا يُطلب منه مبلغ)", ok: true };
    const agePrice = agePriceOf((values.ageGroup as never) || "ADULT", { childPrice, infantPrice });
    const base = Math.round((r.amount - r.sarf - r.food + r.foodDiscount + (values.discount ?? 0)) * 100) / 100;
    const what = agePrice != null ? `${values.ageGroup === "INFANT" ? "سعر الرضيع" : "سعر الطفل"}` : values.housing === "NO" ? "بدون سكن" : TYPES.find(([k]) => k === values.roomType)?.[1];
    return { text: `السعر حسب الجدول: ${what} $${base}${r.sarf ? ` + ${sarfLabel(values.sarf === "NONE")} $${r.sarf}` : ""}${r.food ? ` + الطعام $${r.food}` : ""}${r.foodDiscount ? ` − خصم بدون طعام $${r.foodDiscount}` : ""}${values.discount ? ` − خصم $${values.discount}` : ""} = $${r.amount}`, ok: true };
  })();
  const mk = priced && priced.length ? priced : hotels.filter((h) => h.city === "MAKKAH");
  const pick = (k: keyof AccValues, def: string) => (onChange ? { value: (values[k] as string | undefined) ?? def, onChange: set(k) } : { defaultValue: (values[k] as string | undefined) ?? def });
  return (
    <div className="grid gap-2 sm:grid-cols-2">
      <div><label className="label" htmlFor={`${idPrefix}-makkahHotelId`}>فندق مكة (يحدد السعر)</label>
        <select id={`${idPrefix}-makkahHotelId`} name={"makkahHotelId" + nameSuffix} className="input" {...pick("makkahHotelId", "")}>
          <option value="">— اختر —</option>{mk.map((h) => <option key={h.id} value={h.id}>{h.name}</option>)}
        </select>
        {priced && priced.length > 0 && <p className="mt-1 text-xs text-brand-mid">تظهر هنا فنادق هذه الرحلة المسعّرة فقط. لفندق آخر: إعدادات الرحلة ← فنادق مكة والأسعار ← «+ إضافة فندق مكة».</p>}</div>
      <div><label className="label" htmlFor={`${idPrefix}-housing`}>السكن</label>
        <select id={`${idPrefix}-housing`} name={"housing" + nameSuffix} className="input" {...pick("housing", "")}>
          <option value="">مع سكن (حسب نوع الغرفة)</option><option value="NO">بدون سكن</option>
        </select></div>
      <div><label className="label" htmlFor={`${idPrefix}-food`}>الطعام</label>
        <select id={`${idPrefix}-food`} name={"food" + nameSuffix} className="input" {...pick("food", "1")}>
          <option value="1">مع طعام</option><option value="0">بدون طعام</option>
        </select></div>
      <div><label className="label" htmlFor={`${idPrefix}-ageGroup`}>الفئة</label>
        <select id={`${idPrefix}-ageGroup`} name={"ageGroup" + nameSuffix} className="input" {...pick("ageGroup", "ADULT")}>
          <option value="ADULT">بالغ</option><option value="CHILD">طفل</option><option value="INFANT">رضيع</option>
        </select></div>
      <div className="flex items-end pb-2">
        {/* a hidden «0» first, so an unticked box still says «not by installments» (the check box adds «1») */}
        <input type="hidden" name={"installments" + nameSuffix} value="0" />
        <label className="flex cursor-pointer items-center gap-2 text-sm font-bold" htmlFor={`${idPrefix}-installments`}>
          <input id={`${idPrefix}-installments`} type="checkbox" name={"installments" + nameSuffix} value="1" className="h-4 w-4"
            {...(onChange ? { checked: values.installments === "1", onChange: (e: React.ChangeEvent<HTMLInputElement>) => onChange({ ...values, installments: e.target.checked ? "1" : "0" }) } : { defaultChecked: values.installments === "1" })} />
          أقساط
        </label>
        {(onChange ? values.installments === "1" : true) && (
          <select aria-label="مدة الأقساط" name={"installmentMonths" + nameSuffix} className="input ms-2 w-28 py-1 text-sm" {...(onChange ? { value: values.installmentMonths || "11", onChange: (e: React.ChangeEvent<HTMLSelectElement>) => onChange({ ...values, installmentMonths: e.target.value }) } : { defaultValue: values.installmentMonths || "11" })}>
            <option value="11">11 شهر</option><option value="15">15 شهر</option>
          </select>
        )}
      </div>
      {air && <div><label className="label" htmlFor={`${idPrefix}-sarf`}>التصريف</label>
        <select id={`${idPrefix}-sarf`} name={"sarf" + nameSuffix} className="input" {...pick("sarf", "COMPANY")}>
          <option value="COMPANY">تصريف الشركة</option><option value="PILGRIM">تصريف المعتمر (يُضاف إلى السعر)</option>
          {(values.minor || values.sarf === "NONE") && <option value="NONE">لا يستحق التصريف (أقل من 18 سنة){noSarfAmount ? ` — يُضاف $${noSarfAmount}` : ""}</option>}
        </select></div>}
      {heads && <div><label className="label" htmlFor={`${idPrefix}-headOf`}>الأسرة (نقل من أسرة إلى أخرى)</label>
        <select id={`${idPrefix}-headOf`} name={"headOf" + nameSuffix} className="input" {...(onChange ? { value: values.headOf ?? "", onChange: set("headOf") } : { defaultValue: values.headOf ?? "" })}>
          <option value="">{values.familyHeadName ? `— بلا تغيير (تابع لـ ${values.familyHeadName}) —` : "— بلا تغيير —"}</option>
          {heads.map((h) => <option key={h.bookingId} value={h.bookingId}>انقله إلى أسرة {h.name}</option>)}
          <option value="NONE">إخراجه من أسرته</option>
        </select></div>}
      <div><label className="label" htmlFor={`${idPrefix}-tripRole`}>الدور في الباص (لكل باص واحد فقط)</label>
        <select id={`${idPrefix}-tripRole`} name={"tripRole" + nameSuffix} className="input" {...(onChange ? { value: values.tripRole ?? "", onChange: set("tripRole") } : { defaultValue: values.tripRole ?? "" })}>
          <option value="">— لا شيء —</option><option value="CONTRACTOR">متعهد</option><option value="DRIVER">سايق</option><option value="ASSISTANT">مساعد سايق</option><option value="CHILD">طفل</option>
        </select></div>

      <div><label className="label" htmlFor={`${idPrefix}-roomType`}>نوع الغرفة</label>
        <select id={`${idPrefix}-roomType`} name={"roomType" + nameSuffix} className="input" {...(onChange ? { value: values.roomType, onChange: set("roomType") } : { defaultValue: values.roomType })}>
          {TYPES.map(([v, l]) => <option key={v} value={v}>{l}</option>)}
        </select></div>
      {preview && <p role="status" className={"sm:col-span-2 rounded-lg border px-3 py-2 text-sm font-bold " + (preview.ok ? "border-emerald-200 bg-emerald-50 text-emerald-900" : "border-amber-200 bg-amber-50 text-amber-900")}>{preview.text}</p>}
    </div>
  );
}

/** What every accommodation editor of a trip shares. Sent to the browser ONCE per page: as props of each row it made the page grow with pilgrims × families. */
type AccShared = { manualHotel?: boolean; heads?: { bookingId: string; name: string }[]; priced?: PricedHotel[]; air?: boolean; tables?: PriceTables; sarfAmount?: number | null; noSarfAmount?: number | null; noFoodDiscount?: number | null; childPrice?: number | null; infantPrice?: number | null; hotels: HotelOpt[] };
const AccSharedContext = createContext<AccShared>({ hotels: [] });
export function AccommodationShared({ shared, children }: { shared: AccShared; children: React.ReactNode }) {
  return <AccSharedContext.Provider value={shared}>{children}</AccSharedContext.Provider>;
}

/** Inline editor for an existing booking (trip page row). Must be inside <AccommodationShared>. */
export function AccommodationEditor({ bookingId, action, values, summary }: { bookingId: string; action: (p: TripActionState, f: FormData) => Promise<TripActionState>; values: AccValues; summary: React.ReactNode }) {
  const { heads, ...shared } = useContext(AccSharedContext);
  const [st, fa, pending] = useActionState(action, {} as TripActionState);
  const pop = usePopover(st.ok ? st : null);
  const [vals, setVals] = useState<AccValues>(values); // controlled: the price line follows what is chosen
  const [isOpen, setIsOpen] = useState(false); // the form is built only while the popover is open: a trip page has one per pilgrim
  return (
    <div className="text-sm">
      <div>{summary || <span className="text-brand-mid">غير مسكّن</span>}</div>
      <details ref={pop} className="relative mt-1" onToggle={(e) => setIsOpen((e.currentTarget as HTMLDetailsElement).open)}>
        <summary className="btn-ghost btn-sm inline-flex cursor-pointer list-none">تعديل التسكين</summary>
        {isOpen && <form action={fa} className="absolute end-0 z-30 mt-1 w-80 max-w-[85vw] space-y-3 rounded-xl border border-line bg-white p-3 shadow-xl">
          <AccommodationFields {...shared} heads={heads?.filter((h) => h.bookingId !== bookingId)} values={vals} onChange={setVals} idPrefix={"e" + values.roomType + values.makkahRoomNo + values.madinahRoomNo} />
          <div className="flex items-center gap-2">
            <button className="btn btn-sm" disabled={pending}>حفظ التسكين</button>
            {st.error && <p role="alert" className="text-xs font-bold text-red-700">{st.error}</p>}
            {st.ok && <p role="status" className="text-xs font-bold text-emerald-800">تم الحفظ</p>}
          </div>
        </form>}
      </details>
    </div>
  );
}
