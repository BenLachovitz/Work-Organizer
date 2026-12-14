import { useState } from 'react';
import { useIsFetching, useIsMutating } from '@tanstack/react-query';
import { RosterGrid } from '@/components/RosterGrid';
import { CoverageReportPanel } from '@/components/manager/CoverageReportPanel';
import { KamutPanel } from '@/components/manager/KamutPanel';
import { RosterEditor } from '@/components/manager/RosterEditor';
import { RosterExport } from '@/components/manager/RosterExport';
import { RosterPublishNotify } from '@/components/manager/RosterPublishNotify';
import { RunVersions } from '@/components/manager/RunVersions';
import { Alert, Button, Card } from '@/components/ui';
import {
  buildSolverInput,
  useCarryIn,
  useDeleteRun,
  useGenerateSchedule,
  usePublishRun,
  useSaveRunAssignments,
  useScheduleRuns,
  useUnpublishRun,
} from '@/hooks/useGenerateSchedule';
import {
  KAMUT_MUTATION_KEY,
  managerKeys,
  type GuardRow,
  type ManagerWeekData,
} from '@/hooks/useManager';
import type { DateKey } from '@/lib/dates';
import type {
  DoubleShiftHours,
  MorningTarget,
  MorningTargetOverrides,
  SecondaryTargetOverrides,
} from '@/lib/shifts';

/**
 * The generate -> review -> publish workflow. Keyed by week in ManagerWeek, so
 * a week switch resets the selected version and any edit in progress.
 */
export function WeekRosterTab({
  weekStart,
  data,
  rows,
  morningTarget,
  morningTargetOverrides,
  segmentTargetOverrides,
  doubleShiftHours,
}: {
  weekStart: DateKey;
  data: ManagerWeekData;
  rows: GuardRow[];
  morningTarget: MorningTarget;
  morningTargetOverrides: MorningTargetOverrides;
  segmentTargetOverrides: SecondaryTargetOverrides;
  doubleShiftHours: DoubleShiftHours;
}) {
  const generate = useGenerateSchedule();
  const publish = usePublishRun();
  const saveEdits = useSaveRunAssignments();
  const unpublish = useUnpublishRun();
  const deleteRun = useDeleteRun();
  const [editing, setEditing] = useState(false);
  const [panelOpen, setPanelOpen] = useState(false);
  const [selectedRunId, setSelectedRunId] = useState<string | null>(null);
  const { data: runsRaw } = useScheduleRuns(weekStart);
  const { data: carryIn } = useCarryIn(weekStart);

  const savingKamut = useIsMutating({ mutationKey: KAMUT_MUTATION_KEY }) > 0;
  const refetching = useIsFetching({ queryKey: managerKeys.week(weekStart) }) > 0;
  const busy = savingKamut || refetching;

  const runsData = runsRaw ?? { runs: [], assignments: [] };
  const defaultRun = runsData.runs.find((r) => r.is_published) ?? runsData.runs[0] ?? null;
  const latestRun = runsData.runs.find((r) => r.id === selectedRunId) ?? defaultRun;
  const assignments = latestRun
    ? runsData.assignments.filter((a) => a.run_id === latestRun.id)
    : [];

  const runGenerate = () =>
    generate.mutate(
      {
        weekStart,
        morningTarget,
        data,
        morningTargetOverrides,
        secondaryTargetOverrides: segmentTargetOverrides,
      },
      {
        // Show what was just made -- otherwise a published or previously
        // picked version stays on screen.
        onSuccess: (result) => {
          setSelectedRunId(result.runId);
          setPanelOpen(false);
        },
      },
    );

  const generateError = generate.isError
    ? generate.error instanceof Error
      ? generate.error.message
      : 'נסה שוב.'
    : null;

  return (
    <div className="space-y-4">
      {!editing && (
        <Card className="space-y-3">
          <div className="flex gap-2">
            <Button
              fullWidth
              loading={generate.isPending}
              disabled={busy || data.guards.length === 0}
              onClick={runGenerate}
            >
              {generate.isPending ? 'מחשב סידור…' : 'צור סידור'}
            </Button>
            <Button variant="secondary" className="shrink-0" onClick={() => setPanelOpen(true)}>
              כמות משמרות
            </Button>
          </div>
          <p className="text-xs text-slate-500 dark:text-slate-400">
            כל הרצה נשמרת כגרסה חדשה - אפשר לשנות כמות, לייצר שוב ולהשוות.
          </p>

          {generateError && (
            <Alert tone="error" title="היצירה נכשלה">
              <span className="whitespace-pre-line">{generateError}</span>
            </Alert>
          )}
          {generate.isSuccess && generate.data && (
            <Alert tone="success" title={`נוצרה גרסה ${generate.data.version}`}>
              {generate.data.engine === 'cp-sat'
                ? `מנוע CP-SAT · ${generate.data.status}`
                : 'מנוע מקומי (mock)'}{' '}
              · ניקוד {generate.data.objective}
            </Alert>
          )}
        </Card>
      )}

      {panelOpen && (
        <KamutPanel
          weekStart={weekStart}
          rows={rows}
          onClose={() => setPanelOpen(false)}
          onGenerate={runGenerate}
          generating={generate.isPending}
          busy={busy}
          error={generateError}
        />
      )}

      {latestRun && (
        <>
          <CoverageReportPanel report={latestRun.coverage_report} guards={data.guards} />

          {editing ? (
            <RosterEditor
              weekStart={weekStart}
              morningTarget={morningTarget}
              morningTargetOverrides={morningTargetOverrides}
              segmentTargetOverrides={segmentTargetOverrides}
              doubleShiftHours={doubleShiftHours}
              assignments={assignments}
              guards={data.guards}
              // The referee must judge an edit against exactly what the solver
              // saw -- including last Saturday's shifts, or a manual Sunday
              // assignment could create a clopen across the week boundary
              // that nothing would catch.
              solverInput={buildSolverInput(
                weekStart,
                morningTarget,
                data,
                carryIn ?? {},
                morningTargetOverrides,
                segmentTargetOverrides,
              )}
              saving={saveEdits.isPending}
              onCancel={() => setEditing(false)}
              onSave={(draft) =>
                saveEdits.mutate(
                  {
                    runId: latestRun.id,
                    weekStart,
                    assignments: draft.map((d) => ({
                      date: d.date,
                      shift: d.shift,
                      guard_id: d.guard_id,
                      note_before: d.noteBefore,
                      note_after: d.noteAfter,
                      occupies_slot: d.occupiesSlot,
                    })),
                  },
                  { onSuccess: () => setEditing(false) },
                )
              }
            />
          ) : (
            <RosterGrid
              weekStart={weekStart}
              morningTarget={morningTarget}
              morningTargetOverrides={morningTargetOverrides}
              segmentTargetOverrides={segmentTargetOverrides}
              doubleShiftHours={doubleShiftHours}
              assignments={assignments}
              guards={data.guards}
            />
          )}

          {(publish.isError || saveEdits.isError || deleteRun.isError || unpublish.isError) && (
            <Alert tone="error" title="הפעולה נכשלה">
              {[publish.error, saveEdits.error, deleteRun.error, unpublish.error]
                .filter((e): e is Error => e instanceof Error)
                .map((e) => e.message)
                .join(' · ') || 'נסה שוב.'}
            </Alert>
          )}

          <RunVersions
            runs={runsData.runs}
            selectedId={latestRun.id}
            onSelect={(id) => {
              setSelectedRunId(id);
              setEditing(false);
            }}
            onPublish={(id) => publish.mutate({ runId: id, weekStart })}
            onUnpublish={(id) => unpublish.mutate({ runId: id, weekStart })}
            onEdit={(id) => {
              setSelectedRunId(id);
              setEditing(true);
            }}
            onDelete={(id) =>
              deleteRun.mutate(
                { runId: id, weekStart },
                // The deleted run may have been the one on screen; clearing
                // the selection lets it fall back to whatever remains.
                { onSuccess: () => setSelectedRunId(null) },
              )
            }
            busy={publish.isPending || unpublish.isPending || deleteRun.isPending}
            disabled={editing}
          />

          {/* Available for any selected version, draft or published -- only
              gated on not-mid-edit, since the grid it mirrors is itself
              mid-edit and would be stale to export. */}
          {!editing && (
            <RosterExport
              weekStart={weekStart}
              morningTarget={morningTarget}
              morningTargetOverrides={morningTargetOverrides}
              segmentTargetOverrides={segmentTargetOverrides}
              doubleShiftHours={doubleShiftHours}
              assignments={assignments}
              guards={data.guards}
            />
          )}

          {/* Announcing a draft makes no sense, and mid-edit the "published"
              roster on screen may not match what is actually live. */}
          {latestRun.is_published && !editing && <RosterPublishNotify weekStart={weekStart} />}
        </>
      )}
    </div>
  );
}
