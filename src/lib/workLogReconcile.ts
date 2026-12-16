/**
 * Decides how one guard's work-log rows for one roster week must change to
 * match that week's published roster. Pure, no Supabase import, so it is
 * unit-testable (workLogReconcile.test.mjs).
 *
 * A row belongs to a shift by (target_date, shift), NOT by
 * source_assignment_id. Assignment ids are not stable: save_run_assignments
 * deletes and re-inserts every assignment of a run on any edit, and another
 * published version of the week has ids of its own. Matching on the id alone
 * re-seeded every shift after either one -- duplicates, and deleted shifts
 * coming back. The id is only kept up to date as the current link.
 */
import type { DateKey } from './dates';
import type { ShiftType } from './shifts';
import type { WorkLogSource } from '../types/database';

export interface RosterShift {
  id: string;
  target_date: DateKey;
  shift: ShiftType;
  scheduled_start: string;
  scheduled_end: string;
}

export interface LoggedShift {
  id: string;
  source_assignment_id: string | null;
  source: WorkLogSource;
  target_date: DateKey;
  shift: ShiftType | null;
  scheduled_start: string | null;
  scheduled_end: string | null;
  created_at: string;
  deleted_at: string | null;
}

export interface WorkLogUpdate {
  id: string;
  source_assignment_id?: string;
  /** Only ever set for an untouched 'roster' row, whose actual_* follows it. */
  window?: { scheduled_start: string; scheduled_end: string };
}

export interface WorkLogPlan {
  insert: RosterShift[];
  update: WorkLogUpdate[];
  /** Ids of rows to hard-delete. */
  remove: string[];
}

/** Which row wins when several represent the same shift: hours the guard
 *  typed, then the guard's delete (a plain seed next to it is what re-seeding
 *  brought back), then a plain seed. */
function rank(row: LoggedShift): number {
  if (row.deleted_at == null) return row.source === 'edited' ? 0 : 2;
  return 1;
}

/** Was this delete only the guard cleaning up a duplicate? True when another,
 *  still-live row for the same shift already existed at the moment of the
 *  delete -- they saw it twice and removed one, so the shift itself stands. */
function deletedADuplicate(row: LoggedShift, sameShift: readonly LoggedShift[]): boolean {
  if (row.deleted_at == null) return false;
  const deletedAt = new Date(row.deleted_at).getTime();
  return sameShift.some((o) => o.deleted_at == null && new Date(o.created_at).getTime() < deletedAt);
}

/** Postgres returns "+00:00" where toISOString() writes "Z". */
function sameInstant(a: string | null, b: string): boolean {
  return a != null && new Date(a).getTime() === new Date(b).getTime();
}

/**
 * @param roster  this guard's assignments in the week's PUBLISHED run
 * @param logged  all of this guard's work-log rows dated in that week,
 *                soft-deleted ones included
 */
export function reconcileWeek(
  roster: readonly RosterShift[],
  logged: readonly LoggedShift[],
): WorkLogPlan {
  const plan: WorkLogPlan = { insert: [], update: [], remove: [] };

  const keyOf = (x: { target_date: DateKey; shift: ShiftType | null }) => `${x.target_date}|${x.shift}`;
  const groups = new Map<string, RosterShift[]>();
  const keyOfAssignment = new Map<string, string>();
  for (const a of roster) {
    const key = keyOf(a);
    keyOfAssignment.set(a.id, key);
    const group = groups.get(key);
    if (group) group.push(a);
    else groups.set(key, [a]);
  }

  const candidates = new Map<string, LoggedShift[]>();
  for (const row of logged) {
    // A guard's own manual rows are outside the roster's reach entirely.
    if (row.source === 'manual') continue;
    const linkedKey = row.source_assignment_id ? keyOfAssignment.get(row.source_assignment_id) : undefined;
    const key = linkedKey ?? keyOf(row);
    if (!groups.has(key)) {
      // The shift is no longer this guard's. A tombstone stays, so the shift
      // stays deleted if it is ever given back.
      if (row.deleted_at == null && row.shift != null) plan.remove.push(row.id);
      continue;
    }
    const list = candidates.get(key);
    if (list) list.push(row);
    else candidates.set(key, [row]);
  }

  for (const [key, assignments] of groups) {
    const ids = new Set(assignments.map((a) => a.id));
    const isLinked = (r: LoggedShift) => r.source_assignment_id != null && ids.has(r.source_assignment_id);
    const all = candidates.get(key) ?? [];
    // With two assignments of the same shift, two rows are not duplicates.
    const cleanups = new Set(assignments.length === 1 ? all.filter((r) => deletedADuplicate(r, all)) : []);
    const rows = all
      .filter((r) => !cleanups.has(r))
      .sort((a, b) => rank(a) - rank(b) || Number(isLinked(b)) - Number(isLinked(a)));
    const winners = rows.slice(0, assignments.length);
    // A losing tombstone is harmless unless it holds an id a winner needs.
    for (const loser of [...cleanups, ...rows.slice(assignments.length)]) {
      if (loser.deleted_at == null || isLinked(loser)) plan.remove.push(loser.id);
    }

    // Winners already holding one of these ids keep it; the rest take what's left.
    const free = new Map(assignments.map((a) => [a.id, a]));
    const paired: [LoggedShift, RosterShift][] = [];
    const unpaired: LoggedShift[] = [];
    for (const row of winners) {
      const own = row.source_assignment_id ? free.get(row.source_assignment_id) : undefined;
      if (own) {
        free.delete(own.id);
        paired.push([row, own]);
      } else {
        unpaired.push(row);
      }
    }
    const remaining = [...free.values()];
    for (const row of unpaired) paired.push([row, remaining.shift()!]);
    plan.insert.push(...remaining);

    for (const [row, a] of paired) {
      const update: WorkLogUpdate = { id: row.id };
      if (row.source_assignment_id !== a.id) update.source_assignment_id = a.id;
      if (
        row.source === 'roster' &&
        row.deleted_at == null &&
        !(sameInstant(row.scheduled_start, a.scheduled_start) && sameInstant(row.scheduled_end, a.scheduled_end))
      ) {
        update.window = { scheduled_start: a.scheduled_start, scheduled_end: a.scheduled_end };
      }
      if (update.source_assignment_id || update.window) plan.update.push(update);
    }
  }

  return plan;
}
