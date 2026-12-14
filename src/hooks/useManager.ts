import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { requireSupabase } from '@/lib/supabase';
import type {
  Profile,
  RosterWeek,
  WeeklyGuardTarget,
  WeeklySubmission,
  WishPreference,
} from '@/types/database';
import { guardVisibleWeekFloor, type DateKey } from '@/lib/dates';
import { weekKeys } from '@/hooks/useWeeks';
import {
  MAX_SHIFTS_PER_WEEK,
  effectiveKamut,
  type BaseShift,
  type DoubleShiftHours,
  type MorningTarget,
  type MorningTargetOverrides,
  type SecondaryTarget,
  type SecondarySegment,
  type SecondaryTargetOverrides,
} from '@/lib/shifts';

export const managerKeys = {
  week: (weekStart: DateKey) => ['managerWeek', weekStart] as const,
  codes: ['rosterCodeStatus'] as const,
  morningTargetOverrides: (weekStart: DateKey) => ['morningTargetOverrides', weekStart] as const,
  segmentTargetOverrides: (weekStart: DateKey) => ['segmentTargetOverrides', weekStart] as const,
};

/**
 * Per-day exceptions to a week's morning target (§1), e.g. a holiday week
 * needing Mon-Wed at 2 but Thu-Fri at 3 -- sparse, a day with no row here
 * just follows roster_weeks.morning_target_slots (see morningTargetForDay()
 * in src/lib/shifts.ts).
 */
export function useMorningTargetOverrides(weekStart: DateKey) {
  return useQuery({
    queryKey: managerKeys.morningTargetOverrides(weekStart),
    enabled: Boolean(weekStart),
    queryFn: async (): Promise<MorningTargetOverrides> => {
      const { data, error } = await requireSupabase()
        .from('weekly_morning_target_overrides')
        .select('day_index, morning_target_slots')
        .eq('week_start', weekStart);
      if (error) throw new Error(error.message);

      const overrides: MorningTargetOverrides = {};
      for (const row of (data ?? []) as { day_index: number; morning_target_slots: MorningTarget }[]) {
        overrides[String(row.day_index)] = row.morning_target_slots;
      }
      return overrides;
    },
  });
}

/**
 * Sets or clears one day's override. `target: null` clears it -- the caller
 * (WeekExceptionsPanel via ManagerDashboard) passes null when the chosen value
 * equals the week's own baseline, so a day is never left holding a row that
 * says nothing different from just following the week setting (the same
 * normalize-to-absence convention requested_shifts and notes already use).
 */
export function useUpdateMorningTargetOverride() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async (input: {
      weekStart: DateKey;
      dayIndex: number;
      target: MorningTarget | null;
    }) => {
      const db = requireSupabase();
      if (input.target === null) {
        const { error } = await db
          .from('weekly_morning_target_overrides')
          .delete()
          .eq('week_start', input.weekStart)
          .eq('day_index', input.dayIndex);
        if (error) throw new Error(error.message);
        return;
      }
      const { error } = await db.from('weekly_morning_target_overrides').upsert(
        {
          week_start: input.weekStart,
          day_index: input.dayIndex,
          morning_target_slots: input.target,
        },
        { onConflict: 'week_start,day_index' },
      );
      if (error) throw new Error(error.message);
    },
    onSuccess: (_d, input) => {
      void qc.invalidateQueries({ queryKey: managerKeys.morningTargetOverrides(input.weekStart) });
    },
  });
}

/**
 * Per-day exceptions to the flat afternoon (S2 early / S3 late) and night
 * (S4) target of 2, independently of one another and of morning -- e.g. a
 * quiet Sunday needing only 1 guard overnight. Sparse: a (day, segment) with
 * no row here just follows the flat baseline (see segmentTargets() in
 * src/lib/shifts.ts). Unlike morning, these apply on all 7 days.
 */
export function useSegmentTargetOverrides(weekStart: DateKey) {
  return useQuery({
    queryKey: managerKeys.segmentTargetOverrides(weekStart),
    enabled: Boolean(weekStart),
    queryFn: async (): Promise<SecondaryTargetOverrides> => {
      const { data, error } = await requireSupabase()
        .from('weekly_segment_target_overrides')
        .select('day_index, segment, target_slots')
        .eq('week_start', weekStart);
      if (error) throw new Error(error.message);

      const overrides: SecondaryTargetOverrides = {};
      for (const row of (data ?? []) as {
        day_index: number;
        segment: SecondarySegment;
        target_slots: SecondaryTarget;
      }[]) {
        (overrides[row.segment] ??= {})[String(row.day_index)] = row.target_slots;
      }
      return overrides;
    },
  });
}

/**
 * Sets or clears one (day, segment)'s override. `target: null` clears it --
 * same normalize-to-absence convention as useUpdateMorningTargetOverride.
 */
export function useUpdateSegmentTargetOverride() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async (input: {
      weekStart: DateKey;
      dayIndex: number;
      segment: SecondarySegment;
      target: SecondaryTarget | null;
    }) => {
      const db = requireSupabase();
      if (input.target === null) {
        const { error } = await db
          .from('weekly_segment_target_overrides')
          .delete()
          .eq('week_start', input.weekStart)
          .eq('day_index', input.dayIndex)
          .eq('segment', input.segment);
        if (error) throw new Error(error.message);
        return;
      }
      const { error } = await db.from('weekly_segment_target_overrides').upsert(
        {
          week_start: input.weekStart,
          day_index: input.dayIndex,
          segment: input.segment,
          target_slots: input.target,
        },
        { onConflict: 'week_start,day_index,segment' },
      );
      if (error) throw new Error(error.message);
    },
    onSuccess: (_d, input) => {
      void qc.invalidateQueries({ queryKey: managerKeys.segmentTargetOverrides(input.weekStart) });
    },
  });
}

export interface ManagerWeekData {
  guards: Profile[];
  submissions: WeeklySubmission[];
  preferences: WishPreference[];
  targets: WeeklyGuardTarget[];
  /** Guards chosen to cover this week's Yom Kippur block (migration 55), if
   *  any -- see src/lib/holidays.ts and useGenerateSchedule.ts. */
  kippurGuardIds: string[];
  /** Guards marked "ללא התחייבות לכמות" (guard_flags, migration 76). */
  noGuaranteeIds: string[];
}

/** Everything the dashboard needs for one week. Manager RLS returns all rows. */
export function useManagerWeek(weekStart: DateKey) {
  return useQuery({
    queryKey: managerKeys.week(weekStart),
    enabled: Boolean(weekStart),
    queryFn: async (): Promise<ManagerWeekData> => {
      const db = requireSupabase();
      const [guards, submissions, preferences, targets, kippurGuards, flags] = await Promise.all([
        db.from('profiles').select('*').eq('is_active', true).order('display_name'),
        db.from('weekly_submissions').select('*').eq('week_start', weekStart),
        db.from('weekly_wish_preferences').select('*').eq('week_start', weekStart),
        db.from('weekly_guard_targets').select('*').eq('week_start', weekStart),
        db.from('weekly_kippur_guards').select('guard_id').eq('week_start', weekStart),
        db.from('guard_flags').select('guard_id').eq('no_minimum_guarantee', true),
      ]);

      for (const r of [guards, submissions, preferences, targets, kippurGuards, flags]) {
        if (r.error) throw new Error(r.error.message);
      }

      return {
        guards: (guards.data as Profile[]) ?? [],
        submissions: (submissions.data as WeeklySubmission[]) ?? [],
        preferences: (preferences.data as WishPreference[]) ?? [],
        targets: (targets.data as WeeklyGuardTarget[]) ?? [],
        kippurGuardIds: ((kippurGuards.data as { guard_id: string }[]) ?? []).map((r) => r.guard_id),
        noGuaranteeIds: ((flags.data as { guard_id: string }[]) ?? []).map((r) => r.guard_id),
      };
    },
  });
}

/**
 * Replaces the full set of guards chosen to cover this week's Yom Kippur
 * block. A full delete+insert, not a diff -- the list is always small (2-3
 * guards) and set as a whole from the picker panel, so there's no benefit to
 * computing which rows actually changed.
 */
export function useSetKippurGuards() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async (input: { weekStart: DateKey; guardIds: string[] }) => {
      const db = requireSupabase();
      const { error: delErr } = await db
        .from('weekly_kippur_guards')
        .delete()
        .eq('week_start', input.weekStart);
      if (delErr) throw new Error(delErr.message);

      if (input.guardIds.length > 0) {
        const { error: insErr } = await db.from('weekly_kippur_guards').insert(
          input.guardIds.map((guard_id) => ({ week_start: input.weekStart, guard_id })),
        );
        if (insErr) throw new Error(insErr.message);
      }
    },
    onSuccess: (_r, input) => {
      void qc.invalidateQueries({ queryKey: managerKeys.week(input.weekStart) });
    },
  });
}

/** One row of roster_code_status -- a badge code, and the profile it became
 *  once claimed. `profile_id`/`is_active` are null until then. */
export interface RosterCodeStatus {
  employee_code: string;
  display_name: string;
  initial_role: 'guard' | 'manager' | 'admin';
  /** Live profiles.role once claimed; falls back to initial_role before
   *  that. Drives TeamManagement's role-change control and badge -- unlike
   *  initial_role, this reflects an actual promotion/demotion. */
  role: 'guard' | 'manager' | 'admin';
  is_claimed: boolean;
  claim_enabled: boolean;
  claimed_at: string | null;
  profile_id: string | null;
  is_active: boolean | null;
  /** Baseline weekly כמות -- from roster_codes before claiming, from
   *  profiles (the live, editable value) after. */
  default_kamut: number;
  /** Same real/demo flag as Profile.is_demo, from whichever of roster_codes
   *  / profiles currently holds the truth for this row. */
  is_demo: boolean;
  /** E.164, optional -- same column as Profile.phone_number, from whichever
   *  of roster_codes / profiles currently holds the truth for this row. */
  phone_number: string | null;
  /** False until claimed -- silencing only ever applies to a live profile. */
  is_silenced: boolean;
  /** False until claimed -- protection only ever applies to a live profile. */
  is_protected: boolean;
}

/** Registration status per badge code, for chasing guards who never signed up
 *  and for the team-management page (§ TeamManagement). */
export function useRosterCodeStatus() {
  return useQuery({
    queryKey: managerKeys.codes,
    queryFn: async (): Promise<RosterCodeStatus[]> => {
      const { data, error } = await requireSupabase()
        .from('roster_code_status')
        .select('*')
        .order('employee_code');
      if (error) throw new Error(error.message);
      return (data as RosterCodeStatus[]) ?? [];
    },
  });
}

export function useUpdateWeek() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async (input: {
      weekStart: DateKey;
      morningTarget?: MorningTarget;
      doubleShiftHours?: DoubleShiftHours;
      /** How many guards (2 or 3) cover this week's Yom Kippur block, or
       *  null to clear it (migration 54). */
      kippurGuardCount?: 2 | 3 | null;
      status?: RosterWeek['status'];
      deadline?: string;
    }) => {
      const db = requireSupabase();

      // Status goes through set_week_status, NOT a plain UPDATE. That RPC also
      // stamps status_overridden_at so ensure_roster_weeks() stops managing the
      // week, and extends the deadline when reopening one that had expired --
      // without which the reopen changes a flag but nothing observable, because
      // is_week_open() also requires NOW() < submission_deadline.
      if (input.status !== undefined) {
        const { error } = await db.rpc('set_week_status', {
          p_week_start: input.weekStart,
          p_status: input.status,
          p_extend_hours: 24,
        });
        if (error) throw new Error(error.message);
      }

      const patch: Record<string, unknown> = {};
      if (input.morningTarget !== undefined) patch.morning_target_slots = input.morningTarget;
      if (input.doubleShiftHours !== undefined)
        patch.double_shift_display_hours = input.doubleShiftHours;
      if (input.kippurGuardCount !== undefined) patch.kippur_guard_count = input.kippurGuardCount;
      if (input.deadline !== undefined) patch.submission_deadline = input.deadline;

      if (Object.keys(patch).length > 0) {
        const { error } = await db
          .from('roster_weeks')
          .update(patch)
          .eq('week_start', input.weekStart);
        if (error) throw new Error(error.message);
      }
    },
    onSuccess: () => {
      void qc.invalidateQueries({ queryKey: weekKeys.all });
    },
  });
}

/**
 * Snapshots this week's current per-day morning/segment overrides and
 * double-shift display setting into the standing defaults every future
 * week gets seeded from (migration 67) -- the manager's explicit "make what
 * I see right now the new normal" action, via the set_week_as_new_normal
 * RPC. No query invalidation: it only changes how a FUTURE week gets
 * seeded, nothing about the currently-displayed week.
 */
export function useSetWeekAsNewNormal() {
  return useMutation({
    mutationFn: async (weekStart: DateKey) => {
      const { error } = await requireSupabase().rpc('set_week_as_new_normal', {
        p_week_start: weekStart,
      });
      if (error) throw new Error(error.message);
    },
  });
}

/** Same slot shape SavePreferencesInput uses (src/hooks/useGuardPortal.ts) --
 *  allows12h and strength are per slot, not per week. */
export interface ManagerSavePreferencesInput {
  weekStart: DateKey;
  guardId: string;
  slots: { date: DateKey; shift: BaseShift; allows12h: boolean; strength: 1 | 2 }[];
  notes?: string;
  /** The guard's preferred shift count, editable by the manager on their
   *  behalf -- null for "no explicit request, defer to configured כמות". */
  requestedShifts?: number | null;
}

/**
 * Saves a guard's whole week on their behalf, through
 * manager_save_week_preferences (migration 32) -- the manager-keyed twin of
 * save_week_preferences. Not bound by the guard's own submission deadline,
 * unlike the guard-facing mutation: a manager's edit isn't automation, so it
 * isn't swept by the same window.
 */
export function useManagerSavePreferences() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async (input: ManagerSavePreferencesInput) => {
      const { error } = await requireSupabase().rpc('manager_save_week_preferences', {
        p_guard_id: input.guardId,
        p_week_start: input.weekStart,
        p_slots: input.slots,
        p_notes: input.notes ?? null,
        p_requested_shifts: input.requestedShifts ?? null,
      });
      if (error) throw new Error(error.message);
    },
    onSuccess: (_data, input) => {
      void qc.invalidateQueries({ queryKey: managerKeys.week(input.weekStart) });
    },
  });
}

/** Cancels a guard's submission on their behalf, through
 *  manager_delete_week_submission (migration 32) -- the manager-keyed twin of
 *  delete_week_submission. */
export function useManagerDeleteSubmission() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async (input: { weekStart: DateKey; guardId: string }) => {
      const { error } = await requireSupabase().rpc('manager_delete_week_submission', {
        p_guard_id: input.guardId,
        p_week_start: input.weekStart,
      });
      if (error) throw new Error(error.message);
    },
    onSuccess: (_data, input) => {
      void qc.invalidateQueries({ queryKey: managerKeys.week(input.weekStart) });
    },
  });
}

/** Shared by every כמות save, so "generate" can wait for all of them. */
export const KAMUT_MUTATION_KEY = ['kamut'] as const;

export function useSetGuardTarget() {
  const qc = useQueryClient();
  return useMutation({
    mutationKey: KAMUT_MUTATION_KEY,
    mutationFn: async (input: { weekStart: DateKey; guardId: string; kamut: number }) => {
      const clamped = Math.max(0, Math.min(MAX_SHIFTS_PER_WEEK, Math.round(input.kamut)));
      const { error } = await requireSupabase()
        .from('weekly_guard_targets')
        .upsert(
          {
            week_start: input.weekStart,
            guard_id: input.guardId,
            configured_kamut: clamped,
          },
          { onConflict: 'week_start,guard_id' },
        );
      if (error) throw new Error(error.message);
    },
    // Returned, so the mutation stays pending until the new value has been
    // re-read: generating reads it from that cache (and writes it back).
    onSuccess: (_d, input) =>
      qc.invalidateQueries({ queryKey: managerKeys.week(input.weekStart) }),
  });
}

/**
 * Makes a week's כמות the guard's permanent value: profiles.default_kamut, plus
 * any later week already seeded with the old value. A later week whose number
 * was changed by hand is left alone.
 */
export function useMakeKamutPermanent() {
  const qc = useQueryClient();
  return useMutation({
    mutationKey: KAMUT_MUTATION_KEY,
    mutationFn: async (input: {
      weekStart: DateKey;
      guardId: string;
      value: number;
      previous: number;
    }) => {
      const db = requireSupabase();
      const { error } = await db
        .from('profiles')
        .update({ default_kamut: input.value })
        .eq('id', input.guardId);
      if (error) throw new Error(error.message);

      const { error: laterError } = await db
        .from('weekly_guard_targets')
        .update({ configured_kamut: input.value })
        .eq('guard_id', input.guardId)
        .eq('configured_kamut', input.previous)
        .gt('week_start', input.weekStart)
        // Never rewrite a week that has already passed.
        .gte('week_start', guardVisibleWeekFloor());
      if (laterError) throw new Error(laterError.message);
    },
    onSuccess: () =>
      Promise.all([
        qc.invalidateQueries({ queryKey: ['managerWeek'] }),
        qc.invalidateQueries({ queryKey: managerKeys.codes }),
      ]),
  });
}

/**
 * Marks or unmarks a guard as "ללא התחייבות לכמות": permanent, not per week.
 * Shares the כמות mutation key, so "generate" waits for it the same way.
 */
export function useSetNoGuarantee() {
  const qc = useQueryClient();
  return useMutation({
    mutationKey: KAMUT_MUTATION_KEY,
    mutationFn: async (input: { guardId: string; value: boolean }) => {
      const { error } = await requireSupabase()
        .from('guard_flags')
        .upsert(
          { guard_id: input.guardId, no_minimum_guarantee: input.value },
          { onConflict: 'guard_id' },
        );
      if (error) throw new Error(error.message);
    },
    onSuccess: () => qc.invalidateQueries({ queryKey: ['managerWeek'] }),
  });
}

// ---------------------------------------------------------------------------
// Derived views
// ---------------------------------------------------------------------------

export type SubmissionState = 'none' | 'empty' | 'filled';

export interface GuardRow {
  guard: Profile;
  state: SubmissionState;
  availableDays: number;
  slotCount: number;
  /** How many days the guard opted to extend, per extended shift type. */
  twelveHourDayCount: number;
  twelveHourNightCount: number;
  /** How many marked slots the guard flagged עדיפות (strength 2). */
  preferredCount: number;
  configuredKamut: number;
  /** min(configured, availableDays, 5) -- what the solver will actually target. */
  effectiveKamut: number;
  /** True when availability, not the manager's setting, is the binding limit. */
  lowered: boolean;
  /** Free text from the guard. Context for a human; the solver never sees it. */
  notes: string | null;
  /** Guard-stated preferred shift count for the week, null = no explicit
   *  request. See effectiveKamut()/stretchTarget() in src/lib/shifts.ts. */
  requestedShifts: number | null;
  /** Falling short of the target costs nothing for this guard. */
  noGuarantee: boolean;
}

export function buildGuardRows(data: ManagerWeekData): GuardRow[] {
  const prefsByGuard = new Map<string, WishPreference[]>();
  for (const p of data.preferences) {
    const list = prefsByGuard.get(p.guard_id) ?? [];
    list.push(p);
    prefsByGuard.set(p.guard_id, list);
  }
  const subByGuard = new Map(data.submissions.map((s) => [s.guard_id, s]));
  const targetByGuard = new Map(data.targets.map((t) => [t.guard_id, t]));

  return data.guards.map((guard) => {
    const prefs = prefsByGuard.get(guard.id) ?? [];
    const sub = subByGuard.get(guard.id);
    const configured = targetByGuard.get(guard.id)?.configured_kamut ?? 0;

    // Distinct DAYS, not slots: one shift per day makes days the real bound.
    const availableDays = new Set(prefs.map((p) => p.target_date)).size;
    const requested = sub?.requested_shifts ?? null;
    const effective = effectiveKamut(configured, availableDays, requested);

    return {
      guard,
      state: !sub ? 'none' : prefs.length === 0 ? 'empty' : 'filled',
      availableDays,
      slotCount: prefs.length,
      // Derived from the preference rows now that the opt-in is per day.
      twelveHourDayCount: prefs.filter((p) => p.allows_12h && p.shift === 'morning').length,
      twelveHourNightCount: prefs.filter((p) => p.allows_12h && p.shift === 'night').length,
      preferredCount: prefs.filter((p) => p.strength === 2).length,
      configuredKamut: configured,
      effectiveKamut: effective,
      lowered: effective < configured,
      notes: sub?.notes ?? null,
      requestedShifts: requested,
      noGuarantee: data.noGuaranteeIds.includes(guard.id),
    };
  });
}

export interface CoverageCell {
  date: DateKey;
  shift: BaseShift;
  available: number;
}

/** How many guards declared themselves available for each day/shift. */
export function buildCoverage(data: ManagerWeekData, dates: DateKey[]): CoverageCell[] {
  const counts = new Map<string, number>();
  for (const p of data.preferences) {
    const k = `${p.target_date}|${p.shift}`;
    counts.set(k, (counts.get(k) ?? 0) + 1);
  }
  const shifts: BaseShift[] = ['morning', 'afternoon', 'night'];
  return dates.flatMap((date) =>
    shifts.map((shift) => ({
      date,
      shift,
      available: counts.get(`${date}|${shift}`) ?? 0,
    })),
  );
}
