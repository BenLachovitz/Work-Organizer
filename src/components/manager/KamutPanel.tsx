import { KamutControl } from '@/components/manager/KamutControl';
import { NoGuaranteeToggle } from '@/components/manager/NoGuaranteeToggle';
import { Alert, Button, Modal } from '@/components/ui';
import type { GuardRow } from '@/hooks/useManager';
import type { DateKey } from '@/lib/dates';

/**
 * Quick כמות changes without leaving the roster: adjust, generate again,
 * compare.
 */
export function KamutPanel({
  weekStart,
  rows,
  onClose,
  onGenerate,
  generating,
  busy,
  error,
}: {
  weekStart: DateKey;
  rows: GuardRow[];
  onClose: () => void;
  onGenerate: () => void;
  generating: boolean;
  /** A כמות change is still being saved or re-read -- generating now would use
   *  (and write back) the old number. */
  busy: boolean;
  error: string | null;
}) {
  return (
    <Modal
      title="כמות משמרות לשבוע"
      onClose={onClose}
      footer={
        <div className="space-y-2">
          {error && (
            <Alert tone="error" title="היצירה נכשלה">
              <span className="whitespace-pre-line">{error}</span>
            </Alert>
          )}
          <Button fullWidth loading={generating} disabled={busy} onClick={onGenerate}>
            {generating ? 'מחשב סידור…' : 'צור סידור מחדש'}
          </Button>
        </div>
      }
    >
      <div className="divide-y divide-slate-100 dark:divide-slate-800">
        {rows.map((row) => (
          <div key={row.guard.id} className="flex items-center gap-3 py-2.5">
            <div className="min-w-0 flex-1">
              <p className="truncate font-bold text-slate-900 dark:text-slate-100">
                {row.guard.display_name}
              </p>
              <p className="mt-0.5 text-xs text-slate-500 dark:text-slate-400">
                {row.state === 'none'
                  ? 'טרם הגיש'
                  : `${row.availableDays} ימים זמינים${
                      row.requestedShifts != null ? ` · ביקש ${row.requestedShifts}` : ''
                    }`}
              </p>
              {row.effectiveKamut !== row.configuredKamut && (
                <p className="mt-0.5 text-xs font-bold text-amber-700 dark:text-amber-400">
                  בפועל: {row.effectiveKamut}
                </p>
              )}
              <NoGuaranteeToggle guardId={row.guard.id} value={row.noGuarantee} />
            </div>
            <KamutControl weekStart={weekStart} guard={row.guard} value={row.configuredKamut} />
          </div>
        ))}
      </div>
    </Modal>
  );
}
