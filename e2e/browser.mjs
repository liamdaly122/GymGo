/**
 * The Chromium the browser suites run in.
 *
 * In order: `CHROMIUM_PATH` if set; the build the cloud environment keeps at
 * /opt/pw-browsers when it is there; otherwise Playwright's own download
 * (`npx playwright install chromium`, once per machine). Before this, every
 * suite hard-coded the cloud path and none of them could launch on a Mac.
 */
import { existsSync } from 'node:fs';
import { chromium, webkit } from 'playwright';

const CLOUD_CHROMIUM = '/opt/pw-browsers/chromium-1194/chrome-linux/chrome';

export function launchChromium(options = {}) {
  const executablePath = process.env.CHROMIUM_PATH ?? (existsSync(CLOUD_CHROMIUM) ? CLOUD_CHROMIUM : undefined);
  return chromium.launch(executablePath ? { ...options, executablePath } : options);
}

/**
 * The WebKit the resume suite runs in: Playwright's own build
 * (`npx playwright install webkit`, once per machine), the engine inside the
 * iPhone app. A persistent profile, so IndexedDB lives on disk as it does on
 * the phone: an ephemeral one keeps it inside the very process the suite ends.
 */
export function launchWebKitProfile(dir, options = {}) {
  return webkit.launchPersistentContext(dir, options);
}
