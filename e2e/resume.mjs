/**
 * Coming back to a locked phone in the middle of a session.
 *
 * iOS may end WebKit's storage process, which holds IndexedDB, while the app
 * sits suspended. On unlock the screens never heard from the database again:
 * a read in flight never answered, so the workout sat on "Loading…" over
 * black, and the reads that had answered stopped following writes, so Done
 * saved the set and nothing on screen moved. Only closing the app got it
 * back. This ends that process in Playwright's WebKit, the iPhone's engine,
 * and expects the app to come back by itself, working.
 *
 * Needs `npx playwright install webkit` once per machine. Run against
 * `vite preview` (npm run preview): in development Vite's own client reloads
 * the page when its socket dies with the process, which would hide the bug.
 */
import { execSync } from 'node:child_process';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { launchWebKitProfile } from './browser.mjs';

const BASE = process.env.PREVIEW_URL ?? 'http://127.0.0.1:5190/';
const profile = mkdtempSync(join(tmpdir(), 'gymgo-resume-'));
const ctx = await launchWebKitProfile(profile, { viewport: { width: 390, height: 844 } });
const page = ctx.pages()[0] ?? (await ctx.newPage());
const errors = [];
page.on('pageerror', (e) => errors.push(`pageerror: ${e.message}`));

const step = async (label, fn) => {
  try { await fn(); console.log(`  ok   ${label}`); }
  catch (e) { console.log(`  FAIL ${label}: ${e.message}`); throw e; }
};

/** Playwright's WebKit only: never the Safari or Mail on the same machine. */
function endStorageProcess() {
  const pids = execSync('ps -A -o pid=,args=').toString().split('\n')
    .filter((line) => /ms-playwright\/webkit-\d+\/.*(com\.apple\.WebKit\.Networking|WebKitNetworkProcess)/.test(line))
    .map((line) => Number(line.trim().split(/\s+/)[0]));
  if (pids.length === 0) throw new Error("found no WebKit storage process to end");
  for (const pid of pids) process.kill(pid, 'SIGKILL');
}

/**
 * A kill can lose localStorage's last unwritten change, here the skipped
 * rest, which a phone flushes before it is suspended. Skipped again.
 */
const skipRestIfBack = async () => {
  const skip = page.getByRole('button', { name: 'Skip rest' });
  if (await skip.count()) await skip.click();
};

const strip = (done) => page.getByRole('button', { name: new RegExp(`^Barbell Bench Press - Medium Grip, ${done} of 2 sets done$`) });

let workoutUrl = '';

try {
  await step('production build loads and seeds', async () => {
    await page.goto(BASE, { waitUntil: 'networkidle' });
    await page.getByRole('heading', { name: 'Today' }).waitFor({ timeout: 40000 });
  });

  await step('a session with one set done', async () => {
    await page.getByRole('button', { name: 'Start empty workout' }).click();
    await page.waitForURL(/#\/workout\//, { timeout: 15000 });
    workoutUrl = page.url();
    await page.getByRole('button', { name: 'Add exercise' }).click();
    await page.getByPlaceholder('Add exercise').fill('barbell bench press');
    await page.getByRole('button', { name: /^Barbell Bench Press - Medium Grip/ }).first().click();
    await page.getByLabel('Set 1 weight in kilograms').fill('60');
    await page.getByLabel('Set 1 repetitions').fill('8');
    await page.getByRole('button', { name: 'Add set' }).click();
    await page.getByRole('button', { name: /^Mark set 1 done/ }).click();
    await page.getByRole('button', { name: 'Skip rest' }).click();
    await strip(1).waitFor({ timeout: 5000 });
  });

  await step('the storage process ends, and the app reloads itself', async () => {
    const reloaded = page.waitForEvent('load', { timeout: 10000 });
    endStorageProcess();
    await reloaded;
    if (page.url() !== workoutUrl) throw new Error(`came back on ${page.url()}, not the session`);
  });

  await step('Done logs the next set, and the screen follows it', async () => {
    await page.getByRole('button', { name: /^Mark set 2 done/ }).waitFor({ timeout: 10000 });
    await skipRestIfBack();
    await page.getByRole('button', { name: /^Mark set 2 done/ }).click();
    // Before the fix the set was saved and the strip still said 1 of 2.
    await strip(2).waitFor({ timeout: 5000 });
  });

  await step('a read in flight when the process ends does not hang on Loading…', async () => {
    await skipRestIfBack();
    await page.goto(new URL('#/', workoutUrl).href);
    await page.getByRole('heading', { name: 'Today' }).waitFor({ timeout: 10000 });
    // Back to the session a few milliseconds out, so its reads start as the process goes.
    await page.evaluate((url) => setTimeout(() => { location.href = url; }, 5), workoutUrl);
    endStorageProcess();
    await page.getByRole('button', { name: 'Finish' }).first().waitFor({ timeout: 10000 });
    await strip(2).waitFor({ timeout: 5000 });
  });

  await step('no page errors', async () => {
    if (errors.length) throw new Error(errors.join('\n'));
  });
} finally {
  await ctx.close();
  rmSync(profile, { recursive: true, force: true });
}
