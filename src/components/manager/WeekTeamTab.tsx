import { useMemo, useState } from 'react';
import { CoverageMatrix } from '@/components/manager/CoverageMatrix';
import { GuardPreferenceSection } from '@/components/manager/GuardPreferenceSection';
import { TeamTable, summarizeTeam } from '@/components/manager/TeamTable';
import { Card, Collapsible } from '@/components/ui';
import { buildCoverage, type GuardRow, type ManagerWeekData } from '@/hooks/useManager';
import { weekDates, type DateKey } from '@/lib/dates';
import type {
  MorningTarget,
  MorningTargetOverrides,
  SecondaryTargetOverrides,
} from '@/lib/shifts';

/**
 * "Who can work this week": the availability matrix, then one row per guard
 * with their status, כמות and (on demand) their preferences.
 */
export function WeekTeamTab({
  weekStart,
  data,
  rows,
  morningTarget,
  morningTargetOverrides,
  segmentTargetOverrides,
}: {
  weekStart: DateKey;
  data: ManagerWeekData;
  rows: GuardRow[];
  morningTarget: MorningTarget;
  morningTargetOverrides: MorningTargetOverrides;
  segmentTargetOverrides: SecondaryTargetOverrides;
}) {
  const [openGuardId, setOpenGuardId] = useState<string | null>(null);
  const dates = useMemo(() => weekDates(weekStart), [weekStart]);
  const coverage = useMemo(() => buildCoverage(data, dates), [data, dates]);

  return (
    <div className="space-y-4">
      <Collapsible
        variant="card"
        title="זמינות הצוות"
        summary="כמה מאבטחים סימנו שהם יכולים לעבוד בכל משמרת"
        bodyClassName=""
      >
        <CoverageMatrix
          cells={coverage}
          dates={dates}
          morningTarget={morningTarget}
          morningTargetOverrides={morningTargetOverrides}
          segmentTargetOverrides={segmentTargetOverrides}
        />
      </Collapsible>

      <Card className="p-0">
        <div className="border-b border-slate-200 px-4 py-3 dark:border-slate-800">
          <p className="font-bold text-slate-900 dark:text-slate-100">הצוות והכמות</p>
          <p className="mt-0.5 text-sm text-slate-500 dark:text-slate-400">
            {summarizeTeam(rows)}
          </p>
        </div>
        <TeamTable
          rows={rows}
          weekStart={weekStart}
          openGuardId={openGuardId}
          onToggle={(id) => setOpenGuardId((open) => (open === id ? null : id))}
          renderDetail={(row) => (
            <GuardPreferenceSection
              key={`${row.guard.id}:${weekStart}`}
              weekStart={weekStart}
              guardId={row.guard.id}
              preferences={data.preferences.filter((p) => p.guard_id === row.guard.id)}
              submission={data.submissions.find((s) => s.guard_id === row.guard.id)}
              configuredKamut={row.configuredKamut}
            />
          )}
        />
      </Card>
    </div>
  );
}
