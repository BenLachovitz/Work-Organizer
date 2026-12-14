import { Button, Stepper } from '@/components/ui';
import { useMakeKamutPermanent, useSetGuardTarget } from '@/hooks/useManager';
import type { DateKey } from '@/lib/dates';
import type { Profile } from '@/types/database';

/**
 * The one place a guard's כמות is changed: the stepper sets it for this week,
 * and when that differs from the guard's permanent value, a button saves it as
 * the value new weeks start with too.
 */
export function KamutControl({
  weekStart,
  guard,
  value,
}: {
  weekStart: DateKey;
  guard: Profile;
  value: number;
}) {
  const setTarget = useSetGuardTarget();
  const makePermanent = useMakeKamutPermanent();
  const error = setTarget.error ?? makePermanent.error;

  return (
    <div className="flex shrink-0 flex-col items-center gap-1">
      <p className="text-[10px] font-bold text-slate-400 dark:text-slate-500">
        כמות · קבוע {guard.default_kamut}
      </p>
      <Stepper
        value={value}
        disabled={setTarget.isPending || makePermanent.isPending}
        onChange={(kamut) => setTarget.mutate({ weekStart, guardId: guard.id, kamut })}
      />
      {value !== guard.default_kamut && (
        <Button
          size="sm"
          variant="ghost"
          loading={makePermanent.isPending}
          disabled={setTarget.isPending}
          onClick={() =>
            makePermanent.mutate({
              weekStart,
              guardId: guard.id,
              value,
              previous: guard.default_kamut,
            })
          }
        >
          קבע כקבוע
        </Button>
      )}
      {error && (
        <p className="max-w-32 text-center text-[11px] font-semibold text-rose-600">
          {error instanceof Error ? error.message : 'השמירה נכשלה.'}
        </p>
      )}
    </div>
  );
}
