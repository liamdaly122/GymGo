/**
 * Starting the app again when its database connection is gone.
 *
 * A reload is WebKit's own advice ("Connection to Indexed Database server
 * lost. Refresh the page to try again"), and here it loses nothing: every set
 * is in the database, the screen is in the URL's hash, and a running rest
 * comes back from localStorage. Inside the iPhone app the page comes off the
 * phone itself, so it takes a moment and needs no signal.
 *
 * Never twice inside `RELOAD_GAP_MS`. A connection lost again that soon means
 * the storage itself is failing, and reloading on a loop would hide that
 * behind a flicker, so the app shows its way out instead (`Recovery`), whose
 * button reloads when tapped. The last reload is kept in sessionStorage, which
 * lives exactly as long as the page's own tab or web view.
 */

const KEY = 'gymgo.recovered';
export const RELOAD_GAP_MS = 10_000;

/** Pure, so the guard is testable without a page. */
export function reloadAllowed(lastReloadAt: number | null, now: number): boolean {
  if (lastReloadAt === null) return true;
  // A clock set back since: the stamp says nothing about now.
  if (now < lastReloadAt) return true;
  return now - lastReloadAt >= RELOAD_GAP_MS;
}

/**
 * An error that means the connection went, rather than a bug: WebKit's
 * "server lost", Dexie's closed database, or a transaction refused on a
 * connection already closing. Dexie wraps the browser's error, so the inner
 * one is read too.
 */
export function isConnectionLost(error: unknown): boolean {
  for (let current = error, depth = 0; current && depth < 4; depth += 1) {
    if (typeof current !== 'object') return false;
    const { name, message, inner } = current as { name?: unknown; message?: unknown; inner?: unknown };
    if (name === 'DatabaseClosedError') return true;
    if (typeof message === 'string' && /Indexed ?Database server lost|connection is closing/i.test(message)) return true;
    current = inner;
  }
  return false;
}

let stuck = false;
const listeners = new Set<() => void>();

export function subscribeRecovery(listener: () => void): () => void {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

/** True once a reload was due and refused: the screen offers one instead. */
export function recoveryStuck(): boolean {
  return stuck;
}

export function reloadToRecover(): void {
  const now = Date.now();
  let last: number | null = null;
  try {
    const stored = Number(globalThis.sessionStorage.getItem(KEY));
    last = Number.isFinite(stored) && stored > 0 ? stored : null;
  } catch {
    // Unreadable: the reload goes ahead, which is what a lost connection needs.
  }
  if (reloadAllowed(last, now)) {
    try {
      globalThis.sessionStorage.setItem(KEY, String(now));
    } catch {
      // Then a second loss inside the gap reloads too. Rare, and harmless.
    }
    globalThis.location.reload();
    return;
  }
  stuck = true;
  for (const listener of listeners) listener();
}
