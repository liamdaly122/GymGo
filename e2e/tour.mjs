/**
 * The Pro tour: what Pro adds to a session, shown on a loop of the logging
 * screen's own parts. It opens by itself the first time Pro is switched on,
 * never by itself again, and any time from "How Pro works". It has to fit the
 * smallest phone without scrolling, keep the app beneath out of reach, and
 * with Reduce Motion on hold each card's last frame.
 */
import { launchChromium } from './browser.mjs';

const BASE = process.env.BASE_URL ?? 'http://127.0.0.1:5185/';
const b = await launchChromium();
const c = await b.newContext({ viewport: { width: 375, height: 667 }, deviceScaleFactor: 2 });
const p = await c.newPage();
const errs = [];
p.on('pageerror', (e) => errs.push('pageerror: ' + e.message));
p.on('console', (m) => {
  if (m.type() !== 'error') return;
  if (/Failed to load resource/i.test(m.text())) return;
  errs.push('console: ' + m.text());
});
const step = async (l, fn) => { try { await fn(); console.log('  ok   ' + l); } catch (e) { console.log('  FAIL ' + l + ': ' + e.message); throw e; } };

const tour = () => p.getByRole('dialog', { name: 'How Pro works' });
const mode = (label) => p.getByRole('group', { name: 'Mode' }).getByRole('button', { name: label, exact: true });
// The title is display type, upper-cased by CSS; textContent reads the DOM's own case.
const title = async () => (await tour().getByRole('heading').textContent()).trim();
const fits = () => p.evaluate(() => {
  const col = document.querySelector('.tour-col');
  return col.scrollHeight <= col.clientHeight;
});
const openFromSettings = async () => {
  await p.getByRole('button', { name: 'How Pro works' }).click();
  await tour().waitFor({ timeout: 5000 });
};
const swipe = async (from, to) => {
  const box = await p.locator('.tour-stage').boundingBox();
  const y = box.y + box.height / 2;
  await p.mouse.move(box.x + box.width * from, y);
  await p.mouse.down();
  await p.mouse.move(box.x + box.width * to, y, { steps: 6 });
  await p.mouse.up();
  await p.waitForTimeout(150);
};

await p.goto(BASE, { waitUntil: 'networkidle' });
await step('app loads', async () => { await p.getByRole('heading', { name: 'Today' }).waitFor({ timeout: 40000 }); });

await step('switching to Pro the first time opens the tour, over an app out of reach', async () => {
  await p.goto(BASE + '#/settings', { waitUntil: 'networkidle' });
  await mode('Pro').click();
  await tour().waitFor({ timeout: 5000 });
  if ((await p.locator('#root').getAttribute('inert')) === null) throw new Error('the app beneath should be inert');
  if ((await title()) !== 'More control, same app') throw new Error(`opened on "${await title()}"`);
});

await step('five cards, Back and Next, each fitting a 375 × 667 phone without scrolling', async () => {
  const seen = [];
  for (let card = 1; card <= 5; card += 1) {
    seen.push(await title());
    if (!(await fits())) throw new Error(`card ${card} scrolls on a small phone`);
    if (card < 5) await tour().getByRole('button', { name: 'Next' }).click();
  }
  const expected = ['More control, same app', 'Reps in reserve', 'AMRAP', 'Push past a set', 'Ready when you are'];
  if (seen.join('|') !== expected.join('|')) throw new Error(`cards were: ${seen.join(', ')}`);
  await tour().getByRole('button', { name: 'Back' }).click();
  if ((await title()) !== 'Push past a set') throw new Error(`Back landed on "${await title()}"`);
  await tour().getByRole('button', { name: 'Next' }).click();
});

await step('in Pro the last card closes with Got it, and the app is back in reach', async () => {
  await tour().getByRole('button', { name: 'Got it' }).click();
  await tour().waitFor({ state: 'detached', timeout: 5000 });
  if ((await p.locator('#root').getAttribute('inert')) !== null) throw new Error('the app should be in reach again');
  if ((await mode('Pro').getAttribute('aria-pressed')) !== 'true') throw new Error('Pro should still be on');
});

await step('switching off and on again does not open it by itself', async () => {
  await mode('Beginner').click();
  await mode('Pro').click();
  await p.waitForTimeout(600);
  if (await tour().count()) throw new Error('the tour opened a second time');
});

await step('How Pro works opens it any time, swipes turn the cards, Escape closes it', async () => {
  await openFromSettings();
  await swipe(0.85, 0.15);
  if ((await title()) !== 'Reps in reserve') throw new Error(`a swipe left landed on "${await title()}"`);
  await swipe(0.15, 0.85);
  if ((await title()) !== 'More control, same app') throw new Error(`a swipe right landed on "${await title()}"`);
  await p.keyboard.press('Escape');
  await tour().waitFor({ state: 'detached', timeout: 5000 });
});

await step('from Beginner, the last card turns Pro on', async () => {
  await mode('Beginner').click();
  await openFromSettings();
  for (let card = 1; card < 5; card += 1) await tour().getByRole('button', { name: 'Next' }).click();
  if ((await title()) !== 'Try it next session') throw new Error(`the last card in Beginner was "${await title()}"`);
  await tour().getByRole('button', { name: 'Not now' }).waitFor();
  await tour().getByRole('button', { name: 'Turn on Pro' }).click();
  await tour().waitFor({ state: 'detached', timeout: 5000 });
  await p.waitForTimeout(300);
  if ((await mode('Pro').getAttribute('aria-pressed')) !== 'true') throw new Error('Turn on Pro should have switched Pro on');
});

await step('with Reduce Motion, each card holds its last frame', async () => {
  await p.emulateMedia({ reducedMotion: 'reduce' });
  await openFromSettings();
  const frame = () => p.evaluate(() => {
    const opacity = (selector) => {
      const el = document.querySelector(selector);
      return el ? getComputedStyle(el).opacity : null;
    };
    const odo = document.querySelector('.ts-odo');
    const twelve = document.querySelector('.ts-odo-roll span:last-child');
    return {
      arrive: opacity('.ts-arrive'),
      caption: opacity('.ts-caption'),
      flag: opacity('.ts-flag'),
      showsTwelve: odo && twelve ? Math.abs(odo.getBoundingClientRect().top - twelve.getBoundingClientRect().top) < 1 : null,
      rest: opacity('.ts-rest'),
      drop: opacity('.ts-drop'),
      finger: opacity('.ts-finger'),
    };
  });
  const cards = [];
  for (let card = 1; card <= 4; card += 1) {
    cards.push(await frame());
    if (card < 4) await tour().getByRole('button', { name: 'Next' }).click();
  }
  const [what, rir, amrap, tech] = cards;
  if (what.arrive !== '1') throw new Error('card 1 should rest with the RIR row in place');
  if (rir.caption !== '1' || rir.finger !== '1') throw new Error('card 2 should rest on the 2 tapped, with its caption');
  if (amrap.flag !== '1' || amrap.showsTwelve !== true) throw new Error('card 3 should rest on 12, past the range');
  if (tech.rest !== '1' || tech.drop !== '0' || tech.finger !== '1') throw new Error('card 4 should rest on the rest screen, finger on + Drop');
  await tour().getByRole('button', { name: 'Skip' }).click();
  await p.emulateMedia({ reducedMotion: null });
});

await step('no page errors', async () => {
  if (errs.length) throw new Error(errs.join('\n'));
});

await b.close();
