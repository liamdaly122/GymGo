import { describe, expect, it } from 'vitest';
import { isConnectionLost, RELOAD_GAP_MS, reloadAllowed } from './recover';

describe('reloadAllowed', () => {
  const now = 1_760_000_000_000;

  it('reloads when nothing has reloaded this page', () => {
    expect(reloadAllowed(null, now)).toBe(true);
  });

  it('refuses a second reload inside the gap, so a failing store cannot loop', () => {
    expect(reloadAllowed(now - 1_000, now)).toBe(false);
    expect(reloadAllowed(now - RELOAD_GAP_MS + 1, now)).toBe(false);
  });

  it('reloads again once the gap has passed', () => {
    expect(reloadAllowed(now - RELOAD_GAP_MS, now)).toBe(true);
    expect(reloadAllowed(now - 10 * 60_000, now)).toBe(true);
  });

  it('ignores a stamp from the future, after the clock was set back', () => {
    expect(reloadAllowed(now + 60_000, now)).toBe(true);
  });
});

describe('isConnectionLost', () => {
  it("knows WebKit's lost server", () => {
    const error = Object.assign(new Error('Connection to Indexed Database server lost. Refresh the page to try again'), {
      name: 'UnknownError',
    });
    expect(isConnectionLost(error)).toBe(true);
  });

  it("knows Dexie's closed database, and the browser's error inside Dexie's", () => {
    expect(isConnectionLost(Object.assign(new Error('Database has been closed'), { name: 'DatabaseClosedError' }))).toBe(true);
    const inner = Object.assign(new Error('The database connection is closing.'), { name: 'InvalidStateError' });
    expect(isConnectionLost(Object.assign(new Error('Transaction failed'), { name: 'AbortError', inner }))).toBe(true);
  });

  it('leaves every other error to the screen that offers a reload', () => {
    expect(isConnectionLost(new TypeError("Cannot read properties of undefined (reading 'id')"))).toBe(false);
    expect(isConnectionLost(Object.assign(new Error('Key already exists'), { name: 'ConstraintError' }))).toBe(false);
    expect(isConnectionLost(null)).toBe(false);
    expect(isConnectionLost('Database has been closed')).toBe(false);
  });
});
