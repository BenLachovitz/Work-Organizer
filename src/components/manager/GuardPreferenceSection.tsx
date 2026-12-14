import { useState } from 'react';
import { GuardPreferenceDetail } from '@/components/manager/GuardPreferenceDetail';
import { GuardPreferenceEditor } from '@/components/manager/GuardPreferenceEditor';
import { Alert, Button } from '@/components/ui';
import { useManagerDeleteSubmission, useManagerSavePreferences } from '@/hooks/useManager';
import type { DateKey } from '@/lib/dates';
import type { WeeklySubmission, WishPreference } from '@/types/database';

/**
 * One guard's submitted preferences, opened from their row on the team tab:
 * read-only by default, with edit and cancel-submission actions. Saves and
 * deletes go through the manager-keyed RPCs (migration 32), not the
 * guard-keyed ones the guard's own /preferences page uses.
 */
export function GuardPreferenceSection({
  weekStart,
  guardId,
  preferences,
  submission,
  configuredKamut,
}: {
  weekStart: DateKey;
  guardId: string;
  preferences: WishPreference[];
  submission: WeeklySubmission | undefined;
  configuredKamut: number;
}) {
  const save = useManagerSavePreferences();
  const del = useManagerDeleteSubmission();
  const [editing, setEditing] = useState(false);
  const [confirmingDelete, setConfirmingDelete] = useState(false);
  const error = save.error ?? del.error;

  return (
    <div className="mt-3 space-y-3 rounded-xl bg-slate-50 p-3 dark:bg-slate-800/50">
      <div className="flex justify-end gap-1.5">
        {submission && !editing && (
          <Button
            size="sm"
            variant={confirmingDelete ? 'danger' : 'ghost'}
            loading={del.isPending}
            onClick={() =>
              confirmingDelete
                ? del.mutate(
                    { weekStart, guardId },
                    { onSuccess: () => setConfirmingDelete(false) },
                  )
                : setConfirmingDelete(true)
            }
          >
            {confirmingDelete ? 'לחץ שוב לביטול' : 'ביטול הגשה'}
          </Button>
        )}
        <Button
          size="sm"
          variant={editing ? 'secondary' : 'ghost'}
          onClick={() => {
            setEditing((v) => !v);
            setConfirmingDelete(false);
          }}
        >
          {editing ? 'סגירה' : 'עריכה'}
        </Button>
      </div>

      {error && (
        <Alert tone="error" title="הפעולה נכשלה">
          {error instanceof Error ? error.message : 'נסה שוב.'}
        </Alert>
      )}

      {editing ? (
        <GuardPreferenceEditor
          key={`${guardId}:${weekStart}:${submission?.updated_at ?? 'new'}`}
          weekStart={weekStart}
          initialPreferences={preferences}
          configuredKamut={configuredKamut}
          initialRequestedShifts={submission?.requested_shifts ?? null}
          saving={save.isPending}
          onSave={(slots, requestedShifts) =>
            save.mutate(
              // Notes aren't editable from this quick editor -- pass the
              // guard's existing note through unchanged, since the save RPC
              // always overwrites the column.
              {
                weekStart,
                guardId,
                slots,
                notes: submission?.notes ?? '',
                requestedShifts,
              },
              { onSuccess: () => setEditing(false) },
            )
          }
          onCancel={() => setEditing(false)}
        />
      ) : (
        <GuardPreferenceDetail
          weekStart={weekStart}
          preferences={preferences}
          // The note and requested count are already on the guard's row above.
          notes={null}
          requestedShifts={null}
        />
      )}
    </div>
  );
}
