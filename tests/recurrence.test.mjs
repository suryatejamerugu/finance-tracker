// Recurring schedules and occurrence logging (lib/recurrence.ts). Invented data.
import { fileURLToPath } from 'node:url';
import { dirname, resolve } from 'node:path';
import { load, harness } from './_load.mjs';

const here = dirname(fileURLToPath(import.meta.url));
const r = load(resolve(here, '../src/lib/recurrence.ts'));
const { eq, done } = harness();
const entry = (o) => ({ id: 'x', name: 'x', type: 'expense', amount: 100, accountId: null, categoryId: null, dayOfMonth: 1, icon: 'tag', color: '#000', order: 0, updatedAt: 1, deleted: false, ...o });

eq('monthly on the 31st clamps to each month end', r.occurrencesBetween(entry({ dayOfMonth: 31 }), '2027-01-01', '2027-04-30'), ['2027-01-31', '2027-02-28', '2027-03-31', '2027-04-30']);
eq('the 29th in a leap February', r.occurrencesBetween(entry({ dayOfMonth: 29 }), '2028-02-01', '2028-03-31'), ['2028-02-29', '2028-03-29']);
eq('the 30th in a non-leap February', r.occurrencesBetween(entry({ dayOfMonth: 30 }), '2026-02-01', '2026-02-28'), ['2026-02-28']);
eq('yearly on Feb 29 in leap and common years', r.occurrencesBetween(entry({ frequency: 'yearly', monthOfYear: 2, dayOfMonth: 29 }), '2027-01-01', '2029-12-31'), ['2027-02-28', '2028-02-29', '2029-02-28']);
eq('yearly crosses a year boundary', r.occurrencesBetween(entry({ frequency: 'yearly', monthOfYear: 1, dayOfMonth: 5 }), '2026-12-20', '2027-01-19'), ['2027-01-05']);
eq('weekly from an anchor', r.occurrencesBetween(entry({ frequency: 'weekly', anchorDate: '2026-12-04' }), '2026-12-10', '2026-12-31'), ['2026-12-11', '2026-12-18', '2026-12-25']);
eq('every two weeks across a year end', r.occurrencesBetween(entry({ frequency: 'biweekly', anchorDate: '2026-12-18' }), '2026-12-20', '2027-01-31'), ['2027-01-01', '2027-01-15', '2027-01-29']);
eq('nothing before the anchor date', r.occurrencesBetween(entry({ dayOfMonth: 10, anchorDate: '2027-02-15' }), '2027-01-01', '2027-03-31'), ['2027-03-10']);
eq('empty range', r.occurrencesBetween(entry({}), '2027-02-01', '2027-01-01'), []);
eq('day arithmetic over DST and leap day', [r.addDays('2028-02-28', 1), r.addDays('2026-03-07', 2), r.addDays('2026-12-31', 1)], ['2028-02-29', '2026-03-09', '2027-01-01']);

const rent = entry({ id: 'rent', dayOfMonth: 1 });
const loggedRow = { deleted: false, date: '2027-03-01', recurringId: 'rent', occurrence: '2027-03-01' };
const idx = r.indexLogged([loggedRow]);
eq('logged occurrence', r.occurrenceState(rent, '2027-03-01', idx), 'logged');
eq('next month still open', r.occurrenceState(rent, '2027-04-01', idx), 'open');
eq('a deleted logged row reopens the occurrence', r.occurrenceState(rent, '2027-03-01', r.indexLogged([{ ...loggedRow, deleted: true }])), 'open');
eq('legacy row without occurrence counts for its month (monthly)', r.occurrenceState(rent, '2027-03-01', r.indexLogged([{ deleted: false, date: '2027-03-04', recurringId: 'rent' }])), 'logged');
eq('skipped occurrence', r.occurrenceState({ ...rent, skipped: ['2027-03-01'] }, '2027-03-01', r.indexLogged([])), 'skipped');
eq('same occurrence, same row id', r.occurrenceRowId('rent', '2027-03-01'), r.occurrenceRowId('rent', '2027-03-01'));

const open = r.openOccurrences([rent, entry({ id: 'gym', dayOfMonth: 20, order: 1 }), entry({ id: 'gone', deleted: true })], [loggedRow], '2027-03-10', '2027-04-09');
eq('open occurrences: logged and deleted entries excluded, overdue flagged', open.map((o) => [o.entry.id, o.dueDate, o.status]), [
  ['gym', '2027-03-20', 'upcoming'],
  ['rent', '2027-04-01', 'upcoming'],
]);
eq('overdue this month', r.openOccurrences([rent], [], '2027-03-10', '2027-03-31').map((o) => o.status), ['overdue']);
eq('no backlog from earlier months', r.openOccurrences([rent], [], '2027-03-10', '2027-03-31').length, 1);
eq('schedule text', [r.describeSchedule(entry({ dayOfMonth: 22 })), r.describeSchedule(entry({ frequency: 'yearly', monthOfYear: 3, dayOfMonth: 3 }))], ['Monthly on the 22nd', 'Yearly on Mar 3']);

process.exitCode = done();
