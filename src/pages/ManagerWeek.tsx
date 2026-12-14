import { useMemo } from 'react';
import { useSearchParams } from 'react-router-dom';
import { AppShell } from '@/components/layout/AppShell';
import { WeekRosterTab } from '@/components/manager/WeekRosterTab';
import { WeekSelectCard } from '@/components/manager/WeekSelectCard';
import { WeekTeamTab } from '@/components/manager/WeekTeamTab';
import { Alert, ButtonLink, Card, Spinner, cn } from '@/components/ui';
import { useViewMode } from '@/contexts/ViewModeContext';
import {
  buildGuardRows,
  useManagerWeek,
  useMorningTargetOverrides,
  useSegmentTargetOverrides,
} from '@/hooks/useManager';
import { useManagerSubmissionsRealtime, useRosterRealtime } from '@/hooks/useRosterRealtime';
import { useManagerWeekSelection } from '@/hooks/useWeeks';
import { formatWeekRange } from '@/lib/dates';
import type { DoubleShiftHours, MorningTarget } from '@/lib/shifts';
import { visibleToViewMode } from '@/lib/viewMode';

const TABS = [
  { id: 'roster', label: 'סידור' },
  { id: 'team', label: 'צוות' },
] as const;
type Tab = (typeof TABS)[number]['id'];

/**
 * One week's work on one page: the roster (generate, edit, publish) -- the tab
 * that opens by default -- and the team (availability, כמות, preferences). The week and tab live in
 * the query string (?week=&tab=) so a reload or a notification lands there.
 */
export function ManagerWeek() {
  const { weeks, selected, setSelected, nextStart, isLoading: weeksLoading } =
    useManagerWeekSelection();
  const [params, setParams] = useSearchParams();
  const tab: Tab = params.get('tab') === 'team' ? 'team' : 'roster';
  const setParam = (name: string, value: string) =>
    setParams(
      (prev) => {
        const next = new URLSearchParams(prev);
        next.set(name, value);
        return next;
      },
      { replace: true },
    );

  const { data, isLoading, error } = useManagerWeek(selected);
  const { data: morningTargetOverridesRaw } = useMorningTargetOverrides(selected);
  const morningTargetOverrides = morningTargetOverridesRaw ?? {};
  const { data: segmentTargetOverridesRaw } = useSegmentTargetOverrides(selected);
  const segmentTargetOverrides = segmentTargetOverridesRaw ?? {};
  // A guard's submission, or a second device's roster change, shows up without
  // a reload.
  useManagerSubmissionsRealtime(selected || null);
  useRosterRealtime(selected ? [selected] : []);

  const { viewMode } = useViewMode();
  // Filtered for DISPLAY only -- the view-mode toggle never changes who gets
  // scheduled. Silenced guards are out of the weekly cycle altogether.
  const rows = useMemo(
    () =>
      data
        ? buildGuardRows(data).filter(
            (r) => visibleToViewMode(r.guard, viewMode) && !r.guard.is_silenced,
          )
        : [],
    [data, viewMode],
  );

  const week = weeks.find((w) => w.week_start === selected) ?? null;
  const morningTarget = (week?.morning_target_slots ?? 2) as MorningTarget;
  const doubleShiftHours = (week?.double_shift_display_hours ?? 12) as DoubleShiftHours;

  if (weeksLoading) {
    return (
      <AppShell title="צוות וסידור">
        <div className="grid place-items-center py-20">
          <Spinner className="size-7 text-brand-600" />
        </div>
      </AppShell>
    );
  }

  if (!weeks.length) {
    return (
      <AppShell title="צוות וסידור">
        <Card>
          <p className="font-bold text-slate-900 dark:text-slate-100">אין שבועות מוגדרים</p>
        </Card>
      </AppShell>
    );
  }

  return (
    <AppShell title="צוות וסידור" subtitle={selected ? formatWeekRange(selected) : undefined}>
      <div className="space-y-4">
        <ButtonLink to="/manage" variant="ghost" size="sm">
          → חזרה לניהול
        </ButtonLink>

        <WeekSelectCard
          id="week-select"
          weeks={weeks}
          selected={selected}
          nextStart={nextStart}
          onSelect={(weekStart) => {
            setSelected(weekStart);
            setParam('week', weekStart);
          }}
        />

        <div role="tablist" className="flex gap-1 rounded-xl bg-slate-200 p-1 dark:bg-slate-800">
          {TABS.map((t) => (
            <button
              key={t.id}
              type="button"
              role="tab"
              aria-selected={tab === t.id}
              onClick={() => setParam('tab', t.id)}
              className={cn(
                'flex-1 rounded-lg py-2 text-sm font-bold transition-colors',
                tab === t.id
                  ? 'bg-white text-brand-700 shadow-sm dark:bg-slate-950 dark:text-brand-300'
                  : 'text-slate-500 dark:text-slate-400',
              )}
            >
              {t.label}
            </button>
          ))}
        </div>

        {isLoading || !selected ? (
          <div className="grid place-items-center py-16">
            <Spinner className="size-7 text-brand-600" />
          </div>
        ) : error || !data ? (
          <Alert tone="error" title="שגיאה בטעינת הנתונים">
            {error instanceof Error ? error.message : 'נסה לרענן את הדף.'}
          </Alert>
        ) : (
          // Both stay mounted, so an unsaved roster edit or an open guard
          // survives switching tabs.
          <>
            <div hidden={tab !== 'team'}>
              <WeekTeamTab
                key={selected}
                weekStart={selected}
                data={data}
                rows={rows}
                morningTarget={morningTarget}
                morningTargetOverrides={morningTargetOverrides}
                segmentTargetOverrides={segmentTargetOverrides}
              />
            </div>
            <div hidden={tab !== 'roster'}>
              <WeekRosterTab
                key={selected}
                weekStart={selected}
                data={data}
                rows={rows}
                morningTarget={morningTarget}
                morningTargetOverrides={morningTargetOverrides}
                segmentTargetOverrides={segmentTargetOverrides}
                doubleShiftHours={doubleShiftHours}
              />
            </div>
          </>
        )}
      </div>
    </AppShell>
  );
}
