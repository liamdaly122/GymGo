/**
 * The drawn figure: every row of the exercise library shows its lift being
 * performed, a lift's own screen leads with it and can pause it, the steps
 * are a tap away, and none of it moves for someone who asked for less motion.
 *
 * Display type is upper-cased by CSS and innerText sees the capitals, so text
 * checks match without case or read accessible names.
 */
import { launchChromium } from './browser.mjs';

const BASE = process.env.BASE_URL ?? 'http://127.0.0.1:5185/';
const b = await launchChromium();
const errs = [];
const open = async (options = {}) => {
  const c = await b.newContext({ viewport: { width: 390, height: 844 }, deviceScaleFactor: 2, ...options });
  const p = await c.newPage();
  p.on('pageerror', e => errs.push('pageerror: ' + e.message));
  p.on('console', m => { if (m.type()==='error' && !/Failed to load resource|navigator\.vibrate/i.test(m.text())) errs.push('console: '+m.text()); });
  return p;
};
const step = async (l, fn) => { try { await fn(); console.log('  ok   '+l); } catch(e) { console.log('  FAIL '+l+': '+e.message); throw e; } };

/** Where the figure in a row or on a stage has its limbs right now. */
const snapshot = (p, selector) => p.evaluate((sel) => {
  const svg = document.querySelector(sel);
  if (!svg) return null;
  return [...svg.children].map((el) => ['x1', 'y1', 'x2', 'y2', 'cx', 'cy'].map((a) => el.getAttribute(a) ?? '').join(',')).join('|');
}, selector);

const p = await open();
await p.goto(BASE, { waitUntil: 'networkidle' });
await step('app loads', async () => { await p.getByRole('heading', { name: 'Today' }).waitFor({ timeout: 40000 }); });

await step('a new install reaches the library from Progress, before any workout', async () => {
  await p.goto(BASE + '#/progress/lifts', { waitUntil: 'networkidle' });
  await p.getByText('Nothing to show yet.').waitFor({ timeout: 10000 });
  await p.getByRole('link', { name: 'All exercises' }).click();
  await p.getByRole('heading', { name: 'Exercises' }).waitFor({ timeout: 10000 });
});

await step('every row of the library has a figure, and only those near the screen are drawn', async () => {
  await p.getByRole('link', { name: /Barbell Squat/ }).first().waitFor({ state: 'attached', timeout: 20000 });
  const counts = await p.evaluate(() => ({
    rows: document.querySelectorAll('.ex-row').length,
    tiles: document.querySelectorAll('.ex-row .fig').length,
    drawn: document.querySelectorAll('.ex-row .fig svg').length,
  }));
  if (counts.rows < 600) throw new Error(`expected the whole library, saw ${counts.rows} rows`);
  if (counts.tiles !== counts.rows) throw new Error(`${counts.rows} rows but ${counts.tiles} figures`);
  if (counts.drawn === 0 || counts.drawn > 40) throw new Error(`${counts.drawn} figures drawn for one screenful`);
});

await step('the figures in view are moving', async () => {
  const first = '.ex-row .fig svg';
  const before = await snapshot(p, first);
  await p.waitForTimeout(700);
  const after = await snapshot(p, first);
  if (!before || before === after) throw new Error('the first figure did not move in 700ms');
});

await step('the art names no colour of its own', async () => {
  const painted = await p.evaluate(() =>
    [...document.querySelectorAll('.fig svg *')].filter((el) => el.hasAttribute('fill') || el.hasAttribute('stroke') || el.hasAttribute('style')).length);
  if (painted !== 0) throw new Error(`${painted} shapes carry their own colour`);
});

await step('a search narrows the list and its figures follow', async () => {
  await p.getByLabel('Search exercises').fill('hammer curl');
  await p.getByRole('link', { name: /Alternate Hammer Curl/ }).waitFor({ timeout: 10000 });
  const rows = await p.locator('.ex-row').count();
  if (rows === 0 || rows > 12) throw new Error(`expected a few hammer curls, saw ${rows}`);
  await p.waitForFunction(() => document.querySelectorAll('.ex-row .fig svg').length === document.querySelectorAll('.ex-row').length, null, { timeout: 5000 });
});

await step("a lift's screen leads with it performed, and says what it works", async () => {
  await p.getByLabel('Search exercises').fill('barbell squat');
  await p.getByRole('link', { name: /^Barbell Squat/ }).first().click();
  const demo = p.getByRole('region', { name: 'How it moves' });
  await demo.waitFor({ timeout: 10000 });
  await demo.getByText(/quadriceps/i).first().waitFor();
  const lit = await p.evaluate(() => document.querySelectorAll('.demo-stage .fig svg .hot').length);
  if (lit === 0) throw new Error('no part of the figure is lit for the working muscle');
});

await step('the figure is a button that pauses it and starts it again', async () => {
  const stage = '.demo-stage .fig svg';
  const pause = p.getByRole('button', { name: 'Pause the demonstration' });
  if ((await pause.getAttribute('aria-pressed')) !== 'false') throw new Error('it should open playing');
  const a = await snapshot(p, stage);
  await p.waitForTimeout(600);
  const moved = await snapshot(p, stage);
  if (a === moved) throw new Error('the demonstration is not moving');
  await pause.click();
  if ((await pause.getAttribute('aria-pressed')) !== 'true') throw new Error('pausing should set aria-pressed');
  await p.waitForTimeout(150);
  const held = await snapshot(p, stage);
  await p.waitForTimeout(600);
  if (held !== (await snapshot(p, stage))) throw new Error('the demonstration moved while paused');
  await pause.click();
  await p.waitForTimeout(600);
  if (held === (await snapshot(p, stage))) throw new Error('the demonstration did not start again');
});

await step('the steps are folded away, and open on a tap', async () => {
  const steps = p.getByRole('region', { name: 'How it moves' }).locator('ol.steps li');
  await p.getByText('How to do it').waitFor({ timeout: 10000 });
  if (await steps.first().isVisible()) throw new Error('the steps should start folded');
  await p.getByText('How to do it').click();
  await steps.first().waitFor({ state: 'visible', timeout: 5000 });
  if ((await steps.count()) < 3) throw new Error(`expected several steps, saw ${await steps.count()}`);
});

await step('the lift screen no longer links out to the network', async () => {
  const external = await p.locator('a[href^="http"]').count();
  if (external !== 0) throw new Error(`${external} external links on the lift screen`);
});

await step("mid-workout, the movement is in the exercise's More sheet", async () => {
  await p.goto(BASE, { waitUntil: 'networkidle' });
  await p.getByRole('button', { name: /empty workout/i }).click();
  await p.getByRole('button', { name: 'Add exercise' }).click();
  await p.getByPlaceholder('Add exercise').fill('barbell curl');
  await p.getByRole('button', { name: /^Barbell Curl/ }).first().click();
  await p.waitForTimeout(800);
  await p.getByRole('button', { name: 'More for Barbell Curl' }).click();
  const sheet = p.getByRole('dialog', { name: 'More for Barbell Curl' });
  await sheet.getByRole('button', { name: 'Pause the demonstration' }).waitFor({ timeout: 10000 });
  await sheet.getByText(/biceps/i).first().waitFor();
  const before = await snapshot(p, '[role="dialog"] .demo-stage .fig svg');
  await p.waitForTimeout(600);
  if (!before || before === (await snapshot(p, '[role="dialog"] .demo-stage .fig svg'))) throw new Error('the figure in the sheet is not moving');
  // Everything the sheet held before is still there, under its own name.
  await sheet.getByRole('link', { name: 'Swap Barbell Curl for something else' }).waitFor();
  await sheet.getByRole('link', { name: 'Exercise details' }).waitFor();
});

await step('with reduced motion asked for, nothing moves and there is nothing to pause', async () => {
  const q = await open({ reducedMotion: 'reduce' });
  await q.goto(BASE + '#/exercises', { waitUntil: 'networkidle' });
  await q.getByRole('link', { name: /Barbell Squat/ }).first().waitFor({ state: 'attached', timeout: 20000 });
  const before = await snapshot(q, '.ex-row .fig svg');
  await q.waitForTimeout(700);
  if (!before || before !== (await snapshot(q, '.ex-row .fig svg'))) throw new Error('a figure moved under reduced motion');
  await q.getByLabel('Search exercises').fill('barbell squat');
  await q.getByRole('link', { name: /^Barbell Squat/ }).first().click();
  await q.getByRole('region', { name: 'How it moves' }).waitFor({ timeout: 10000 });
  if ((await q.getByRole('button', { name: 'Pause the demonstration' }).count()) !== 0) throw new Error('a pause button with nothing to pause');
  if ((await q.locator('.demo-stage .fig svg').count()) !== 1) throw new Error('the still figure is missing');
});

await b.close();
if (errs.length) { console.log('\nBrowser errors:\n' + errs.join('\n')); process.exit(1); }
console.log('\nNo browser errors.');
