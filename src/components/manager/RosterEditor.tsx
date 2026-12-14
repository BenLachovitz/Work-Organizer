import { useEffect, useMemo, useState } from 'react';
import { Alert, Badge, Button, Card, cn } from '@/components/ui';
import { widestRosterColumn } from '@/lib/measureColumns';
import {
  HEBREW_DAYS,
  HEBREW_DAYS_SHORT,
  dayIndexInWeek,
  formatDayMonth,
  weekDates,
  type DateKey,
} from '@/lib/dates';
import {
  PATROL_LABEL,
  SHIFTS,
  SHIFT_TYPES,
  classifyRest,
  doubleShiftSuffix,
  isWeekendDay,
  requiredBases,
  segmentFloors,
  segmentTargets,
  type DoubleShiftHours,
  type MorningTarget,
  type MorningTargetOverrides,
  type Segment,
  type SecondaryTargetOverrides,
  type ShiftType,
} from '@/lib/shifts';
import { verifySchedule, type Violation } from '@/lib/validate';
import type { SolverInput } from '@/lib/solverContract';
import type { Profile, ScheduleAssignment } from '@/types/database';

/**
 * Manual editing of a draft roster.
 *
 * The manager knows things the solver cannot -- who is covering for whom, who
 * asked in person. But a hand edit can break rules the DATABASE cannot catch:
 * the one_shift_per_guard_per_day index stops a double booking, and nothing
 * else stops a clopen, a sixth shift, or assigning somebody who never marked
 * that day. So every edit is re-judged by the same referee the solver answers
 * to, and the result is split in two:
 *
 *   BLOCKING  — physically unsafe. Rest below 8 hours (H5/H7) and two shifts in
 *               one day (H3). Save is refused.
 *   WARNING   — policy, which the manager may knowingly override. Not on the
 *               guard's submitted availability (H1), no 12h opt-in (H2), over
 *               the 5-shift ceiling (H4), above the target ceiling (H6).
 *
 * That split is deliberate: Ben's stated rule is "we can't have an unoccupied
 * shift", and in practice he phones someone who did not volunteer. The editor
 * has to permit that while still refusing to put anybody on a clopen.
 */

const BLOCKING_RULES: Violation['rule'][] = ['H3', 'H5', 'H7'];

/** Width of the block-label column; the day columns divide the rest. */
const LABEL_COLUMN = 64;

/**
 * A row can carry no real guard at all -- e.g. "Yam is alone until 10:45,
 * then Shely joins" is a fact about the morning segment, not a second real
 * shift for Shely (who may already have a genuine assignment elsewhere that
 * day; adding her again would be a real double-booking, and the referee is
 * right to refuse it). `guard_id: null` marks a PLACEHOLDER row: a cell
 * annotation with no person behind it, excluded from every hard-rule check
 * and from coverage counting (§12.9). `<select>` values are always strings,
 * so this sentinel is the UI-only stand-in for `null` at that boundary.
 */
const PLACEHOLDER_OPTION = '__placeholder__';

export interface DraftAssignment {
  key: string; // stable local id; assignments are rebuilt wholesale on save
  guard_id: string | null;
  shift: ShiftType;
  date: DateKey;
  /** Free text rendered before/after the guard's name on this cell (§2.2c) -- empty string, not undefined, so the SlotEditor's inputs stay controlled. */
  noteBefore: string;
  noteAfter: string;
  /** Placeholder-only (§12.9, migration 52): counts this guard-less row toward coverage like a real assignment. Always false when guard_id is set. */
  occupiesSlot: boolean;
}

let seq = 0;
const newKey = () => `n${seq++}`;

export function RosterEditor({
  weekStart,
  morningTarget,
  morningTargetOverrides,
  segmentTargetOverrides,
  doubleShiftHours = 12,
  assignments,
  guards,
  solverInput,
  saving,
  onCancel,
  onSave,
}: {
  weekStart: DateKey;
  morningTarget: MorningTarget;
  /** Per-day exceptions to morningTarget for this week (§1). */
  morningTargetOverrides?: MorningTargetOverrides;
  /** S2/S3/S4's own, independent per-day exceptions to their flat target of 2 (§1). */
  segmentTargetOverrides?: SecondaryTargetOverrides;
  /** Display-only 12h/11h handover-text setting for this week (§1). */
  doubleShiftHours?: DoubleShiftHours;
  assignments: ScheduleAssignment[];
  guards: Profile[];
  /** The same input the solver saw, so the referee judges identically. */
  solverInput: SolverInput;
  saving: boolean;
  onCancel: () => void;
  onSave: (draft: DraftAssignment[]) => void;
}) {
  const [draft, setDraft] = useState<DraftAssignment[]>(() =>
    assignments.map((a) => ({
      key: a.id,
      guard_id: a.guard_id,
      shift: a.shift,
      date: a.target_date,
      noteBefore: a.note_before ?? '',
      noteAfter: a.note_after ?? '',
      occupiesSlot: a.occupies_slot,
    })),
  );
  const [openCell, setOpenCell] = useState<{ date: DateKey; block: BlockKey } | null>(null);

  const dates = useMemo(() => weekDates(weekStart), [weekStart]);
  // A placeholder (id === null) has no name at all -- '' lets the note text
  // carry the whole chip, distinct from '—', which flags a real data problem
  // (an id that doesn't match any known guard).
  const nameOf = (id: string | null) => (id ? (guards.find((g) => g.id === id)?.display_name ?? '—') : '');

  // Measuring before the web font loads reads short, so re-measure once it is
  // ready -- otherwise the columns are sized for the fallback font's metrics.
  const [fontsReady, setFontsReady] = useState(false);
  useEffect(() => {
    let alive = true;
    void document.fonts?.ready.then(() => alive && setFontsReady(true));
    return () => {
      alive = false;
    };
  }, []);

  // Re-measures as the manager edits: swapping in a longer name widens every
  // column rather than clipping that one cell.
  const columnWidth = useMemo(
    () =>
      widestRosterColumn(
        dates,
        draft.map((d) => ({
          target_date: d.date,
          shift: d.shift,
          guard_id: d.guard_id,
          note_before: d.noteBefore,
          note_after: d.noteAfter,
        })),
        nameOf,
        { handover: false },
      ),
    [dates, draft, guards, fontsReady],
  );

  // --- referee -------------------------------------------------------------
  // A placeholder is not a real guard: it never marked availability, can't be
  // double-booked, and doesn't need rest -- so it's never taught to those
  // hard rules (validate.ts skips a null guard_id there entirely). But if the
  // manager has marked it as occupying a slot (§12.9, migration 52), it should
  // still count toward the referee's guard-agnostic coverage math (H6
  // ceiling, floor/target gaps) -- so it's included here, with guard_id left
  // null, rather than excluded outright.
  const countsTowardCoverage = (d: DraftAssignment) => d.guard_id !== null || d.occupiesSlot;
  const verdict = useMemo(
    () =>
      verifySchedule(solverInput, {
        status: 'EDITED',
        objective_value: 0,
        assignments: draft.filter(countsTowardCoverage).map((d) => ({
          day: dayIndexInWeek(weekStart, d.date),
          date: d.date,
          shift: d.shift,
          guard_id: d.guard_id,
        })),
        coverage_report: {
          floor_breaches: [],
          target_gaps: [],
          unmet_kamut: [],
          rest_violations: [],
        },
      }),
    [draft, solverInput, weekStart],
  );

  const blocking = verdict.violations.filter((v) => BLOCKING_RULES.includes(v.rule));
  const warnings = verdict.violations.filter((v) => !BLOCKING_RULES.includes(v.rule));
  const dirty =
    draft.length !== assignments.length ||
    draft.some((d, i) => {
      // Order alone is a change: the first morning line is the patrol guard.
      if (assignments[i]?.id !== d.key) return true;
      const orig = assignments.find((a) => a.id === d.key);
      return (
        !orig ||
        orig.guard_id !== d.guard_id ||
        orig.shift !== d.shift ||
        (orig.note_before ?? '') !== d.noteBefore ||
        (orig.note_after ?? '') !== d.noteAfter ||
        orig.occupies_slot !== d.occupiesSlot
      );
    });

  // --- edits ---------------------------------------------------------------
  const update = (key: string, patch: Partial<DraftAssignment>) =>
    setDraft((prev) => prev.map((d) => (d.key === key ? { ...d, ...patch } : d)));
  const remove = (key: string) => setDraft((prev) => prev.filter((d) => d.key !== key));
  // Trades two rows' places in the draft. Saving sends the draft in order and
  // the rows are rewritten in that order, which is all the display relies on.
  const swap = (keyA: string, keyB: string) =>
    setDraft((prev) => {
      const next = [...prev];
      const a = next.findIndex((d) => d.key === keyA);
      const b = next.findIndex((d) => d.key === keyB);
      if (a < 0 || b < 0) return prev;
      [next[a], next[b]] = [next[b]!, next[a]!];
      return next;
    });
  const add = (date: DateKey, shift: ShiftType, guard_id: string | null, occupiesSlot = false) =>
    setDraft((prev) => [
      ...prev,
      { key: newKey(), guard_id, shift, date, noteBefore: '', noteAfter: '', occupiesSlot },
    ]);

  const onDate = (date: DateKey) => draft.filter((d) => d.date === date);

  const cellTone = (date: DateKey, dayIndex: number, segs: Segment[]) => {
    const floors = segmentFloors(
      morningTarget,
      dayIndex,
      morningTargetOverrides,
      segmentTargetOverrides,
    );
    const targets = segmentTargets(
      morningTarget,
      dayIndex,
      morningTargetOverrides,
      segmentTargetOverrides,
    );
    // A placeholder chip is not a real body -- it must never count toward
    // coverage, or a cosmetic note could paint a genuinely short-staffed cell
    // green. Unless the manager explicitly marked it as occupying a slot
    // (§12.9, migration 52), in which case it should behave exactly like one.
    const cov = (s: Segment) =>
      onDate(date).filter((d) => (d.guard_id || d.occupiesSlot) && SHIFTS[d.shift].covers.includes(s))
        .length;
    if (segs.some((s) => cov(s) < floors[s]))
      return 'bg-rose-50 ring-rose-300 dark:bg-rose-950/40 dark:ring-rose-800';
    if (segs.some((s) => cov(s) < targets[s]))
      return 'bg-amber-50 ring-amber-200 dark:bg-amber-950/40 dark:ring-amber-800';
    return 'bg-emerald-50/60 ring-emerald-200 dark:bg-emerald-950/30 dark:ring-emerald-800';
  };

  return (
    <Card className="p-0">
      <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-200 px-4 py-3 dark:border-slate-800">
        <div>
          <p className="font-bold text-slate-900 dark:text-slate-100">עריכת הסידור</p>
          <p className="mt-0.5 text-sm text-slate-500 dark:text-slate-400">
            לחץ על תא כדי לשנות שיבוץ. השינויים נשמרים רק בלחיצה על ״שמור״.
          </p>
        </div>
        <Badge tone={dirty ? 'amber' : 'slate'}>{dirty ? 'יש שינויים' : 'ללא שינויים'}</Badge>
      </div>

      {/* ---------------- grid ---------------- */}
      <div className="overflow-x-auto">
        {/* Columns all one width, measured from the longest name actually in the
            table rather than guessed. Stacked layout here, so no handover pair
            to fit -- see widestRosterColumn. */}
        <table
          className="table-fixed border-separate border-spacing-1 p-3"
          style={{ minWidth: LABEL_COLUMN + columnWidth * 7 + 32 }}
        >
          <colgroup>
            <col style={{ width: LABEL_COLUMN }} />
            {dates.map((d) => (
              <col key={d} style={{ width: columnWidth }} />
            ))}
          </colgroup>
          <thead>
            <tr>
              <th />
              {dates.map((d, i) => (
                <th key={d} className="pb-1 text-center">
                  <div
                    className={cn(
                      'text-xs font-bold',
                      isWeekendDay(i)
                        ? 'text-amber-600 dark:text-amber-400'
                        : 'text-slate-700 dark:text-slate-300',
                    )}
                  >
                    {HEBREW_DAYS_SHORT[i]}
                  </div>
                  <div className="num text-[10px] font-normal text-slate-400 dark:text-slate-500">
                    {formatDayMonth(d).replace(/\sב.*/, '')}
                  </div>
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {BLOCKS.map((block) => (
              <tr key={block.key}>
                <td className="pe-2 align-top">
                  {/* Sits level with the first chip of every morning cell: same
                      top offset (mt-1.5 = the cell's padding) and same height. */}
                  {block.key === 'morning' && (
                    <div className="mt-1.5 mb-1 py-1 text-right text-xs font-extrabold text-brand-600 dark:text-brand-400">
                      {PATROL_LABEL}
                    </div>
                  )}
                  <div className="text-right text-xs font-bold text-slate-800 dark:text-slate-200">
                    {block.he}
                  </div>
                  {/* .num forces direction: ltr, which pushed the time to the
                      LEFT edge while the Hebrew label sat at the right. Pinning
                      it right lines the two up and reclaims the gap between. */}
                  <div className="num text-right text-[10px] text-slate-400 dark:text-slate-500">
                    {block.label}
                  </div>
                </td>
                {dates.map((date, dayIndex) => {
                  const rows = onDate(date).filter((d) => block.shifts.includes(d.shift));
                  return (
                    <td key={date} className="align-top">
                      <button
                        type="button"
                        onClick={() => setOpenCell({ date, block: block.key })}
                        className={cn(
                          // flex-col + justify-start: a <button> otherwise centres a lone
                          // chip vertically, knocking it out of line with the
                          // patrol heading.
                          'flex min-h-14 w-full flex-col justify-start space-y-1 rounded-lg p-1.5 text-start ring-1 transition-shadow',
                          'hover:ring-2 hover:ring-brand-400',
                          cellTone(date, dayIndex, block.segs),
                        )}
                      >
                        {rows.length === 0 && (
                          <span className="grid h-10 place-items-center text-[11px] font-bold text-rose-600 dark:text-rose-400">
                            ריק
                          </span>
                        )}
                        {rows.map((d) => (
                          <span
                            key={d.key}
                            className="flex items-center justify-center gap-1 rounded px-1.5 py-1 text-[11px] font-semibold text-white"
                            style={{ backgroundColor: SHIFTS[d.shift].colorVar }}
                          >
                            {d.noteBefore && (
                              <span className="shrink-0 text-[9px] font-normal opacity-90">
                                {d.noteBefore}
                              </span>
                            )}
                            {nameOf(d.guard_id) && (
                              <span className="truncate">{nameOf(d.guard_id)}</span>
                            )}
                            {d.noteAfter && (
                              <span className="shrink-0 text-[9px] font-normal opacity-90">
                                {d.noteAfter}
                              </span>
                            )}
                            {/* Only the morning and night blocks carry the 12h
                                annotation; in the afternoon the slash already
                                marks the 18:45 boundary. */}
                            {SHIFTS[d.shift].isExtended && d.shift !== 'afternoon' && (
                              <span className="num shrink-0 text-[9px] font-normal opacity-90">
                                {doubleShiftSuffix(
                                  d.shift as 'day12' | 'night12',
                                  d,
                                  onDate(date),
                                  doubleShiftHours,
                                )}
                              </span>
                            )}
                          </span>
                        ))}
                      </button>
                    </td>
                  );
                })}
              </tr>
            ))}
          </tbody>
        </table>
      </div>

      {/* ---------------- verdict ---------------- */}
      <div className="space-y-2 border-t border-slate-200 px-4 py-3 dark:border-slate-800">
        {blocking.length > 0 && (
          <Alert tone="error" title={`${blocking.length} בעיות בטיחות - לא ניתן לשמור`}>
            <ul className="space-y-0.5">
              {blocking.slice(0, 5).map((v, i) => (
                <li key={i}>{humanise(v, nameOf)}</li>
              ))}
            </ul>
          </Alert>
        )}
        {warnings.length > 0 && (
          <Alert tone="warn" title={`${warnings.length} חריגות ממדיניות - אפשר לשמור בכל זאת`}>
            <ul className="space-y-0.5">
              {warnings.slice(0, 6).map((v, i) => (
                <li key={i}>{humanise(v, nameOf)}</li>
              ))}
            </ul>
          </Alert>
        )}
        {blocking.length === 0 && warnings.length === 0 && (
          <Alert tone="success">הסידור עומד בכל הכללים.</Alert>
        )}

        <div className="flex gap-2">
          <Button
            fullWidth
            loading={saving}
            disabled={blocking.length > 0 || !dirty}
            onClick={() =>
              // A placeholder with no text left is just a blank row -- drop it
              // rather than send it and hit the DB's placeholder_needs_a_note
              // check. The manager almost certainly meant to remove it anyway.
              onSave(
                draft.filter((d) => d.guard_id || d.noteBefore.trim() || d.noteAfter.trim()),
              )
            }
          >
            שמור שינויים
          </Button>
          <Button variant="secondary" onClick={onCancel} disabled={saving}>
            ביטול
          </Button>
        </div>
      </div>

      {openCell && (
        <SlotEditor
          weekStart={weekStart}
          date={openCell.date}
          block={BLOCKS.find((b) => b.key === openCell.block)!}
          rows={onDate(openCell.date).filter((d) =>
            BLOCKS.find((b) => b.key === openCell.block)!.shifts.includes(d.shift),
          )}
          guards={guards}
          solverInput={solverInput}
          onClose={() => setOpenCell(null)}
          onUpdate={update}
          onRemove={remove}
          onSwap={swap}
          onAdd={add}
        />
      )}
    </Card>
  );
}

// ---------------------------------------------------------------------------

type BlockKey = 'morning' | 'afternoon' | 'night';

interface BlockDef {
  key: BlockKey;
  he: string;
  label: string;
  segs: Segment[];
  /** Shift types that appear in this block's row. */
  shifts: ShiftType[];
}

const BLOCKS: BlockDef[] = [
  {
    key: 'morning',
    he: 'בוקר',
    label: '06:45-14:45',
    segs: ['S1'],
    // kippur_day2 (migration 56) covers S1+S2+S3 -- placed here the same way
    // day12 (S1+S2) is, rather than in a fourth row of its own.
    shifts: ['morning', 'day12', 'kippur_day2'],
  },
  {
    key: 'afternoon',
    he: 'צהריים',
    label: '14:45-22:45',
    segs: ['S2', 'S3'],
    // afternoon_early/afternoon_late (migration 53) let a row occupy just S2
    // or just S3, instead of the whole block.
    shifts: ['afternoon', 'afternoon_early', 'afternoon_late'],
  },
  {
    key: 'night',
    he: 'לילה',
    label: '22:45-06:45',
    segs: ['S4'],
    // kippur_day1 (migration 56) covers S2+S3+S4 -- placed here the same way
    // night12 (S3+S4) is, rather than in a fourth row of its own.
    shifts: ['night', 'night12', 'kippur_day1'],
  },
];

/** Turns a referee violation into something a manager can act on. */
function humanise(v: Violation, nameOf: (id: string) => string): string {
  const who = v.guardId ? nameOf(v.guardId) : '';
  const day = v.day !== undefined ? `יום ${HEBREW_DAYS[v.day] ?? v.day}` : '';
  switch (v.rule) {
    case 'H1':
      return `${who} לא סימן זמינות ב${day}`;
    case 'H2':
      return `${who} לא אישר משמרת 12 שעות ב${day}`;
    case 'H3':
      return `${who} משובץ ליותר ממשמרת אחת ב${day}`;
    case 'H4':
      return `${who} חורג מ-5 משמרות בשבוע`;
    case 'H5':
      return `${who}: פחות מ-8 שעות מנוחה אחרי ${day}`;
    case 'H6':
      return `${day}: יותר מדי מאבטחים במשמרת`;
    case 'H7':
      return `${who}: מנוחה קצרה מדי מהשבוע הקודם`;
    default:
      return v.message;
  }
}

// ---------------------------------------------------------------------------

function SlotEditor({
  weekStart,
  date,
  block,
  rows,
  guards,
  solverInput,
  onClose,
  onUpdate,
  onRemove,
  onSwap,
  onAdd,
}: {
  weekStart: DateKey;
  date: DateKey;
  block: BlockDef;
  rows: DraftAssignment[];
  guards: Profile[];
  solverInput: SolverInput;
  onClose: () => void;
  onUpdate: (key: string, patch: Partial<DraftAssignment>) => void;
  onRemove: (key: string) => void;
  onSwap: (keyA: string, keyB: string) => void;
  onAdd: (date: DateKey, shift: ShiftType, guardId: string | null, occupiesSlot?: boolean) => void;
}) {
  const dayIdx = dayIndexInWeek(weekStart, date);
  const [addGuard, setAddGuard] = useState('');
  const [addShift, setAddShift] = useState<ShiftType>(block.shifts[0]!);
  const [addOccupiesSlot, setAddOccupiesSlot] = useState(false);

  /** Did this guard actually mark this shift? Shown, never enforced. Meaningless for a placeholder, so it's always "yes" -- there's no warning to show. */
  const marked = (guardId: string | null, shift: ShiftType) => {
    if (!guardId) return true;
    const g = solverInput.guards.find((x) => x.id === guardId);
    if (!g) return false;
    const dayAvailability = g.availability[String(dayIdx)] ?? [];
    if (!requiredBases(shift).every((b) => dayAvailability.includes(b))) return false;
    if (shift === 'day12') return g.twelve_hour_day.includes(dayIdx);
    if (shift === 'night12') return g.twelve_hour_night.includes(dayIdx);
    return true;
  };

  /**
   * What this guard worked last Saturday. Only Sunday can collide with it, so
   * the hint is shown there and nowhere else -- a night-ending shift makes
   * Sunday morning a 0-hour rest, which the referee blocks outright.
   */
  const carriedIn = (guardId: string | null): ShiftType | null =>
    guardId && dayIdx === 0 ? (solverInput.carry_in?.[guardId] ?? null) : null;

  const carryNote = (guardId: string | null) => {
    const prev = carriedIn(guardId);
    if (!prev) return '';
    return `  (שבת: ${SHIFTS[prev].he})`;
  };

  return (
    <div className="fixed inset-0 z-50 grid place-items-end bg-black/40 sm:place-items-center">
      <div className="max-h-[85vh] w-full max-w-md overflow-y-auto rounded-t-2xl bg-white p-4 shadow-xl sm:rounded-2xl dark:bg-slate-900">
        <div className="mb-3 flex items-baseline justify-between">
          <div>
            <p className="font-bold text-slate-900 dark:text-slate-100">
              {block.he} · יום {HEBREW_DAYS[dayIdx]}
            </p>
            <p className="num text-xs text-slate-500 dark:text-slate-400">
              {formatDayMonth(date)} · {block.label}
            </p>
          </div>
          <button
            onClick={onClose}
            className="rounded-lg px-2 py-1 text-slate-400 hover:bg-slate-100 dark:text-slate-500 dark:hover:bg-slate-800"
          >
            ✕
          </button>
        </div>

        {dayIdx === 0 && Object.keys(solverInput.carry_in ?? {}).length > 0 && (
          <p className="mb-2 rounded-lg bg-slate-100 px-3 py-2 text-xs text-slate-600 dark:bg-slate-800 dark:text-slate-300">
            יום ראשון: המנוחה נבדקת גם מול משמרות שבת של השבוע הקודם.
          </p>
        )}

        <div className="space-y-2">
          {rows.length === 0 && (
            <p className="rounded-lg bg-rose-50 px-3 py-2 text-sm text-rose-700 dark:bg-rose-950/50 dark:text-rose-400">
              אין אף אחד משובץ במשמרת הזו.
            </p>
          )}

          {rows.map((r, i) => (
            <div
              key={r.key}
              className="space-y-2 rounded-xl bg-slate-50 p-2.5 dark:bg-slate-800"
            >
              {/* Morning only: the first line is the patrol guard. */}
              {block.key === 'morning' && rows.length > 1 && (
                <div className="flex items-center gap-2">
                  <span className="flex-1 text-xs font-bold text-brand-600 dark:text-brand-400">
                    {i === 0 ? PATROL_LABEL : ''}
                  </span>
                  <button
                    type="button"
                    disabled={i === 0}
                    onClick={() => onSwap(r.key, rows[i - 1]!.key)}
                    className="rounded-lg bg-slate-200 px-2.5 py-1 text-xs text-slate-700 hover:bg-slate-300 disabled:opacity-30 dark:bg-slate-700 dark:text-slate-200 dark:hover:bg-slate-600"
                    title="הזז למעלה"
                    aria-label="הזז למעלה"
                  >
                    ▲
                  </button>
                  <button
                    type="button"
                    disabled={i === rows.length - 1}
                    onClick={() => onSwap(r.key, rows[i + 1]!.key)}
                    className="rounded-lg bg-slate-200 px-2.5 py-1 text-xs text-slate-700 hover:bg-slate-300 disabled:opacity-30 dark:bg-slate-700 dark:text-slate-200 dark:hover:bg-slate-600"
                    title="הזז למטה"
                    aria-label="הזז למטה"
                  >
                    ▼
                  </button>
                </div>
              )}
              <div className="flex gap-2">
                <select
                  value={r.guard_id ?? PLACEHOLDER_OPTION}
                  onChange={(e) => {
                    const guard_id = e.target.value === PLACEHOLDER_OPTION ? null : e.target.value;
                    // occupiesSlot only ever means something on a placeholder
                    // (the DB rejects it otherwise) -- force it off the moment
                    // a real guard is picked, so the draft never carries a
                    // combination the save would be refused for.
                    onUpdate(r.key, { guard_id, occupiesSlot: guard_id === null ? r.occupiesSlot : false });
                  }}
                  className="min-w-0 flex-1 rounded-lg border border-slate-300 bg-white px-2 py-1.5 text-sm dark:border-slate-600 dark:bg-slate-900 dark:text-slate-100"
                >
                  <option value={PLACEHOLDER_OPTION}>— ריק (הערה בלבד)</option>
                  {guards.map((g) => (
                    <option key={g.id} value={g.id}>
                      {g.display_name}
                      {marked(g.id, r.shift) ? '' : '  (לא סימן)'}
                      {carryNote(g.id)}
                    </option>
                  ))}
                </select>
                <select
                  value={r.shift}
                  onChange={(e) => onUpdate(r.key, { shift: e.target.value as ShiftType })}
                  className="rounded-lg border border-slate-300 bg-white px-2 py-1.5 text-sm dark:border-slate-600 dark:bg-slate-900 dark:text-slate-100"
                >
                  {SHIFT_TYPES.map((s) => (
                    <option key={s} value={s}>
                      {SHIFTS[s].he}
                    </option>
                  ))}
                </select>
                <button
                  onClick={() => onRemove(r.key)}
                  className="rounded-lg bg-rose-100 px-2.5 text-sm font-bold text-rose-700 hover:bg-rose-200 dark:bg-rose-950/50 dark:text-rose-400 dark:hover:bg-rose-900/60"
                  title="הסר"
                >
                  ✕
                </button>
              </div>
              {/* Free text next to the guard's name -- e.g. "she's actually
                  coming at 10:45 and working a 12h day" -- without reshaping
                  the assignment itself into a different shift type (§2.2c).
                  Purely cosmetic: never read by the referee or the solver. */}
              <div className="flex gap-2">
                <input
                  type="text"
                  value={r.noteBefore}
                  onChange={(e) => onUpdate(r.key, { noteBefore: e.target.value })}
                  maxLength={40}
                  placeholder="הערה לפני השם"
                  className="min-w-0 flex-1 rounded-lg border border-slate-300 bg-white px-2 py-1.5 text-xs dark:border-slate-600 dark:bg-slate-900 dark:text-slate-100"
                />
                <input
                  type="text"
                  value={r.noteAfter}
                  onChange={(e) => onUpdate(r.key, { noteAfter: e.target.value })}
                  maxLength={40}
                  placeholder="הערה אחרי השם"
                  className="min-w-0 flex-1 rounded-lg border border-slate-300 bg-white px-2 py-1.5 text-xs dark:border-slate-600 dark:bg-slate-900 dark:text-slate-100"
                />
              </div>
              {r.guard_id === null && (
                <label className="flex items-center gap-1.5 text-xs text-slate-600 dark:text-slate-400">
                  <input
                    type="checkbox"
                    checked={r.occupiesSlot}
                    onChange={(e) => onUpdate(r.key, { occupiesSlot: e.target.checked })}
                    className="rounded border-slate-300 dark:border-slate-600"
                  />
                  תופס משבצת בכיסוי (נספר ברצפה/יעד כאילו יש כאן מאבטח)
                </label>
              )}
              {!marked(r.guard_id, r.shift) && (
                <p className="text-xs text-amber-700 dark:text-amber-400">
                  ⚠ לא סומן על ידי המאבטח - שיבוץ ידני
                </p>
              )}
              {carriedIn(r.guard_id) && (
                <p className="text-xs text-slate-600 dark:text-slate-400">
                  עבד {SHIFTS[carriedIn(r.guard_id)!].he} בשבת שעברה
                  {classifyRest(carriedIn(r.guard_id)!, r.shift) === 'blocked' && (
                    <span className="font-bold text-rose-700 dark:text-rose-400">
                      {' '}
                      — מנוחה קצרה מדי, לא ניתן לשמור
                    </span>
                  )}
                </p>
              )}
            </div>
          ))}
        </div>

        {/* ---------------- add ---------------- */}
        <div className="mt-3 space-y-2 rounded-xl border border-dashed border-slate-300 p-2.5 dark:border-slate-600">
          <p className="text-xs font-bold text-slate-600 dark:text-slate-300">הוספת מאבטח</p>
          <div className="flex gap-2">
            <select
              value={addGuard}
              onChange={(e) => {
                setAddGuard(e.target.value);
                // Same rule as the per-row select: occupiesSlot only ever
                // applies to a placeholder.
                if (e.target.value !== PLACEHOLDER_OPTION) setAddOccupiesSlot(false);
              }}
              className="min-w-0 flex-1 rounded-lg border border-slate-300 bg-white px-2 py-1.5 text-sm dark:border-slate-600 dark:bg-slate-900 dark:text-slate-100"
            >
              <option value="">בחר מאבטח…</option>
              <option value={PLACEHOLDER_OPTION}>— ריק (הערה בלבד)</option>
              {guards.map((g) => (
                <option key={g.id} value={g.id}>
                  {g.display_name}
                  {marked(g.id, addShift) ? '' : '  (לא סימן)'}
                  {carryNote(g.id)}
                </option>
              ))}
            </select>
            <select
              value={addShift}
              onChange={(e) => setAddShift(e.target.value as ShiftType)}
              className="rounded-lg border border-slate-300 bg-white px-2 py-1.5 text-sm dark:border-slate-600 dark:bg-slate-900 dark:text-slate-100"
            >
              {block.shifts.map((s) => (
                <option key={s} value={s}>
                  {SHIFTS[s].he}
                </option>
              ))}
            </select>
            <Button
              size="sm"
              disabled={!addGuard}
              onClick={() => {
                onAdd(
                  date,
                  addShift,
                  addGuard === PLACEHOLDER_OPTION ? null : addGuard,
                  addGuard === PLACEHOLDER_OPTION ? addOccupiesSlot : false,
                );
                setAddGuard('');
                setAddOccupiesSlot(false);
              }}
            >
              הוסף
            </Button>
          </div>
          {addGuard === PLACEHOLDER_OPTION && (
            <label className="flex items-center gap-1.5 text-xs text-slate-600 dark:text-slate-400">
              <input
                type="checkbox"
                checked={addOccupiesSlot}
                onChange={(e) => setAddOccupiesSlot(e.target.checked)}
                className="rounded border-slate-300 dark:border-slate-600"
              />
              תופס משבצת בכיסוי (נספר ברצפה/יעד כאילו יש כאן מאבטח)
            </label>
          )}
          {block.key === 'afternoon' && (
            <p className="text-xs text-slate-500 dark:text-slate-400">
              משמרת 12 שעות מתווספת דרך הבוקר (עד 18:45) או דרך הלילה (מ-18:45). ״צהריים
              מוקדם/מאוחר״ מאייש רק את המחצית הרלוונטית, בלי לשבץ למשמרת 12 שעות.
            </p>
          )}
          <p className="text-xs text-slate-500 dark:text-slate-400">
            ״ריק״ מוסיף תא ללא מאבטח אמיתי, לכתיבת הערה חופשית בלבד -- למשל כדי לתאר חפיפה בתוך
            משמרת אחת בלי לפצל אותה. לא נבדק מול זמינות. באופן רגיל גם לא נספר בכיסוי או בכמות,
            אלא אם מסמנים ״תופס משבצת בכיסוי״ -- ואז הוא נספר לרצפה/יעד בלי להיות משויך למאבטח
            מסוים.
          </p>
        </div>

        <Button className="mt-3" fullWidth variant="secondary" onClick={onClose}>
          סגור
        </Button>
      </div>
    </div>
  );
}
