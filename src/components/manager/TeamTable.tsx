import type { ReactNode } from 'react';
import { KamutControl } from '@/components/manager/KamutControl';
import { NoGuaranteeToggle } from '@/components/manager/NoGuaranteeToggle';
import { Badge, Button } from '@/components/ui';
import type { GuardRow } from '@/hooks/useManager';
import type { DateKey } from '@/lib/dates';

const STATE_BADGE = {
  filled: { tone: 'green' as const, label: 'הגיש' },
  empty: { tone: 'amber' as const, label: 'הגיש ריק' },
  none: { tone: 'rose' as const, label: 'טרם הגיש' },
};

/** The one-line summary shown above the TeamTable (its call site owns the
 *  header; this stays the single source of truth for the two numbers in it). */
export function summarizeTeam(rows: GuardRow[]): string {
  const submitted = rows.filter((r) => r.state !== 'none').length;
  // Only what the scheduler will actually try to fill.
  const totalKamut = rows.reduce((sum, r) => sum + (r.noGuarantee ? 0 : r.effectiveKamut), 0);
  return `${submitted} מתוך ${rows.length} הגישו · סך היעדים ${totalKamut}`;
}

export function TeamTable({
  rows,
  weekStart,
  openGuardId,
  onToggle,
  renderDetail,
}: {
  rows: GuardRow[];
  weekStart: DateKey;
  openGuardId: string | null;
  onToggle: (guardId: string) => void;
  /** What opens under a guard's row -- their preferences. */
  renderDetail: (row: GuardRow) => ReactNode;
}) {
  return (
    <div className="divide-y divide-slate-100 dark:divide-slate-800">
      {rows.map((row) => {
        const badge = STATE_BADGE[row.state];
        return (
          <div key={row.guard.id} className="px-4 py-3">
            <div className="flex items-center gap-3">
              <div className="min-w-0 flex-1">
                <div className="flex items-center gap-2">
                  <span className="truncate font-bold text-slate-900 dark:text-slate-100">
                    {row.guard.display_name}
                  </span>
                  <Badge tone={badge.tone}>{badge.label}</Badge>
                </div>
                <p className="mt-0.5 text-xs text-slate-500 dark:text-slate-400">
                  <span className="num">{row.guard.employee_code}</span>
                  {row.state !== 'none' && (
                    <>
                      {' · '}
                      {row.availableDays} ימים זמינים · {row.slotCount} משמרות
                    </>
                  )}
                </p>
                {/* Day counts, not a yes/no: the opt-in is per day now, and
                    "3 days" is the number that tells a manager how much
                    extended cover is actually available. */}
                {(row.twelveHourDayCount > 0 ||
                  row.twelveHourNightCount > 0 ||
                  row.preferredCount > 0 ||
                  row.requestedShifts != null) && (
                  <div className="mt-1.5 flex gap-1.5">
                    {row.twelveHourDayCount > 0 && (
                      <span
                        className="rounded px-1.5 py-0.5 text-[10px] font-bold text-white"
                        style={{ backgroundColor: 'var(--color-shift-day12)' }}
                      >
                        יום 12ש׳ · {row.twelveHourDayCount} ימים
                      </span>
                    )}
                    {row.twelveHourNightCount > 0 && (
                      <span
                        className="rounded px-1.5 py-0.5 text-[10px] font-bold text-white"
                        style={{ backgroundColor: 'var(--color-shift-night12)' }}
                      >
                        לילה 12ש׳ · {row.twelveHourNightCount} ימים
                      </span>
                    )}
                    {row.preferredCount > 0 && (
                      <span className="rounded bg-slate-700 px-1.5 py-0.5 text-[10px] font-bold text-white">
                        ★ עדיפות · {row.preferredCount}
                      </span>
                    )}
                    {row.requestedShifts != null && (
                      <span className="rounded bg-slate-700 px-1.5 py-0.5 text-[10px] font-bold text-white">
                        מבוקש · {row.requestedShifts}
                      </span>
                    )}
                  </div>
                )}
                {row.notes && (
                  <p className="mt-1.5 rounded-lg bg-brand-50 px-2.5 py-1.5 text-xs text-brand-900 dark:bg-brand-950/50 dark:text-brand-300">
                    <span className="font-bold">הערה: </span>
                    {row.notes}
                  </p>
                )}
                <NoGuaranteeToggle guardId={row.guard.id} value={row.noGuarantee} />
              </div>

              <KamutControl weekStart={weekStart} guard={row.guard} value={row.configuredKamut} />
            </div>

            {/* The override is shown BEFORE generation, not discovered after.
                A manager who sets 4 for someone who marked 2 days should find
                out here, while they can still phone them. */}
            {row.lowered && row.state !== 'none' && (
              <p className="mt-2 rounded-lg bg-amber-50 px-2.5 py-1.5 text-xs text-amber-800 dark:bg-amber-950/50 dark:text-amber-400">
                {/* Name the real reason: their own request, or too few days. */}
                {row.requestedShifts === row.effectiveKamut
                  ? `ביקש ${row.requestedShifts} משמרות`
                  : `סימן ${row.availableDays} ימים בלבד`}{' '}
                - היעד בפועל יהיה <strong>{row.effectiveKamut}</strong> במקום {row.configuredKamut}
              </p>
            )}
            {row.state === 'none' && row.configuredKamut > 0 && (
              <p className="mt-2 rounded-lg bg-rose-50 px-2.5 py-1.5 text-xs text-rose-800 dark:bg-rose-950/50 dark:text-rose-400">
                טרם הגיש - היעד יירד ל-0 אם לא יגיש עד מועד הסגירה
              </p>
            )}

            <Button
              size="sm"
              variant="ghost"
              className="mt-1"
              aria-expanded={openGuardId === row.guard.id}
              onClick={() => onToggle(row.guard.id)}
            >
              העדפות {openGuardId === row.guard.id ? '▴' : '▾'}
            </Button>
            {openGuardId === row.guard.id && renderDetail(row)}
          </div>
        );
      })}
    </div>
  );
}
