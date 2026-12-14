/**
 * Single source of truth for the shift grid, segment coverage and rest rules.
 * Mirrors docs/dynamic-guard-scheduler-spec.md v2.0 sections 2.2 - 2.6, and is
 * mirrored in turn by solver/scheduler.py. Nothing here is duplicated by hand:
 * the rest matrix is DERIVED from the clock times below, so a change to a shift
 * window automatically re-derives every rest classification.
 */
import { israelDateTime, type DateKey } from './dates';

// ---------------------------------------------------------------------------
// Shift catalogue
// ---------------------------------------------------------------------------

export const BASE_SHIFTS = ['morning', 'afternoon', 'night'] as const;
export type BaseShift = (typeof BASE_SHIFTS)[number];

export const SHIFT_TYPES = [
  'morning',
  'afternoon',
  'night',
  'day12',
  'night12',
  'afternoon_early',
  'afternoon_late',
  'kippur_day1',
  'kippur_day2',
] as const;
export type ShiftType = (typeof SHIFT_TYPES)[number];

/**
 * The shift types the SOLVER may actually assign -- mirrors
 * solver/models.py's own (independently hand-maintained, never generated)
 * SHIFT_TYPES list, still just the original five. afternoon_early/
 * afternoon_late (migration 53) are manual-edit only, the same as a
 * placeholder guard_id -- deliberately excluded here so mockSolver.ts's
 * candidate-move search never proposes one on its own. `SHIFT_TYPES` itself
 * stays the full list for everywhere else that needs it: the roster editor's
 * shift picker (where these two ARE meant to be selectable), shiftTypeSchema
 * (must accept them once manually saved), and REST_MATRIX (must classify
 * rest against them correctly regardless of who produced the assignment).
 *
 * kippur_day1/kippur_day2 (migration 56) are excluded for the same reason --
 * they're written automatically by useGenerateSchedule.ts once a week's
 * weekly_kippur_guards are configured, never chosen by either engine.
 */
export const SOLVER_SHIFT_TYPES = ['morning', 'afternoon', 'night', 'day12', 'night12'] as const;

export const SEGMENTS = ['S1', 'S2', 'S3', 'S4'] as const;
export type Segment = (typeof SEGMENTS)[number];

// ---------------------------------------------------------------------------
// Working week
//
// This is an American school: Saturday and Sunday are the days off and Friday
// is a normal working day. The roster week still starts on Sunday (index 0),
// which keeps the five working days as a contiguous block 1..5 and lets the UI
// render Sunday-first the way a US calendar does.
// ---------------------------------------------------------------------------

/** Day indices that are days off: Sunday (0) and Saturday (6). */
export const WEEKEND_DAYS = [0, 6] as const;

export function isWeekendDay(dayIndex: number): boolean {
  return dayIndex === 0 || dayIndex === 6;
}

/** Monday..Friday. The only days that can carry the raised morning target. */
export function isWorkingDay(dayIndex: number): boolean {
  return !isWeekendDay(dayIndex);
}

export interface ShiftDef {
  readonly id: ShiftType;
  readonly he: string;
  /** Hours from midnight of the shift's own day. May exceed 24 (night shifts). */
  readonly startH: number;
  readonly endH: number;
  readonly label: string;
  readonly hours: 4 | 8 | 12 | 16;
  /** True for day12 / night12 ONLY -- gates the doubleShiftSuffix() 18:45
   *  handover-boundary display (RosterEditor.tsx, RosterGrid.tsx,
   *  exportRoster.ts), which is hardcoded to that pair. kippur_day1/day2 are
   *  also long, manual-only shifts, but must stay `false` here: they don't
   *  share day12/night12's 18:45 boundary, and doubleShiftSuffix() would
   *  compute a meaningless value for them. */
  readonly isExtended: boolean;
  /** The base availability a guard must have marked to be eligible (spec 3.3). */
  readonly requiresBase: BaseShift;
  /**
   * Only set for kippur_day1/kippur_day2 (migration 56), which each span
   * multiple base shifts on their one calendar day (afternoon+night,
   * morning+afternoon) -- every other shift needs exactly one, so
   * `requiresBase` alone still covers it. Use `requiredBases()` below rather
   * than reading either field directly.
   */
  readonly requiresBases?: readonly BaseShift[];
  readonly covers: readonly Segment[];
  readonly colorVar: string;
}

/** The base shift(s) a guard must have marked available to hold `shift` --
 *  `requiresBases` when set (kippur_day1/kippur_day2), else the single
 *  `requiresBase` every other shift type has always used. */
export function requiredBases(shift: ShiftType): readonly BaseShift[] {
  const def = SHIFTS[shift];
  return def.requiresBases ?? [def.requiresBase];
}

const H = (h: number, m: number) => h + m / 60;

export const SHIFTS: Record<ShiftType, ShiftDef> = {
  morning: {
    id: 'morning',
    he: 'בוקר',
    startH: H(6, 45),
    endH: H(14, 45),
    label: '06:45-14:45',
    hours: 8,
    isExtended: false,
    requiresBase: 'morning',
    covers: ['S1'],
    colorVar: 'var(--color-shift-morning)',
  },
  afternoon: {
    id: 'afternoon',
    he: 'צהריים',
    startH: H(14, 45),
    endH: H(22, 45),
    label: '14:45-22:45',
    hours: 8,
    isExtended: false,
    requiresBase: 'afternoon',
    covers: ['S2', 'S3'],
    colorVar: 'var(--color-shift-afternoon)',
  },
  night: {
    id: 'night',
    he: 'לילה',
    startH: H(22, 45),
    endH: 24 + H(6, 45),
    label: '22:45-06:45',
    hours: 8,
    isExtended: false,
    requiresBase: 'night',
    covers: ['S4'],
    colorVar: 'var(--color-shift-night)',
  },
  day12: {
    id: 'day12',
    he: 'יום 12ש׳',
    startH: H(6, 45),
    endH: H(18, 45),
    label: '06:45-18:45',
    hours: 12,
    isExtended: true,
    requiresBase: 'morning',
    covers: ['S1', 'S2'],
    colorVar: 'var(--color-shift-day12)',
  },
  night12: {
    id: 'night12',
    he: 'לילה 12ש׳',
    startH: H(18, 45),
    endH: 24 + H(6, 45),
    label: '18:45-06:45',
    hours: 12,
    isExtended: true,
    requiresBase: 'night',
    covers: ['S3', 'S4'],
    colorVar: 'var(--color-shift-night12)',
  },
  // Manual-edit only (§12.9-style, never produced by the solver): lets the
  // roster editor put a guard or a coverage-occupying placeholder into just
  // one half of the afternoon block, instead of the full 8h `afternoon`
  // shift or a 12h day12/night12 that also commits them to the morning or
  // night. Same requiresBase as `afternoon` -- guards only ever mark
  // availability by base shift, never by segment -- and isExtended: false,
  // since these are shorter than normal, not longer, so no 12h opt-in check
  // applies. Reuses `afternoon`'s colour and SEGMENT_DEFS' S2/S3 copy: the
  // segment split is already visually conveyed by which half of the
  // handover row a chip lands in (RosterGrid.tsx/exportRoster.ts).
  afternoon_early: {
    id: 'afternoon_early',
    he: 'צהריים מוקדם',
    startH: H(14, 45),
    endH: H(18, 45),
    label: '14:45-18:45',
    hours: 4,
    isExtended: false,
    requiresBase: 'afternoon',
    covers: ['S2'],
    colorVar: 'var(--color-shift-afternoon)',
  },
  afternoon_late: {
    id: 'afternoon_late',
    he: 'צהריים מאוחר',
    startH: H(18, 45),
    endH: H(22, 45),
    label: '18:45-22:45',
    hours: 4,
    isExtended: false,
    requiresBase: 'afternoon',
    covers: ['S3'],
    colorVar: 'var(--color-shift-afternoon)',
  },
  // Manual-edit only (migration 56), never produced by the solver: the two
  // halves of the Yom Kippur special-coverage block (holidays.ts detects the
  // week; useGenerateSchedule.ts writes these two rows automatically for
  // each guard in that week's weekly_kippur_guards). kippur_day1 covers
  // Kippur eve from early afternoon through the end of night; kippur_day2
  // covers Kippur day itself, morning through the end of late afternoon,
  // deliberately excluding night -- guards go home once the holiday ends.
  // One row per guard per day (schedule_assignments' own
  // one_shift_per_guard_per_day index leaves no other option) is what makes
  // this land as exactly 2 shifts against a guard's weekly total with zero
  // special kamut/max_shifts accounting -- see validate.ts's H3/H4, which
  // count assignment ROWS generically regardless of shift type.
  kippur_day1: {
    id: 'kippur_day1',
    he: 'ערב כיפור',
    startH: H(14, 45),
    endH: 24 + H(6, 45),
    label: '14:45-06:45',
    hours: 16,
    isExtended: false,
    requiresBase: 'afternoon',
    requiresBases: ['afternoon', 'night'],
    covers: ['S2', 'S3', 'S4'],
    colorVar: 'var(--color-shift-night12)',
  },
  kippur_day2: {
    id: 'kippur_day2',
    he: 'יום כיפור',
    startH: H(6, 45),
    endH: H(22, 45),
    label: '06:45-22:45',
    hours: 16,
    isExtended: false,
    requiresBase: 'morning',
    requiresBases: ['morning', 'afternoon'],
    covers: ['S1', 'S2', 'S3'],
    colorVar: 'var(--color-shift-day12)',
  },
};

// ---------------------------------------------------------------------------
// Segments (spec 2.3)
//
// The 8h grid (morning|afternoon|night) and the 12h grid (day12|night12) are
// two DIFFERENT partitions of the same 24 hours. Both tile it exactly, on the
// four boundaries 06:45 / 14:45 / 18:45 / 22:45. Enforcing coverage per segment
// rather than per shift is what lets 8h and 12h guards mix freely on one day.
// ---------------------------------------------------------------------------

export interface SegmentDef {
  readonly id: Segment;
  readonly he: string;
  readonly label: string;
  readonly hours: number;
}

/** Row heading for the first line of the morning block: whoever is listed
 *  first in a morning cell is that day's patrol guard. Display only -- the
 *  solver knows nothing about it. */
export const PATROL_LABEL = 'סיור';

export const SEGMENT_DEFS: Record<Segment, SegmentDef> = {
  S1: { id: 'S1', he: 'בוקר', label: '06:45-14:45', hours: 8 },
  S2: { id: 'S2', he: 'צהריים מוקדם', label: '14:45-18:45', hours: 4 },
  S3: { id: 'S3', he: 'צהריים מאוחר', label: '18:45-22:45', hours: 4 },
  S4: { id: 'S4', he: 'לילה', label: '22:45-06:45', hours: 8 },
};

/**
 * How much a segment's floor/target gap should weigh, relative to the
 * shortest segment (4h). A guard missing from S1/S4 (8h) leaves twice the
 * uncovered guard-hours of a guard missing from S2/S3 (4h), but a flat
 * per-slot count can't tell them apart -- which let the solver land on
 * either with the same total objective, arbitrarily. This scales *within*
 * the existing floor(1000)/target(10) tiers (worst case 2x), so it can only
 * decide WHICH segment gets left short in an otherwise-tied trade-off; it
 * never approaches the kamut(100) or rest8(5) tiers.
 */
export function segmentWeight(segment: Segment): number {
  return SEGMENT_DEFS[segment].hours / 4;
}

/**
 * segmentWeight() plus a flat morning-specific priority bonus, for use ONLY
 * in the floor/target penalty terms of the objective (P1/P3) -- never for the
 * coverage NUMBERS themselves (segmentTargets/segmentFloors, unaffected). Per
 * Ben: the manager's actual preference is a fully-staffed morning over a
 * balanced morning/night when a trade-off is unavoidable -- e.g. one guard
 * alone at night rather than splitting a flexible guard's availability
 * evenly. Making an unfilled S1 slot cost strictly more than an unfilled S4
 * slot (both already 2x S2/S3 from length alone, see segmentWeight above)
 * achieves exactly that: the solver naturally routes a guard marked for both
 * morning and another shift toward morning whenever morning coverage
 * actually needs it, and leaves them free for the other shift once it
 * doesn't -- without touching a guard's own עדיפות mark, which lives in the
 * much smaller P4b tier and only ever breaks a tie the coverage tiers (P1
 * ×1000, P3 ×10) have already left open.
 *
 * ADDITIVE, not a multiplier -- like every other weight in this system
 * (floor/kamut/target/rest8/pref/preferred/stretch are all plain integers).
 * CP-SAT's coefficients must be integers; a float multiplier would need a
 * rounding step in scheduler.py that the TS mock/referee wouldn't share,
 * which is exactly the kind of engine divergence this project's fixture
 * discipline exists to catch. `morningPriorityBonus` is passed in rather than
 * read from WEIGHTS directly so every caller flows it through input.weights
 * like every other weight -- consistent with how w.pref/w.floor/etc. already
 * work, and what lets preview:cpsat try a different value against live data
 * without editing code.
 */
export function segmentPenaltyWeight(segment: Segment, morningPriorityBonus: number): number {
  return segment === 'S1' ? segmentWeight(segment) + morningPriorityBonus : segmentWeight(segment);
}

export type MorningTarget = 1 | 2 | 3;

/**
 * A week-specific exception to the week's own morningTarget, for any day of
 * the week (0-6, Sun-Sat, as of migration 57 -- previously weekdays only) --
 * e.g. a holiday week needing Mon-Wed at 2 guards but Thu-Fri at 3, or a
 * single genuinely short-staffed day dropped to 1, weekday or weekend alike.
 * Sparse: a day with no entry just follows the week's own setting (weekdays)
 * or the flat weekend baseline of 2 (weekends). Keyed by day index AS A
 * STRING because this travels over JSON (weekly_morning_target_overrides
 * rows, the solver contract) where object keys are always strings;
 * morningTargetForDay() below does the lookup so callers never have to think
 * about the key type themselves.
 */
export type MorningTargetOverrides = Partial<Record<string, MorningTarget>>;

/**
 * Widens MorningTargetOverrides' value domain with 0 -- a value no manager
 * can ever pick through the UI (the per-day override buttons only ever offer
 * 1/2/3), and one `weekly_morning_target_overrides` itself can never store
 * (its CHECK constraint stays 1/2/3). It exists only for the solving input the
 * Yom Kippur feature builds (useGenerateSchedule.ts
 * withKippurSolvingAdjustments()): a segment the Kippur block already fully
 * covers needs to tell the solver its remaining need is genuinely zero, not
 * the real type's otherwise-lowest value of 1, which is exactly the gap this
 * widened parameter type exists to close for morningTargetForDay()/
 * segmentTargets() below. A real MorningTargetOverrides is always assignable
 * here (1|2|3 is a subset of 0|1|2|3) -- every other caller is unaffected.
 */
type SolvingMorningTargetOverrides = Partial<Record<string, MorningTarget | 0>>;

/**
 * Afternoon (S2 early / S3 late) and night (S4) don't have a "raised" tier
 * like morning's 3 -- their flat baseline is 2, and the only exception a
 * manager can carve out per day is lowering one of them to 1.
 */
export type SecondaryTarget = 1 | 2;
export type SecondarySegment = 'S2' | 'S3' | 'S4';

/**
 * Per-day exceptions to the flat S2/S3/S4 baseline of 2, for one specific
 * week -- the same sparse convention as MorningTargetOverrides, just keyed
 * one level deeper (segment, then day index as a string) since S2/S3/S4 are
 * overridden independently of one another. Unlike morning, there is no
 * separate weekend rule here, so any day 0-6 may have an entry.
 */
export type SecondaryTargetOverrides = Partial<
  Record<SecondarySegment, Partial<Record<string, SecondaryTarget>>>
>;

/**
 * Same widening as SolvingMorningTargetOverrides above, for
 * secondaryTargetForDay()/segmentTargets() -- plus 3, since the Kippur
 * REFEREE input (useGenerateSchedule.ts withKippurAdjustments()) can raise a
 * segment's effective ceiling to match a 3-guard Kippur block even when the
 * manager's own configured override for that day was lower.
 */
type SolvingSecondaryTargetOverrides = Partial<
  Record<SecondarySegment, Partial<Record<string, SecondaryTarget | 0 | 3>>>
>;

/**
 * The morning target actually in force on a given day.
 *
 * An explicit override (migration 57: any day 0-6, including weekends) always
 * wins. With no override, the raised week-level target applies only to
 * working days, Monday to Friday -- Saturday and Sunday are days off at the
 * school and default to 2 in the morning regardless of the week's own
 * setting. That weekend default is just a fallback now, not a hard lock: a
 * manager can still explicitly override a specific Saturday/Sunday down to 1
 * or up to 3 when that day genuinely needs it.
 *
 * `overrides` beats `weekSetting` for a day that has one -- see
 * MorningTargetOverrides for why this is sparse rather than a full 7-day map.
 */
export function morningTargetForDay(
  weekSetting: MorningTarget,
  dayIndex: number,
  overrides?: SolvingMorningTargetOverrides,
): number {
  const override = overrides?.[String(dayIndex)];
  if (override != null) return override;
  return isWorkingDay(dayIndex) ? weekSetting : 2;
}

/** The S2/S3/S4 target actually in force on a given day -- flat 2 unless overridden. */
export function secondaryTargetForDay(
  segment: SecondarySegment,
  dayIndex: number,
  overrides?: SolvingSecondaryTargetOverrides,
): number {
  return overrides?.[segment]?.[String(dayIndex)] ?? 2;
}

/**
 * Ceiling per segment for one day. The solver never staffs above this (H6).
 *
 * dayIndex is required rather than optional on purpose: every caller has to
 * state which day it means, so a site that forgets the weekend rule fails to
 * compile instead of silently over-staffing Saturday.
 */
export function segmentTargets(
  weekSetting: MorningTarget,
  dayIndex: number,
  overrides?: SolvingMorningTargetOverrides,
  secondaryOverrides?: SolvingSecondaryTargetOverrides,
): Record<Segment, number> {
  return {
    S1: morningTargetForDay(weekSetting, dayIndex, overrides),
    S2: secondaryTargetForDay('S2', dayIndex, secondaryOverrides),
    S3: secondaryTargetForDay('S3', dayIndex, secondaryOverrides),
    S4: secondaryTargetForDay('S4', dayIndex, secondaryOverrides),
  };
}

/**
 * Critical floor per segment (spec 2.4). Soft, but penalised at weight 1000.
 *
 * S2/S3/S4's floor is pinned to min(1, target) rather than a flat 1: a
 * shift can never be allowed to go fully empty, so when a day's target is
 * overridden down to 1, the floor must come down to 1 with it -- otherwise
 * a floor of 1 could sit ABOVE a target of... no target here ever drops
 * below 1, but the clamp is what makes that invariant explicit rather than
 * an accident of the values chosen today.
 */
export function segmentFloors(
  weekSetting: MorningTarget,
  dayIndex: number,
  overrides?: SolvingMorningTargetOverrides,
  secondaryOverrides?: SolvingSecondaryTargetOverrides,
): Record<Segment, number> {
  const morning = morningTargetForDay(weekSetting, dayIndex, overrides);
  const targets = segmentTargets(weekSetting, dayIndex, overrides, secondaryOverrides);
  return {
    // Math.min(1, morning), not a flat 1: an override of 1 (migration 57)
    // needs its floor pinned down to 1 too, same as S2/S3/S4 below, and the
    // Kippur-adjusted solving input (useGenerateSchedule.ts
    // withKippurSolvingAdjustments()) can legitimately drive morning to 0 for
    // a segment the Kippur block already fully covers -- a flat 1 there would
    // report a floor the solver structurally cannot reach without breaching
    // that same day's now-0 ceiling.
    S1: morning === 3 ? 2 : Math.min(1, morning),
    S2: Math.min(1, targets.S2),
    S3: Math.min(1, targets.S3),
    S4: Math.min(1, targets.S4),
  };
}

/** Which shift types contribute coverage to a given segment. */
export function shiftsCovering(segment: Segment): ShiftType[] {
  return SHIFT_TYPES.filter((s) => SHIFTS[s].covers.includes(segment));
}

/**
 * True when `now` falls within the real start/end instants of a shift
 * scheduled for `targetDate` -- the same israelDateTime() conversion
 * useWorkLog.ts's nominalWindow() uses to turn a shift's startH/endH into
 * actual timestamps, just compared against the clock instead of stored.
 */
export function isShiftActiveAt(targetDate: DateKey, shift: ShiftType, now: Date): boolean {
  const def = SHIFTS[shift];
  const start = israelDateTime(targetDate, def.startH);
  const end = israelDateTime(targetDate, def.endH);
  return now >= start && now < end;
}

// ---------------------------------------------------------------------------
// Double-shift (day12/night12) display hours -- a manager-facing setting
// only, NOT a solver input. A day12/night12 guard is scheduled for, and
// counted against every rule as, the full 12h regardless of this value --
// see roster_weeks.double_shift_display_hours (migration 47). The only thing
// it changes is the handover-boundary TEXT rendered next to the guard's name
// (RosterGrid, exportRoster, the guard's own shift list): at 12 (the
// default) it reads the full boundary; at 11 it shortens by one hour, UNLESS
// this guard is the day's only REAL coverage of the segment that hour would
// come out of, in which case the full text is kept so the roster never
// implies an hour with literally nobody there.
// ---------------------------------------------------------------------------

export type DoubleShiftHours = 11 | 12;

/** The segment whose last (day12) or first (night12) hour the 11h setting
 *  shortens away from the display text. */
const DOUBLE_SHIFT_EDGE_SEGMENT: Record<'day12' | 'night12', Segment> = {
  day12: 'S2',
  night12: 'S3',
};

/**
 * True when `self` (a day12/night12 assignment) is the ONLY real coverage of
 * its edge segment on that day -- i.e. showing a shortened boundary would
 * imply an hour with nobody there at all. `self` is matched by reference,
 * not id, so this works identically against ScheduleAssignment rows and the
 * roster editor's own DraftAssignment shape without either importing the
 * other's type.
 */
export function isDoubleShiftShortened<T extends { shift: ShiftType; guard_id: string | null }>(
  shift: 'day12' | 'night12',
  self: T,
  dayAssignments: readonly T[],
  doubleShiftHours: DoubleShiftHours,
): boolean {
  if (doubleShiftHours === 12) return false;
  const segment = DOUBLE_SHIFT_EDGE_SEGMENT[shift];
  return dayAssignments.some(
    (a) => a !== self && a.guard_id != null && SHIFTS[a.shift].covers.includes(segment),
  );
}

/** The chip suffix shown next to a day12/night12 guard's name -- "עד 18:45"
 *  / "מ 18:45", or one hour shorter under the 11h setting (see above). */
export function doubleShiftSuffix<T extends { shift: ShiftType; guard_id: string | null }>(
  shift: 'day12' | 'night12',
  self: T,
  dayAssignments: readonly T[],
  doubleShiftHours: DoubleShiftHours,
): string {
  if (!isDoubleShiftShortened(shift, self, dayAssignments, doubleShiftHours)) {
    return shift === 'day12' ? 'עד 18:45' : 'מ 18:45';
  }
  return shift === 'day12' ? 'עד 17:45' : 'מ 19:45';
}

/** The full window label for a day12/night12 shift -- SHIFTS[shift].label,
 *  or one hour shorter under the 11h setting (see above). Used where the
 *  shift's own time range is printed standalone rather than as a name
 *  suffix (the guard's "המשמרות שלי" list). */
export function doubleShiftLabel<T extends { shift: ShiftType; guard_id: string | null }>(
  shift: 'day12' | 'night12',
  self: T,
  dayAssignments: readonly T[],
  doubleShiftHours: DoubleShiftHours,
): string {
  if (!isDoubleShiftShortened(shift, self, dayAssignments, doubleShiftHours)) {
    return SHIFTS[shift].label;
  }
  return shift === 'day12' ? '06:45-17:45' : '19:45-06:45';
}

/**
 * The real nominal start/end hour (from midnight of the shift's own day) for
 * `shift` on this specific assignment -- SHIFTS[shift].startH/endH for every
 * ordinary shift, but for a day12/night12 assignment that `isDoubleShiftShortened()`
 * marks as shortened, the same 1-hour-earlier-ending (day12) / 1-hour-later-
 * starting (night12) boundary doubleShiftLabel() already renders as text.
 *
 * This exists so the work log's seeded "scheduled" window (useWorkLog.ts's
 * nominalWindow()) matches what the roster itself actually shows this guard
 * as having worked, instead of always the full 12h catalog window -- a real
 * discrepancy the roster-display logic already computed correctly, which the
 * work log simply never consulted when it was built.
 */
export function nominalHours<T extends { shift: ShiftType; guard_id: string | null }>(
  shift: ShiftType,
  self: T,
  dayAssignments: readonly T[],
  doubleShiftHours: DoubleShiftHours,
): { startH: number; endH: number } {
  const def = SHIFTS[shift];
  if (shift !== 'day12' && shift !== 'night12') return { startH: def.startH, endH: def.endH };
  if (!isDoubleShiftShortened(shift, self, dayAssignments, doubleShiftHours)) {
    return { startH: def.startH, endH: def.endH };
  }
  return shift === 'day12' ? { startH: def.startH, endH: def.endH - 1 } : { startH: def.startH + 1, endH: def.endH };
}

// ---------------------------------------------------------------------------
// Rest rules (spec 2.6)
//
//   < 8h   impossible, hard-blocked  (this is where No-Clopen comes from:
//                                     night -> next morning is 0h)
//   = 8h   permitted but penalised -5
//   >= 12h free
// ---------------------------------------------------------------------------

export const HARD_REST_HOURS = 8;
export const FREE_REST_HOURS = 12;

export type RestClass = 'blocked' | 'penalised' | 'free';

/** Rest between a shift on day d and a shift on day d+1. */
export function restHours(prev: ShiftType, next: ShiftType): number {
  return 24 + SHIFTS[next].startH - SHIFTS[prev].endH;
}

export function classifyRest(prev: ShiftType, next: ShiftType): RestClass {
  // kippur_day1 -> kippur_day2 (migration 56) is 0h by the clock -- the whole
  // point of the Yom Kippur block is that these guards do not leave between
  // the two days, since driving is prohibited for the entire holiday. A
  // narrow, exact-pair exemption, not a general "0h is sometimes fine" rule:
  // any OTHER 0h-rest pairing (including kippur_day2 followed by anything,
  // or kippur_day1 preceded by anything) is still classified normally and
  // still hard-blocked if it violates the generic <8h rule.
  if (prev === 'kippur_day1' && next === 'kippur_day2') return 'free';
  const r = restHours(prev, next);
  if (r < HARD_REST_HOURS) return 'blocked';
  if (r < FREE_REST_HOURS) return 'penalised';
  return 'free';
}

/** Precomputed matrix for UI badges and the validator. */
export const REST_MATRIX: Record<ShiftType, Record<ShiftType, RestClass>> = Object.fromEntries(
  SHIFT_TYPES.map((p) => [
    p,
    Object.fromEntries(SHIFT_TYPES.map((n) => [n, classifyRest(p, n)])),
  ]),
) as Record<ShiftType, Record<ShiftType, RestClass>>;

/**
 * The Python solver's carry_in only accepts SOLVER_SHIFT_TYPES, but last
 * week's final day can hold a manual-only type (afternoon_early/late,
 * kippur_day1/2). The solver reads carry-in for nothing but rest, and
 * restHours() depends only on the previous shift's END, so each manual type
 * maps losslessly onto the solver type that ends at the same time (e.g.
 * afternoon_early 18:45 -> day12). Placeholder rows (guard_id null, keyed
 * "null" once in a map) carry no guard and are dropped. Only for the payload
 * sent to the remote solver -- the in-browser referee keeps the exact types.
 */
export function toSolverCarryIn(
  carryIn: Record<string, ShiftType | null>,
): Record<string, (typeof SOLVER_SHIFT_TYPES)[number] | null> {
  const out: Record<string, (typeof SOLVER_SHIFT_TYPES)[number] | null> = {};
  for (const [guardId, shift] of Object.entries(carryIn)) {
    if (guardId === 'null') continue;
    if (shift === null) {
      out[guardId] = null;
      continue;
    }
    const match = SOLVER_SHIFT_TYPES.find((s) => SHIFTS[s].endH === SHIFTS[shift].endH);
    if (!match) throw new Error(`no solver shift ends when ${shift} does`);
    out[guardId] = match;
  }
  return out;
}

/** True when `next` on day d+1 is illegal after `prev` on day d. */
export function isRestViolation(prev: ShiftType, next: ShiftType): boolean {
  return classifyRest(prev, next) === 'blocked';
}

// ---------------------------------------------------------------------------
// Eligibility (spec 3.3)
// ---------------------------------------------------------------------------

/** Which days a guard will extend, per extended shift type. */
export interface TwelveHourOptIns {
  day: readonly number[];
  night: readonly number[];
}

/**
 * A guard may be assigned `shift` on `dayIndex` only if they marked the
 * underlying base shift for that day AND, for the extended grid, opted that
 * specific day in. The opt-in is per day, not per week.
 */
export function isEligible(
  shift: ShiftType,
  dayIndex: number,
  markedBaseShifts: readonly BaseShift[],
  optIns: TwelveHourOptIns,
): boolean {
  if (!requiredBases(shift).every((b) => markedBaseShifts.includes(b))) return false;
  if (shift === 'day12') return optIns.day.includes(dayIndex);
  if (shift === 'night12') return optIns.night.includes(dayIndex);
  return true;
}

// ---------------------------------------------------------------------------
// Weekly limits (spec 2.7)
// ---------------------------------------------------------------------------

export const MAX_SHIFTS_PER_WEEK = 5;

/**
 * The highest number of shifts ANY guard may ever reach in a week -- one
 * more than the ordinary ceiling. Only reachable by a guard already AT the
 * ordinary ceiling (configuredKamut === MAX_SHIFTS_PER_WEEK) who explicitly
 * asks for one more; see maxRequestableShifts() below. Every other guard's
 * hard ceiling stays exactly MAX_SHIFTS_PER_WEEK, request or not.
 */
export const ABSOLUTE_MAX_SHIFTS_PER_WEEK = 6;

/**
 * The highest a guard's own request could ever raise their ceiling to.
 * Ordinarily MAX_SHIFTS_PER_WEEK; only a guard already configured at that
 * ordinary ceiling gets ABSOLUTE_MAX_SHIFTS_PER_WEEK instead -- the "a 5-כמות
 * guard may ask for a 6th shift, nobody else" rule. Whether they actually
 * reach it is still entirely up to guardShiftCeiling() (guaranteed, only on
 * an explicit LOWER request) or stretchTarget()/WEIGHTS.stretch (a soft
 * bonus, only on an explicit HIGHER request) -- this only says how far up
 * either of those is allowed to go, and is also what both stepper UIs
 * (WeeklyPreferenceForm.tsx, GuardPreferenceEditor.tsx) show as the max.
 */
export function maxRequestableShifts(configuredKamut: number): number {
  return configuredKamut === MAX_SHIFTS_PER_WEEK
    ? ABSOLUTE_MAX_SHIFTS_PER_WEEK
    : MAX_SHIFTS_PER_WEEK;
}

/**
 * Pre-flight כמות override. A guard who marked only 2 days can never reach a
 * כמות of 4, so we lower the target instead of handing the solver a constraint
 * it cannot satisfy. This is what prevents unexplainable INFEASIBLE results.
 *
 * `requestedShifts` is the guard's own stated preference for the week
 * (`weekly_submissions.requested_shifts`, nullable). It only ever LOWERS the
 * penalized floor, never raises it: a request below configured wins outright
 * (`min(configured, requested)`), a request at or above configured leaves
 * configured as the floor unchanged -- a higher request only ever earns a
 * soft, non-penalized bonus via `stretchTarget()` below, it never becomes
 * something the solver is penalized for missing.
 */
export function effectiveKamut(
  configuredKamut: number,
  distinctAvailableDays: number,
  requestedShifts?: number | null,
): number {
  const floorTarget =
    requestedShifts != null && requestedShifts < configuredKamut ? requestedShifts : configuredKamut;
  return Math.max(0, Math.min(floorTarget, distinctAvailableDays, MAX_SHIFTS_PER_WEEK));
}

/**
 * A guard's hard weekly ceiling -- the actual H4 cap the solver may never
 * cross, distinct from effectiveKamut() (a soft floor the solver is only
 * penalized for missing, never stopped from exceeding). Ordinarily this is
 * just the flat MAX_SHIFTS_PER_WEEK everyone shares. But a guard who
 * explicitly asked for FEWER shifts than configured is stating a personal
 * constraint, not a manager target -- the same kind of thing H1 (availability)
 * already is -- so it tightens the ceiling itself, guaranteeing the request is
 * never exceeded even when the roster would otherwise benefit from it.
 *
 * A request for MORE than configured ordinarily never reaches this function
 * at all -- it only feeds stretchTarget()'s soft bonus below, so the "ask for
 * more" path can never accidentally tighten anyone's hard ceiling. The one
 * exception is the guard already AT the ordinary ceiling (configuredKamut
 * === MAX_SHIFTS_PER_WEEK): for them alone, an explicit request for a 6th
 * shift raises the hard ceiling just enough to let stretchTarget()'s soft
 * bonus actually reach it -- the ceiling move itself grants nothing, it only
 * permits the existing soft mechanism to work past 5 for this one case.
 */
export function guardShiftCeiling(
  configuredKamut: number,
  distinctAvailableDays: number,
  requestedShifts: number | null | undefined,
): number {
  if (requestedShifts != null && requestedShifts < configuredKamut) {
    return effectiveKamut(configuredKamut, distinctAvailableDays, requestedShifts);
  }
  if (requestedShifts != null && requestedShifts > configuredKamut) {
    return Math.min(requestedShifts, maxRequestableShifts(configuredKamut));
  }
  return MAX_SHIFTS_PER_WEEK;
}

/**
 * The rewarded (never penalized) ceiling for a guard who asked for MORE than
 * their configured כמות -- always >= effectiveKamut(). Feeds the solver's
 * soft "stretch" bonus (WEIGHTS.stretch), which mirrors how the עדיפות bonus
 * (WEIGHTS.preferred) sits on top of the flat preference term: additive, not
 * a new priority tier, weighted low enough it can only win a trade the rest
 * of the objective is already indifferent to.
 *
 * The reachable ceiling is maxRequestableShifts(configuredKamut) -- ordinarily
 * MAX_SHIFTS_PER_WEEK, or ABSOLUTE_MAX_SHIFTS_PER_WEEK for a guard already
 * configured at that ordinary ceiling asking for one more. Getting there
 * still requires guardShiftCeiling() to have raised the guard's actual hard
 * cap to match (only true for that same 5-configured case) -- this function
 * only ever computes the reward target, never the enforcement.
 */
export function stretchTarget(
  configuredKamut: number,
  distinctAvailableDays: number,
  requestedShifts: number | null | undefined,
): number {
  const eff = effectiveKamut(configuredKamut, distinctAvailableDays, requestedShifts);
  if (requestedShifts == null || requestedShifts <= configuredKamut) return eff;
  return Math.max(
    eff,
    Math.min(requestedShifts, distinctAvailableDays, maxRequestableShifts(configuredKamut)),
  );
}

/**
 * The two numbers the solver sees for a guard's כמות.
 *
 * With `noMinimum` (the manager's "ללא התחייבות לכמות" mark) nothing is
 * penalised for falling short: the floor becomes 0 and the whole number turns
 * into the small stretch bonus. Unmarked guards' minimums (WEIGHTS.kamut) are
 * therefore filled first, and leftovers go to marked guards up to their number
 * before anyone else goes above theirs. Availability, rest and the shift
 * ceiling are unaffected.
 */
export function solverTargets(
  configuredKamut: number,
  distinctAvailableDays: number,
  requestedShifts: number | null | undefined,
  noMinimum: boolean,
): { effective_kamut: number; stretch_target: number } {
  const stretch = stretchTarget(configuredKamut, distinctAvailableDays, requestedShifts);
  return {
    effective_kamut: noMinimum
      ? 0
      : effectiveKamut(configuredKamut, distinctAvailableDays, requestedShifts),
    stretch_target: stretch,
  };
}

/**
 * The best shift count actually achievable from a set of marked slots alone,
 * respecting the same >=8h rest rule the solver enforces (H5) -- marking
 * Sunday night and Monday morning has NOT bought two shifts, since the two
 * can never legally combine (0h rest, blocked). Shown to a guard as "משמרות
 * אפשריות מהסימונים שלך" (WeeklyPreferenceForm.tsx) and reused, live, as the
 * ceiling on the requested-shifts stepper in both that form and the manager's
 * GuardPreferenceEditor -- which is why this lives here rather than as a
 * component-local helper: both need the identical calculation, recomputed
 * against whatever slots are CURRENTLY toggled, not just an initial snapshot.
 *
 * Small DP over the week: for each day, the best count ending in "worked
 * shift S" is 1 + the best count from the previous day that isn't blocked by
 * resting into S (or the best "day off" count, always compatible). Extended
 * (12h) shifts aren't modelled separately -- this is a guidance number, not
 * solver input.
 *
 * `isMarked` is a predicate rather than a `Selection` map so callers with
 * different underlying data shapes (a Map keyed by "date|shift", or rows
 * freshly read from the database) can each pass their own lookup without
 * this file needing to import a UI-layer type.
 *
 * Deliberately NOT clamped to MAX_SHIFTS_PER_WEEK (or anyone's requestable
 * ceiling) here -- this is purely a physical fact about the marked slots
 * (7 nights in a row rests fine, so it can legitimately answer 7), and
 * baking a policy ceiling into a "fact" function would silently misreport
 * it for whichever guard that ceiling doesn't apply to. Callers that need a
 * selectable maximum (the requested-shifts stepper) combine this with
 * maxRequestableShifts() themselves -- see WeeklyPreferenceForm.tsx and
 * GuardPreferenceEditor.tsx.
 */
export function maxFeasibleShifts(
  dates: readonly string[],
  isMarked: (date: string, shift: BaseShift) => boolean,
): number {
  const DAY_OFF = Symbol('off');
  let prev = new Map<BaseShift | typeof DAY_OFF, number>([[DAY_OFF, 0]]);
  for (const date of dates) {
    const options = BASE_SHIFTS.filter((s) => isMarked(date, s));
    const bestSoFar = Math.max(...prev.values());
    const next = new Map<BaseShift | typeof DAY_OFF, number>([[DAY_OFF, bestSoFar]]);
    for (const shift of options) {
      let best = prev.get(DAY_OFF) ?? 0;
      for (const [prevShift, count] of prev) {
        if (prevShift === DAY_OFF) continue;
        if (classifyRest(prevShift, shift) !== 'blocked') best = Math.max(best, count);
      }
      next.set(shift, best + 1);
    }
    prev = next;
  }
  return Math.max(...prev.values());
}

// ---------------------------------------------------------------------------
// Objective weights (spec 4.2)
// ---------------------------------------------------------------------------

export const WEIGHTS = {
  floor: 1000,
  kamut: 100,
  target: 10,
  rest8: 5,
  pref: 1,
  /** Added on top of `pref` for a guard's עדיפות-marked slot. Deliberately
   *  small: 1 (pref) + 2 (preferred) = 3, still well under rest8 (5) and
   *  target (10), so it can only break ties, never outweigh a real rule.
   *
   *  Measured trade-off (see git history around this line): raising this to
   *  50 -- enough to reliably win an ordinary coverage trade-off -- bought
   *  one guard's last preferred shift at the cost of two EXTRA 8h-rest
   *  occurrences elsewhere in the roster on the one real dataset tested,
   *  for no change in total target-gap count. At 2, the same guard still
   *  got 4 of 5 preferred shifts with zero cost anywhere. Don't raise this
   *  without re-measuring on real data the way that comparison did. */
  preferred: 2,
  /** Bonus for a shift beyond a guard's effective כמות, up to their own
   *  stretchTarget() -- the guard-requested-shift-count analogue of
   *  `preferred`, same additive-not-a-new-tier shape. Starting value only:
   *  unlike `preferred`, this has not yet been measured against live data
   *  (see the `preferred` weight-tuning story above for the methodology to
   *  repeat before treating 1 as final -- solve a real week before/after a
   *  guard requests extra shifts and confirm it only ever wins a trade
   *  nothing else cares about). */
  stretch: 1,
  /** Flat bonus ADDED to segmentWeight('S1') ONLY, in the floor/target
   *  penalty terms (P1/P3) -- see segmentPenaltyWeight() above for the
   *  mechanism and full rationale. 0 would mean "no priority beyond S1's
   *  existing length-based weight of 2" (identical to S4's); 1 makes an
   *  unfilled S1 slot cost 3 (floor) / 3 (target) where S4 still costs 2.
   *  Named snake_case, unlike the rest of this file, because this object's
   *  keys are the wire format itself (solverWeightsSchema/SolverWeights
   *  parse it directly via `.default(WEIGHTS)`) -- not idiomatic TS naming.
   *
   *  Starting hypothesis, not yet measured against live data -- ship this the
   *  same way WEIGHTS.stretch shipped (see that comment): solve a real week
   *  before/after with `npm run preview:cpsat`, on a case where a guard is
   *  genuinely flexible between morning and another shift, and confirm
   *  morning wins the trade-off without costing an extra floor breach or 8h
   *  rest occurrence elsewhere. Raise or lower from 1 only after that
   *  comparison, the same discipline §3.8/§4.2a's weight stories used. */
  morning_priority: 1,
} as const;
