import { Component, useSyncExternalStore, type ErrorInfo, type ReactNode } from 'react';
import { isConnectionLost, recoveryStuck, reloadToRecover, subscribeRecovery } from '@/lib/recover';
import { Button } from './ui';

/**
 * The way out when something breaks, in place of a black screen.
 *
 * Without it, an error thrown while rendering took the whole app down to an
 * empty page on the ground colour, and inside the iPhone app there is no
 * address bar to reload from: the only way back was to close the app. Two
 * things land here: an error a screen throws, and a database connection lost
 * again too soon after the last reload to try another by itself
 * (`src/lib/recover.ts`).
 */
export function Recovery({ children }: { children: ReactNode }) {
  const stuck = useSyncExternalStore(subscribeRecovery, recoveryStuck);
  if (stuck) return <RecoveryScreen detail="The connection to this phone's storage keeps dropping." />;
  return <Boundary>{children}</Boundary>;
}

class Boundary extends Component<{ children: ReactNode }, { error: Error | null }> {
  state: { error: Error | null } = { error: null };

  static getDerivedStateFromError(error: unknown) {
    return { error: error instanceof Error ? error : new Error(String(error)) };
  }

  componentDidCatch(error: unknown, info: ErrorInfo) {
    console.error('GymGo: a screen failed to render.', error, info.componentStack);
    // A read that failed because the connection went is no bug: a fresh page fixes it.
    if (isConnectionLost(error)) reloadToRecover();
  }

  render() {
    if (this.state.error) return <RecoveryScreen detail={this.state.error.message} />;
    return this.props.children;
  }
}

function RecoveryScreen({ detail }: { detail: string }) {
  return (
    <main className="grid min-h-dvh place-items-center px-6 text-center">
      <div className="grid w-full max-w-sm gap-4">
        <h1 className="t-title">Something broke</h1>
        <p className="text-sm text-chalk">
          Reloading is safe: everything you have logged is kept on this phone.
        </p>
        <Button variant="primary" block onClick={() => globalThis.location.reload()}>
          Reload
        </Button>
        <p className="text-xs text-muted">{detail}</p>
      </div>
    </main>
  );
}
