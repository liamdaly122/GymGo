/**
 * Holiday mode: going away pauses the block. Set ahead on Plan, a holiday
 * moves the sessions it would have held to after it, Today says so instead
 * of offering a session, the calendar marks the days away, and coming home
 * early puts everything back. It stays on this phone across a reload.
 */
import { launchChromium } from './browser.mjs';

const BASE = process.env.BASE_URL ?? 'http://127.0.0.1:5185/';
const b = await launchChromium();
const c = await b.newContext({ viewport: { width: 390, height: 844 } });
const p = await c.newPage();
const errs = [];
p.on('pageerror', (e) => errs.push('pageerror: ' + e.message));
p.on('console', (m) => {
  if (m.type() !== 'error') return;
  if (/Failed to load resource/i.test(m.text())) return;
  errs.push('console: ' + m.text());
});
const step = async (l, fn) => { try { await fn(); console.log('  ok   ' + l); } catch (e) { console.log('  FAIL ' + l + ': ' + e.message); throw e; } };

/** A local day, YYYY-MM-DD, `days` from today. */
const day = (days) => p.evaluate((offset) => {
  const date = new Date();
  date.setDate(date.getDate() + offset);
  return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, '0')}-${String(date.getDate()).padStart(2, '0')}`;
}, days);

const holidaySection = () => p.getByRole('region', { name: 'Holiday' });
const setHoliday = async (from, to) => {
  await p.goto(BASE + '#/plan', { waitUntil: 'networkidle' });
  const change = holidaySection().getByRole('button', { name: 'Change dates' });
  await ((await change.count()) ? change : holidaySection().getByRole('button', { name: 'Going away?' })).click();
  const sheet = p.getByRole('dialog', { name: 'Going away' });
  await sheet.getByLabel('First day away').fill(from);
  await sheet.getByLabel('Last day away').fill(to);
  await sheet.getByRole('button', { name: 'Save holiday' }).click();
  await sheet.waitFor({ state: 'detached' });
};

await p.goto(BASE, { waitUntil: 'networkidle' });
await step('app loads', async () => { await p.getByRole('heading', { name: 'Today' }).waitFor({ timeout: 40000 }); });

await step('build a plan', async () => {
  await p.goto(BASE + '#/plan/new/build_muscle', { waitUntil: 'networkidle' });
  await p.waitForTimeout(700);
  const href = await p.locator('a[href*="/plan/new/build_muscle/"]').first().getAttribute('href');
  await p.goto(BASE + href.replace(/^#?\/?/, '#/').replace('##', '#'), { waitUntil: 'networkidle' });
  await p.getByRole('button', { name: /Use this plan/i }).click();
  await p.waitForTimeout(1500);
});

let before = '';
await step('Plan offers to go away, and says what it does', async () => {
  await p.goto(BASE + '#/plan', { waitUntil: 'networkidle' });
  before = await p.getByRole('region', { name: 'This block' }).locator('.t-meta').first().textContent();
  await holidaySection().getByRole('button', { name: 'Going away?' }).click();
  const sheet = p.getByRole('dialog', { name: 'Going away' });
  if (!/nothing piles up/i.test(await sheet.textContent())) throw new Error('the sheet should say what a holiday does');
  await sheet.getByRole('button', { name: 'Cancel' }).click();
});

const away = { from: '', to: '' };
await step('a week away from today pauses the block, and it ends a week later', async () => {
  away.from = await day(0);
  away.to = await day(6);
  await setHoliday(away.from, away.to);
  const panel = await holidaySection().textContent();
  if (!/On holiday until/.test(panel)) throw new Error(`Plan should say the holiday is on: ${panel}`);
  const after = await p.getByRole('region', { name: 'This block' }).locator('.t-meta').first().textContent();
  if (after === before) throw new Error(`the block's end should move: still "${after}"`);
});

await step('Today says so, offers no session to start, and the calendar marks the days away', async () => {
  await p.goto(BASE + '#/', { waitUntil: 'networkidle' });
  const hero = p.getByRole('region', { name: 'On holiday' });
  await hero.waitFor({ timeout: 5000 });
  if (await p.getByRole('region', { name: 'Next session' }).count()) throw new Error('Today should not offer the next session');
  if (await hero.getByRole('button', { name: /^Start/ }).count()) throw new Error('nothing starts the paused block');
  const kicker = (await hero.locator('.kicker').textContent()).trim();
  if (!/^Back /.test(kicker)) throw new Error(`the hero should say when you are back: ${kicker}`);
  const todayCell = p.getByRole('region', { name: 'Calendar' }).locator('button[aria-current="date"]');
  const label = await todayCell.getAttribute('aria-label');
  if (!/, away$/.test(label)) throw new Error(`today on the calendar should read away: ${label}`);
});

await step('it stays on this phone across a reload', async () => {
  await p.reload({ waitUntil: 'networkidle' });
  await p.getByRole('region', { name: 'On holiday' }).waitFor({ timeout: 5000 });
});

await step('coming home early puts the session back on Today', async () => {
  await p.getByRole('region', { name: 'On holiday' }).getByRole('button', { name: 'End holiday early' }).click();
  await p.getByRole('region', { name: 'Next session' }).waitFor({ timeout: 5000 });
  await p.goto(BASE + '#/plan', { waitUntil: 'networkidle' });
  await holidaySection().getByRole('button', { name: 'Going away?' }).waitFor({ timeout: 5000 });
});

await step('one planned ahead shows its dates, and can be taken away', async () => {
  await setHoliday(await day(10), await day(16));
  const panel = await holidaySection().textContent();
  if (!/^.*Away /.test(panel)) throw new Error(`Plan should show the dates ahead: ${panel}`);
  await p.goto(BASE + '#/', { waitUntil: 'networkidle' });
  await p.getByRole('region', { name: 'Next session' }).waitFor({ timeout: 5000 });
  await p.goto(BASE + '#/plan', { waitUntil: 'networkidle' });
  await holidaySection().getByRole('button', { name: 'Remove holiday' }).click();
  await holidaySection().getByRole('button', { name: 'Going away?' }).waitFor({ timeout: 5000 });
});

await step('no page errors', async () => {
  if (errs.length) throw new Error(errs.join('\n'));
});

await b.close();
