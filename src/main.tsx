import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import App from './App';
/*
 * The two faces of the design, bundled rather than fetched: the app has to look
 * right in a basement with no signal. Latin subset only — it covers every
 * character the app shows (×, −, en dash, £) and keeps the precache small.
 */
import '@fontsource/big-shoulders-display/latin-600';
import '@fontsource/big-shoulders-display/latin-700';
import '@fontsource/big-shoulders-display/latin-800';
import '@fontsource/barlow/latin-400';
import '@fontsource/barlow/latin-500';
import '@fontsource/barlow/latin-600';
import '@fontsource/barlow/latin-700';
import './index.css';
import { Recovery } from './components/Recovery';
import { onConnectionLost } from './db/connection';
import { reloadToRecover } from './lib/recover';
import { startSync } from './sync/engine';
import { restoreDurableKeys } from './platform/durable';
import { startReminders } from './platform/notifications';
import { startWatchLink } from './platform/watch';

const root = document.getElementById('root');
if (!root) throw new Error('Root element missing from index.html');

// iOS can end the browser's storage process while the phone is locked, and
// the screens never hear from the database again. A fresh page is the way
// back (src/db/connection.ts), set up before anything opens the database.
onConnectionLost(reloadToRecover);

// Inside the iPhone app, the flags iOS may have cleared come back first
// (src/platform/durable.ts). On the website that is nothing, and immediate.
void restoreDurableKeys().then(() => {
  // Started, never awaited. Sync runs behind the app from here on.
  startSync();
  // Inside the app, the link with the watch. Nothing on the website.
  startWatchLink();
  // Inside the app, the training-day reminders, when switched on. Nothing on the website.
  startReminders();

  createRoot(root).render(
    <StrictMode>
      <Recovery>
        <App />
      </Recovery>
    </StrictMode>,
  );
});
