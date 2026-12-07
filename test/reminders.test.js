import { test } from 'node:test';
import assert from 'node:assert/strict';
import { setup, user } from './helpers.js';
import { parseReminder, timezoneOffsetMinutes } from '../src/core/reminderParser.js';
import { createScheduler } from '../src/core/scheduler.js';

const now = new Date('2026-12-07T10:00:00Z'); // 3:30 PM in India
const opts = { now, timezone: 'Asia/Kolkata' };

test('timezone offset for India is +5:30', () => {
  assert.equal(timezoneOffsetMinutes('Asia/Kolkata', now), 330);
  assert.equal(timezoneOffsetMinutes('UTC', now), 0);
});

test('parses common reminder formats', () => {
  let r = parseReminder('tomorrow 9am pay fees', opts);
  assert.equal(r.text, 'pay fees');
  assert.equal(r.remindAt.toISOString(), '2026-12-08T03:30:00.000Z');

  r = parseReminder('in 10 minutes drink water', opts);
  assert.equal(r.text, 'drink water');
  assert.equal(r.remindAt.toISOString(), '2026-12-07T10:10:00.000Z');

  r = parseReminder('submit assignment on 15 Dec at 6pm', opts);
  assert.equal(r.text, 'submit assignment');
  assert.equal(r.remindAt.toISOString(), '2026-12-15T12:30:00.000Z');

  r = parseReminder('9am call mom', opts); // 9am today has passed, so tomorrow
  assert.equal(r.remindAt.toISOString(), '2026-12-08T03:30:00.000Z');
});

test('rejects bad reminders', () => {
  assert.equal(parseReminder('', opts).error, 'empty');
  assert.equal(parseReminder('pay fees', opts).error, 'no_time');
  assert.equal(parseReminder('tomorrow 9am', opts).error, 'no_text');
});

test('add, list and delete reminders', async () => {
  const { core } = setup({ now: () => now });
  assert.match((await core.addReminder(user, 'tomorrow 9am pay fees'))[0].text, /Reminder set for 8 Dec 2026, 9:00 am: pay fees/);
  await core.addReminder(user, 'in 1 hour stretch');
  const list = (await core.listReminders(user))[0].text;
  assert.match(list, /1\. .*stretch/);
  assert.match(list, /2\. .*pay fees/);
  assert.match((await core.deleteReminder(user, '1'))[0].text, /Deleted reminder: stretch/);
  assert.match((await core.deleteReminder(user, '5'))[0].text, /no reminder number 5/);
  assert.doesNotMatch((await core.listReminders(user))[0].text, /stretch/);
});

test('max pending reminders is enforced', async () => {
  const { core } = setup({ now: () => now });
  for (let i = 1; i <= 3; i += 1) await core.addReminder(user, `in ${i} hours task ${i}`);
  assert.match((await core.addReminder(user, 'in 5 hours one more'))[0].text, /already have 3/);
});

test('scheduler sends due reminders once and retries failures', async () => {
  let clock = now;
  const { core, store } = setup({ now: () => clock });
  await core.addReminder(user, 'in 10 minutes drink water');

  const sent = [];
  let fail = true;
  const senders = { telegram: async (chatId, text) => { if (fail) throw new Error('network'); sent.push([chatId, text]); } };
  const scheduler = createScheduler({ store, senders, now: () => clock, logger: { error() {} } });

  await scheduler.tick();
  assert.equal(sent.length, 0, 'not due yet');

  clock = new Date(now.getTime() + 11 * 60_000);
  await scheduler.tick();
  assert.equal(sent.length, 0, 'first attempt failed');

  fail = false;
  await scheduler.tick();
  assert.deepEqual(sent, [['42', '⏰ Reminder: drink water']]);

  await scheduler.tick();
  assert.equal(sent.length, 1, 'never sent twice');
  assert.equal((await store.reminders.listPending('telegram:42')).length, 0);
});

test('words that look like timezones are kept as part of the reminder', async () => {
  const at = new Date('2026-12-07T10:45:00Z'); // 4:15 PM in India
  const o = { now: at, timezone: 'Asia/Kolkata' };
  const { timezoneDetectionDisabled } = await import('../src/core/reminderParser.js');
  assert.ok(timezoneDetectionDisabled);

  let r = parseReminder('today 4:16pm eat snacks', o);
  assert.equal(r.text, 'eat snacks');
  assert.equal(r.remindAt.toISOString(), '2026-12-07T10:46:00.000Z');

  r = parseReminder('tomorrow 9am est taxes', o);
  assert.equal(r.text, 'est taxes');
  assert.equal(r.remindAt.toISOString(), '2026-12-08T03:30:00.000Z');

  r = parseReminder('today 5pm ist meeting', o);
  assert.equal(r.remindAt.toISOString(), '2026-12-07T11:30:00.000Z');
});

test('12-hour times with minutes are read in the bot timezone', () => {
  const at = new Date('2026-12-07T10:45:00Z');
  const r = parseReminder('6:30 pm call dad', { now: at, timezone: 'Asia/Kolkata' });
  assert.equal(r.text, 'call dad');
  assert.equal(r.remindAt.toISOString(), '2026-12-07T13:00:00.000Z');
});
