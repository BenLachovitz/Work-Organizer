import { cn } from '@/components/ui';
import { useSetNoGuarantee } from '@/hooks/useManager';

/**
 * "ללא התחייבות לכמות": the scheduler does not penalise this guard for getting
 * fewer than their number, so the others are taken care of first. Permanent
 * until switched off, and shown to managers only.
 */
export function NoGuaranteeToggle({ guardId, value }: { guardId: string; value: boolean }) {
  const setFlag = useSetNoGuarantee();

  return (
    <div className="mt-1.5">
      <button
        type="button"
        aria-pressed={value}
        disabled={setFlag.isPending}
        onClick={() => setFlag.mutate({ guardId, value: !value })}
        className={cn(
          'rounded-lg border px-2.5 py-1 text-xs font-bold transition-colors disabled:opacity-50',
          value
            ? 'border-amber-500 bg-amber-100 text-amber-900 dark:bg-amber-950/60 dark:text-amber-300'
            : 'border-slate-300 text-slate-500 dark:border-slate-700 dark:text-slate-400',
        )}
      >
        {value ? '✓ ' : ''}ללא התחייבות לכמות
      </button>
      {setFlag.isError && (
        <p className="mt-1 text-[11px] font-semibold text-rose-600">
          {setFlag.error instanceof Error ? setFlag.error.message : 'השמירה נכשלה.'}
        </p>
      )}
    </div>
  );
}
