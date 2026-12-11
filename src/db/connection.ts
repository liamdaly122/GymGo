import { db } from './db';

/**
 * When the browser takes the database connection away.
 *
 * WebKit keeps IndexedDB in a helper process of its own, and iOS may end that
 * process while GymGo sits suspended with the phone locked. On unlock the
 * page finds its connection gone. Dexie opens a fresh one by itself, but the
 * live queries do not come through it: a read in flight at that moment never
 * answers, which left the workout screen on "Loading…" over black, and the
 * reads that had answered stop following writes, so Done saved the set and
 * nothing on screen moved. Only a fresh page brings them back
 * (`reloadToRecover` in `src/lib/recover.ts`).
 *
 * IndexedDB fires `close` on a connection only when the browser ends it,
 * never when the app closes its own, so a wipe, an import or a version
 * change elsewhere cannot set this off. Attached again on every open, since
 * Dexie may have opened a new connection before anyone acts on the first.
 * Returns the unsubscribe.
 */
export function onConnectionLost(listener: () => void): () => void {
  const attach = () => {
    db.backendDB().addEventListener('close', listener);
  };
  db.on('ready', attach, true);
  return () => {
    db.on('ready').unsubscribe(attach);
    if (db.isOpen()) db.backendDB().removeEventListener('close', listener);
  };
}
