import 'fake-indexeddb/auto';
import { forceCloseDatabase } from 'fake-indexeddb';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { onConnectionLost } from './connection';
import { db } from './db';

/** The browser ending the connection. fake-indexeddb types its argument as the class, not a connection. */
const browserEnds = (connection: IDBDatabase) =>
  forceCloseDatabase(connection as unknown as Parameters<typeof forceCloseDatabase>[0]);

let stop: (() => void) | null = null;

afterEach(async () => {
  stop?.();
  stop = null;
  await db.open();
});

/**
 * What iOS does to a locked phone's web view, as fake-indexeddb can stage it:
 * the browser ends the connection from its side. The app must hear about that,
 * and must not mistake its own closing for it.
 */
describe('onConnectionLost', () => {
  it('hears the browser end the connection', async () => {
    await db.open();
    const lost = vi.fn();
    stop = onConnectionLost(lost);
    await Promise.resolve();

    browserEnds(db.backendDB());

    await vi.waitFor(() => expect(lost).toHaveBeenCalledTimes(1));
  });

  it('is not set off by the app closing its own connection', async () => {
    await db.open();
    const lost = vi.fn();
    stop = onConnectionLost(lost);
    await Promise.resolve();

    db.close({ disableAutoOpen: false });
    await db.exercises.count();

    expect(lost).not.toHaveBeenCalled();
  });

  it('keeps listening on the connection Dexie opens next', async () => {
    await db.open();
    const lost = vi.fn();
    stop = onConnectionLost(lost);
    await Promise.resolve();

    browserEnds(db.backendDB());
    await vi.waitFor(() => expect(lost).toHaveBeenCalledTimes(1));

    // Dexie reopens by itself on the next read; that connection is watched too.
    await db.exercises.count();
    browserEnds(db.backendDB());
    await vi.waitFor(() => expect(lost).toHaveBeenCalledTimes(2));
  });
});
