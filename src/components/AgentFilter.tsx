"use client";
import { usePathname, useRouter, useSearchParams } from "next/navigation";

export type AgentFilterOption = { value: string; label: string; count: number };

/** «الوكيل»: filters a trip's pilgrims by agent; every option shows how many pilgrims of the trip it has. Keeps the other filters of the address. */
export function AgentFilter({ options, total }: { options: AgentFilterOption[]; total: number }) {
  const router = useRouter();
  const path = usePathname();
  const sp = useSearchParams();
  const current = sp.get("agent") ?? "";
  const change = (v: string) => {
    const next = new URLSearchParams(sp.toString());
    if (v) next.set("agent", v); else next.delete("agent");
    router.replace(`${path}${next.toString() ? `?${next}` : ""}`, { scroll: false });
  };
  return (
    <div>
      <label className="sr-only" htmlFor="trip-agent-filter">الوكيل</label>
      <select id="trip-agent-filter" className="input w-auto min-w-[12rem]" value={options.some((o) => o.value === current) ? current : ""} onChange={(e) => change(e.target.value)}>
        <option value="">الوكيل: الكل ({total})</option>
        {options.map((o) => <option key={o.value} value={o.value}>{o.label} ({o.count})</option>)}
      </select>
    </div>
  );
}
