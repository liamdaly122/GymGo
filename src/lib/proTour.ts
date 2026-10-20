/**
 * Whether this phone has shown the Pro tour.
 *
 * It opens by itself the first time Pro is switched on, and after that only
 * when asked for ("How Pro works" in Settings). Remembered in localStorage
 * under the once-per-phone prefix, so inside the app it is mirrored into
 * UserDefaults with the other once flags (`src/platform/durable.ts`) and iOS
 * clearing the web view does not play it again. Unreadable storage counts as
 * shown: a tour that cannot remember itself would open on every switch.
 */
import { remember } from '@/platform/durable';

const KEY = 'gymgo.once.pro-tour';

export function proTourShown(): boolean {
  try {
    return globalThis.localStorage.getItem(KEY) !== null;
  } catch {
    return true;
  }
}

export function markProTourShown(): void {
  const at = new Date().toISOString();
  try {
    globalThis.localStorage.setItem(KEY, at);
  } catch {
    return;
  }
  remember(KEY, at);
}
