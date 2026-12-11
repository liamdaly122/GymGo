/**
 * A lift stuck for three sessions: build a plan, log its first lift at the
 * same numbers three sessions running, and the fourth says it is stuck and
 * offers a way out, in the plan line and in the numbers Done logs. Two
 * sessions in, it still asks for one more rep.
 *
 * Logged through the interface rather than seeded, so the whole path is
 * proved: the session's sets, Finish, the history query and the engine.
 * Display type is upper-cased by CSS, so text is read with textContent.
 */
import { launchChromium } from './browser.mjs';

const BASE = process.env.BASE_URL ?? 'http://127.0.0.1:5185/';
const b = await launchChromium();
const c = await b.newContext({ viewport: { width: 390, height: 844 }, deviceScaleFactor: 2 });
const p = await c.newPage();
const errs = [];
p.on('pageerror', e => errs.push('pageerror: ' + e.message));
p.on('console', m => { if (m.type()==='error' && !/Failed to load resource/i.test(m.text())) errs.push('console: '+m.text()); });
const step = async (l, fn) => { try { await fn(); console.log('  ok   '+l); } catch(e) { console.log('  FAIL '+l+': '+e.message); throw e; } };

/** Reads every live row of an object store in the page's own database. */
const rows = (store) => p.evaluate(async (name) => {
  const open = indexedDB.open('gymgo');
  const db = await new Promise((res, rej) => { open.onsuccess = () => res(open.result); open.onerror = () => rej(open.error); });
  const r = db.transaction(name).objectStore(name).getAll();
  const all = await new Promise((res, rej) => { r.onsuccess = () => res(r.result); r.onerror = () => rej(r.error); });
  return all.filter((row) => row.deleted_at === null);
}, store);

/** The plan line under the set in hand: its chip and its full reason. */
const planLine = async () => {
  const line = p.locator('.b-plan').filter({ has: p.locator('.plan-reason') }).first();
  await line.waitFor({ timeout: 15000 });
  return {
    chip: ((await line.locator('.chip').first().textContent()) ?? '').trim(),
    reason: ((await line.locator('.plan-reason').textContent()) ?? '').trim(),
  };
};

/** The first lift's pill on the station strip: its name and how many sets it has. */
const firstLift = async () => {
  const pill = p.getByRole('button', { name: /, \d+ of \d+ sets done$/ }).first();
  await pill.waitFor({ timeout: 20000 });
  const [, name, total] = /^(.*), \d+ of (\d+) sets done$/.exec(await pill.getAttribute('aria-label'));
  return { name, total: Number(total) };
};

/** Logs every set of the first lift at the numbers given, then finishes the session. */
const logFirstLift = async (weight, reps) => {
  const { total } = await firstLift();
  for (let i = 1; i <= total; i++) {
    await p.getByLabel(`Set ${i} weight in kilograms`).fill(String(weight));
    await p.getByLabel(`Set ${i} repetitions`).fill(String(reps));
    await p.getByLabel(new RegExp(`Mark set ${i} done`)).click();
    await p.waitForTimeout(250);
    const skip = p.getByRole('button', { name: 'Skip rest' });
    if (await skip.count()) await skip.click();
    await p.waitForTimeout(150);
  }
  await p.getByRole('button', { name: 'Finish', exact: true }).click();
  await p.getByRole('button', { name: 'Finish and save' }).click();
  await p.waitForTimeout(900);
  return total;
};

let routineId = '';
const startAgain = async () => {
  await p.goto(`${BASE}#/routines/${routineId}`, { waitUntil: 'networkidle' });
  await p.getByRole('button', { name: /^Start / }).click();
  await p.getByLabel('Set 1 weight in kilograms').first().waitFor({ timeout: 20000 });
  await p.waitForTimeout(600);
};

await p.goto(BASE, { waitUntil: 'networkidle' });
await step('app loads', async () => { await p.getByRole('heading', { name: 'Today' }).waitFor({ timeout: 40000 }); });

await step('build a 3-day plan', async () => {
  await p.getByRole('link', { name: 'Plan', exact: true }).click();
  await p.getByRole('button', { name: 'Build a new plan' }).click();
  await p.getByRole('link', { name: /Build muscle/ }).click();
  await p.getByRole('button', { name: '3', exact: true }).click();
  await p.waitForTimeout(600);
  await p.getByRole('link', { name: /Push \/ Pull \/ Legs/ }).click();
  await p.getByRole('button', { name: /Use this plan/ }).waitFor({ timeout: 20000 });
  await p.getByRole('button', { name: /Use this plan/ }).click();
  await p.getByRole('heading', { name: 'Plan', exact: true }).waitFor({ timeout: 20000 });
  await p.waitForTimeout(800);
});

let lift = '';
await step('session 1: the first lift at 100kg × 8 on every set', async () => {
  await p.getByRole('link', { name: 'Today', exact: true }).click();
  await p.getByRole('region', { name: 'Next session' }).getByRole('button', { name: /^Start/ }).click();
  await p.getByLabel('Set 1 weight in kilograms').first().waitFor({ timeout: 20000 });
  lift = (await firstLift()).name;
  const live = (await rows('workouts')).filter((w) => w.finished_at === null);
  routineId = live.at(-1)?.routine_id ?? '';
  if (!routineId) throw new Error('the session did not come from a routine');
  await logFirstLift(100, 8);
});

await step('session 2 asks for one more rep, and gets 8 again', async () => {
  await startAgain();
  const line = await planLine();
  if (line.reason !== 'Last time 100kg × 8. Go for 9.') throw new Error(`after one session: ${JSON.stringify(line)}`);
  await logFirstLift(100, 8);
});

await step('two sessions is not a stall: session 3 still asks for one more rep', async () => {
  await startAgain();
  const line = await planLine();
  if (/stuck/i.test(line.reason) || line.reason !== 'Last time 100kg × 8. Go for 9.') {
    throw new Error(`after two sessions: ${JSON.stringify(line)}`);
  }
  if (line.chip !== 'More reps') throw new Error(`expected "More reps", saw ${line.chip}`);
  await logFirstLift(100, 8);
});

await step('session 4 says the lift is stuck and offers a reset', async () => {
  await startAgain();
  if ((await firstLift()).name !== lift) throw new Error(`the session should open on ${lift}`);
  const line = await planLine();
  if (line.chip !== 'Reset') throw new Error(`expected the "Reset" chip, saw ${line.chip}`);
  const expected = 'Stuck at 100kg × 8 for 3 sessions. Reset to 90kg × 8 and build back up, or swap it.';
  if (line.reason !== expected) throw new Error(`expected "${expected}", saw "${line.reason}"`);

  // The way out is in the numbers, so taking it is the one tap that logs it.
  const weight = await p.getByLabel('Set 1 weight in kilograms').getAttribute('placeholder');
  const reps = await p.getByLabel('Set 1 repetitions').getAttribute('placeholder');
  if (weight !== '90' || reps !== '8') throw new Error(`expected 90 × 8 in the fields, saw ${weight} × ${reps}`);

  // The full reason is a tap away; the line is one line until then.
  await p.screenshot({ path: 'e2e/shot-stall-line.png' });
  const reason = p.locator('.plan-reason').first();
  if ((await reason.getAttribute('aria-expanded')) !== 'false') throw new Error('the reason should start clamped');
  await reason.click();
  if ((await reason.getAttribute('aria-expanded')) !== 'true') throw new Error('a tap should open the reason');
});
await p.screenshot({ path: 'e2e/shot-stall.png' });

await step('Done logs the reset as shown', async () => {
  await p.getByLabel(/Mark set 1 done/).click();
  await p.waitForTimeout(600);
  const workout = (await rows('workouts')).find((w) => w.finished_at === null);
  const first = (await rows('workout_exercises')).filter((we) => we.workout_id === workout.id).sort((a, b) => a.position - b.position)[0];
  const done = (await rows('sets')).filter((set) => set.workout_exercise_id === first.id && set.completed);
  if (done.length !== 1 || done[0].weight_kg !== 90 || done[0].reps !== 8) {
    throw new Error(`Done should have logged 90kg × 8, logged ${JSON.stringify(done.map((set) => [set.weight_kg, set.reps]))}`);
  }
});

console.log(errs.length ? '\nBrowser errors:\n' + errs.join('\n') : '\nNo browser errors.');
await b.close();
process.exit(errs.length ? 1 : 0);
