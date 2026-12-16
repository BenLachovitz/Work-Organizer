/**
 * Fixtures for reconcileWeek() (src/lib/workLogReconcile.ts). No Supabase
 * dependency -- rows in, plan out.
 *
 *   node --experimental-strip-types src/lib/workLogReconcile.test.mjs
 */
const { reconcileWeek } = await import('./workLogReconcile.ts');

const SUN = '2026-11-01';
const MON = '2026-11-02';

const shift = (id, date = SUN, type = 'morning') => ({
  id,
  target_date: date,
  shift: type,
  scheduled_start: `${date}T04:45:00.000Z`,
  scheduled_end: `${date}T12:45:00.000Z`,
});

const row = (id, link, over = {}) => ({
  id,
  source_assignment_id: link,
  source: 'roster',
  target_date: SUN,
  shift: 'morning',
  // the format Postgres hands back, deliberately not toISOString()'s
  scheduled_start: `${over.target_date ?? SUN}T04:45:00+00:00`,
  scheduled_end: `${over.target_date ?? SUN}T12:45:00+00:00`,
  created_at: '2026-10-30T10:00:00+00:00',
  deleted_at: null,
  ...over,
});

const DELETED = { deleted_at: '2026-11-03T10:00:00+00:00' };
const AFTER_DELETE = { created_at: '2026-11-04T10:00:00+00:00' };
const EDITED = { source: 'edited' };
const MANUAL = { source: 'manual' };

let failures = 0;
function check(name, roster, logged, expected) {
  const actual = reconcileWeek(roster, logged);
  const want = { insert: [], update: [], remove: [], ...expected };
  if (JSON.stringify(actual) === JSON.stringify(want)) {
    console.log(`  \x1b[32mok\x1b[0m   ${name}`);
  } else {
    failures++;
    console.log(`  \x1b[31mFAIL\x1b[0m ${name}`);
    console.log(`       expected ${JSON.stringify(want)}`);
    console.log(`       actual   ${JSON.stringify(actual)}`);
  }
}

console.log('reconcileWeek');
check('first seed inserts the shift', [shift('a1')], [], { insert: [shift('a1')] });
check('already in sync is a no-op', [shift('a1')], [row('r1', 'a1')], {});
check('roster edited, link nulled: relink, no duplicate', [shift('a2')], [row('r1', null)], {
  update: [{ id: 'r1', source_assignment_id: 'a2' }],
});
check('new version published, link stale: relink', [shift('b1')], [row('r1', 'a1')], {
  update: [{ id: 'r1', source_assignment_id: 'b1' }],
});
check('deleted shift + roster edit: stays deleted', [shift('a2')], [row('r1', null, DELETED)], {
  update: [{ id: 'r1', source_assignment_id: 'a2' }],
});
check('deleted shift already resurrected: the copy is removed', [shift('a2')],
  [row('r2', 'a2', AFTER_DELETE), row('r1', null, DELETED)],
  { update: [{ id: 'r1', source_assignment_id: 'a2' }], remove: ['r2'] });
check('untouched shift taken off the guard is removed', [], [row('r1', null)], { remove: ['r1'] });
check('edited shift taken off the guard is removed', [], [row('r1', null, EDITED)], { remove: ['r1'] });
check('tombstone of a shift taken off stays', [], [row('r1', null, DELETED)], {});
check('shift type changed: old row out, new row in', [shift('a2', SUN, 'night')], [row('r1', null)], {
  insert: [shift('a2', SUN, 'night')], remove: ['r1'],
});
check('same shift type on another day does not match', [shift('a2', MON)], [row('r1', null)], {
  insert: [shift('a2', MON)], remove: ['r1'],
});
check('existing duplicates heal to one row', [shift('a3')],
  [row('r1', null), row('r2', null), row('r3', 'a3')], { remove: ['r1', 'r2'] });
check('edited orphan beats the re-seeded copy', [shift('a2')],
  [row('r2', 'a2'), row('r1', null, EDITED)],
  { update: [{ id: 'r1', source_assignment_id: 'a2' }], remove: ['r2'] });
check('guard deleted the old copy of a visible duplicate: the other stays', [shift('a2')],
  [row('r1', null, DELETED), row('r2', 'a2')], {});
check('guard deleted the linked copy of a visible duplicate: the other stays and takes the link', [shift('a2')],
  [row('r1', null), row('r2', 'a2', DELETED)],
  { update: [{ id: 'r1', source_assignment_id: 'a2' }], remove: ['r2'] });
check('guard deleted every copy: stays deleted', [shift('a2')],
  [row('r1', null, DELETED), row('r2', 'a2', DELETED)], {});
check('hours typed into a resurrected copy survive', [shift('a2')],
  [row('r1', null, DELETED), row('r2', 'a2', { ...EDITED, ...AFTER_DELETE })], {});
check('manual rows are never touched', [], [row('m1', null, MANUAL), row('m2', null, { ...MANUAL, shift: null })], {});
check('manual row does not stand in for a roster shift', [shift('a1')], [row('m1', null, MANUAL)], {
  insert: [shift('a1')],
});
check('untouched row gets a corrected window', [{ ...shift('a1'), scheduled_end: `${SUN}T11:45:00.000Z` }],
  [row('r1', 'a1')],
  { update: [{ id: 'r1', window: { scheduled_start: `${SUN}T04:45:00.000Z`, scheduled_end: `${SUN}T11:45:00.000Z` } }] });
check('edited row keeps its own times', [{ ...shift('a1'), scheduled_end: `${SUN}T11:45:00.000Z` }],
  [row('r1', 'a1', EDITED)], {});
check('two identical assignments keep two rows', [shift('a1'), shift('a2')],
  [row('r1', 'a1'), row('r2', null)], { update: [{ id: 'r2', source_assignment_id: 'a2' }] });

console.log(failures === 0 ? '\nall passed' : `\n${failures} failed`);
process.exit(failures === 0 ? 0 : 1);
