"use client";

import { useCallback, useState } from "react";
import { ApiError, exportAllLeadsCsv, getDashboardStats } from "@/lib/api";
import { trackEvent } from "@/lib/analytics";
import { bigNumber, monthLine, monthTiles } from "@/lib/dashboard-home";
import { BlockError, BlockShell } from "./BlockShell";
import { useLoader } from "./useLoader";
import { Button } from "@/components/ui/Button";

/** The grid every card sits in: as many 220px-or-wider columns as fit, so four across on a desktop and one on a phone. */
const GRID = "grid grid-cols-[repeat(auto-fit,minmax(220px,1fr))] gap-3";
const CARD = "rounded-card border border-[var(--color-brand-border)] bg-[var(--color-brand-surface-raised)] p-4 sm:p-5";

/**
 * Your numbers: four studio-wide counts, each the all time total with this
 * month so far underneath. There is no comparison with last month: a month
 * that has only just begun always looks like a drop.
 */
export function ThisMonth() {
  const load = useCallback(() => getDashboardStats(), []);
  const { state, reload } = useLoader(load);

  const [exporting, setExporting] = useState(false);
  const [exportError, setExportError] = useState<string | null>(null);
  async function exportLeads() {
    if (exporting) return;
    setExporting(true);
    setExportError(null);
    try {
      await exportAllLeadsCsv();
      trackEvent("leads_exported", { scope: "all" });
    } catch (e) {
      setExportError(e instanceof ApiError || e instanceof Error ? e.message : "The export did not work. Please try again.");
    } finally {
      setExporting(false);
    }
  }

  return (
    <BlockShell
      title="Your numbers"
      action={
        // Only when the response carries all time totals: before the backend update the big number is the month's.
        state.status === "ok" && monthTiles(state.data).every((t) => t.total !== null) ? (
          <p className="type-meta sm:text-right">Big number: all time. Line below: this month so far, resets on the 1st.</p>
        ) : undefined
      }
    >
      {state.status === "loading" ? (
        <div className={GRID} aria-busy="true">
          {[0, 1, 2, 3].map((i) => (
            <div key={i} className={`${CARD} space-y-3`}>
              <div className="skeleton h-4 w-28 rounded" />
              <div className="skeleton h-9 w-20 rounded" />
              <div className="skeleton h-3.5 w-24 rounded" />
            </div>
          ))}
        </div>
      ) : state.status === "error" ? (
        <BlockError message="Could not load your numbers." onRetry={reload} />
      ) : (
        <div className={GRID}>
          {monthTiles(state.data).map((t) => {
            const line = monthLine(t);
            return (
              <div key={t.key} className={CARD}>
                <div className="flex min-h-8 items-start justify-between gap-2">
                  <p className="type-stat-label">{t.label}</p>
                  {t.key === "leads" && (
                    <Button variant="secondary" size="xs" onClick={() => void exportLeads()} disabled={exporting} className="-mt-1.5 shrink-0">
                      {exporting ? "Preparing…" : "Export"}
                    </Button>
                  )}
                </div>
                <p className="type-stat mt-1">{(bigNumber(t) ?? 0).toLocaleString("en-IN")}</p>
                <p className="type-meta mt-1.5">
                  {line.count !== null && <span className="font-bold text-[var(--color-brand-ink)]">{line.count}</span>}
                  {line.rest}
                </p>
                {t.key === "leads" && exportError && (
                  <p role="alert" className="mt-1.5 text-[13px] text-[var(--color-brand-danger)]">
                    {exportError}
                  </p>
                )}
              </div>
            );
          })}
        </div>
      )}
    </BlockShell>
  );
}
