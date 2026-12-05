import { useEffect, useState } from "react";
import { del, get, set } from "idb-keyval";
import { supabase } from "@/integrations/supabase/client";
import type { MaterialSupplyPrice } from "@/lib/material-prices";

type PriceState = { owner: string; rows: MaterialSupplyPrice[]; status: "ready" | "loading" | "error" };

/** Separate per-user price cache; never fall back to cache after an access denial. */
export function useMaterialPrices(userId: string | undefined, allowed: boolean, refreshKey: unknown) {
  const [state, setState] = useState<PriceState | null>(null);
  useEffect(() => {
    let active = true;
    if (!userId) return;
    const key = `material-supply-prices:${userId}`;
    if (!allowed) {
      setState(null);
      void del(key).catch(() => {});
      return;
    }
    const load = async () => {
      setState({ owner: userId, rows: [], status: "loading" });
      try {
        let rows: MaterialSupplyPrice[] = [];
        if (!navigator.onLine) {
          const cached = await get<MaterialSupplyPrice[]>(key);
          if (!cached) throw new Error("No offline price snapshot");
          rows = cached;
        } else {
          for (let offset = 0; ; offset += 1000) {
            const { data, error } = await supabase.rpc("latest_material_supply_prices").range(offset, offset + 999);
            if (error) {
              await del(key).catch(() => {});
              throw error;
            }
            rows.push(...(data ?? []));
            if ((data?.length ?? 0) < 1000) break;
          }
          if (active) await set(key, rows).catch(() => {});
        }
        if (active) setState({ owner: userId, rows, status: "ready" });
      } catch {
        if (active) setState({ owner: userId, rows: [], status: "error" });
      }
    };
    void load();
    window.addEventListener("online", load);
    window.addEventListener("focus", load);
    return () => {
      active = false;
      window.removeEventListener("online", load);
      window.removeEventListener("focus", load);
    };
  }, [userId, allowed, refreshKey]);
  return allowed && state?.owner === userId ? state : null;
}