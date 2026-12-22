"use client";
import { useEffect, useRef, useState } from "react";
import { usePathname, useSearchParams } from "next/navigation";

const GIVE_UP_MS = 15_000; // a navigation that never arrives must not leave the bar up or its link blocked

/**
 * A thin bar at the top from the moment a link (or a `data-href` row) is clicked until the new page is shown, so staff see that the click was
 * taken. A second click on the same target while it is loading is swallowed: each repeat would make the server build the same page again.
 */
export function NavProgress() {
  const pathname = usePathname(), search = useSearchParams();
  const [on, setOn] = useState(false);
  const pending = useRef<string | null>(null);
  useEffect(() => { pending.current = null; setOn(false); }, [pathname, search]);
  useEffect(() => {
    let timer: ReturnType<typeof setTimeout> | undefined;
    const onClick = (e: MouseEvent) => {
      if (e.button !== 0 || e.metaKey || e.ctrlKey || e.shiftKey || e.altKey) return;
      const t = e.target as HTMLElement | null;
      const row = t?.closest<HTMLElement>("[data-href]"), a = t?.closest<HTMLAnchorElement>("a[href]");
      let href: string | undefined;
      if (a) { if ((a.target && a.target !== "_self") || a.hasAttribute("download")) return; href = a.href; }
      else if (row) {
        const hit = t!.closest("button,input,select,textarea,label,summary,form,[role=button],[contenteditable]");
        if ((hit && hit !== row && row.contains(hit)) || window.getSelection()?.toString()) return; // same rule as RowLinks
        href = row.dataset.href;
      }
      if (!href) return;
      const u = new URL(href, location.href);
      if (u.origin !== location.origin || u.pathname.startsWith("/api/")) return; // downloads and prints never change the page
      if (u.pathname + u.search === location.pathname + location.search) return;
      const key = u.pathname + u.search;
      if (pending.current === key) { e.preventDefault(); e.stopPropagation(); return; }
      pending.current = key; setOn(true);
      clearTimeout(timer);
      timer = setTimeout(() => { pending.current = null; setOn(false); }, GIVE_UP_MS);
    };
    document.addEventListener("click", onClick, true);
    return () => { document.removeEventListener("click", onClick, true); clearTimeout(timer); };
  }, []);
  if (!on) return null;
  return <div role="progressbar" aria-label="جارٍ فتح الصفحة" className="fixed inset-x-0 top-0 z-50 h-1 overflow-hidden bg-gold/30"><div className="nav-progress h-full w-1/3 bg-gold-bright" /></div>;
}
