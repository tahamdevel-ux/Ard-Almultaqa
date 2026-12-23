"use server";
import { revalidatePath } from "next/cache";
import { AuthError, requirePermission } from "@/server/auth";
import { setFamilyDiscount, setPilgrimDiscount } from "@/server/discounts";
import type { FormState } from "./[id]/actions";

/** Saves a discount: target = "PILGRIM" (id = booking) or "FAMILY" (id = family group). An empty amount removes it. */
export async function saveDiscount(_p: FormState, f: FormData): Promise<FormState> {
  const s = (k: string) => String(f.get(k) ?? "").trim();
  try {
    const u = await requirePermission("prices.write");
    const family = s("target") === "FAMILY";
    const amount = Number(s("amount").replace(/,/g, "") || 0), reason = s("reason").slice(0, 200) || null;
    const r = family ? await setFamilyDiscount(u, s("groupId"), amount, reason) : await setPilgrimDiscount(u, s("bookingId"), amount, reason);
    if (!r.ok) return { error: r.error };
    revalidatePath("/", "layout");
    return { ok: true };
  } catch (e) {
    if (e instanceof AuthError) return { error: e.message };
    throw e;
  }
}
