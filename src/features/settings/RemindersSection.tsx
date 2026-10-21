import { useEffect, useState } from 'react';
import { SectionLabel, Toggle } from '@/components/ui';
import { loadReminderPrefs, saveReminderPrefs, type ReminderPrefs } from '@/lib/reminderPrefs';
import { isNativeApp } from '@/platform/native';
import {
  askForReminders,
  refreshReminders,
  reminderPermission,
  type ReminderPermission,
} from '@/platform/notifications';

/**
 * Training-day reminders: on or off, the time they come, and the streak
 * nudge. Both off until switched on. Inside the app, switching on asks iOS
 * first; on the website the choices are kept and nothing is ever sent
 * (src/platform/notifications.ts). Which reminders come is the rule in
 * src/domain/reminders.ts.
 */
export default function RemindersSection() {
  const [prefs, setPrefs] = useState<ReminderPrefs>(loadReminderPrefs);
  const [permission, setPermission] = useState<ReminderPermission | null>(null);

  useEffect(() => {
    let current = true;
    void reminderPermission().then((state) => {
      if (current) setPermission(state);
    });
    return () => {
      current = false;
    };
  }, []);

  const change = (next: ReminderPrefs) => {
    setPrefs(next);
    saveReminderPrefs(next);
    refreshReminders(0);
  };

  const switchOn = async () => {
    const answer = await askForReminders();
    setPermission(answer);
    // Refused, it stays off, and the line below says where iOS keeps the switch.
    if (answer === 'granted' || answer === 'unavailable') change({ ...prefs, on: true });
  };

  return (
    <section aria-labelledby="reminders" className="stack-sm">
      <SectionLabel id="reminders">Reminders</SectionLabel>
      <Toggle
        label="Training-day reminders"
        hint={
          isNativeApp()
            ? 'A notification on each day a session is due, naming it. A missed session rolls forward, and its reminder comes again the next day.'
            : 'Only in the iPhone app: the website never sends one.'
        }
        checked={prefs.on}
        onChange={(on) => (on ? void switchOn() : change({ ...prefs, on: false }))}
      />
      {permission === 'denied' ? (
        <p className="t-meta text-danger">
          Notifications are off for GymGo. Turn them on in the iPhone's Settings: Notifications → GymGo.
          {prefs.on ? '' : ' Then switch this on.'}
        </p>
      ) : null}
      {prefs.on && permission === 'prompt' ? (
        <button type="button" className="btn-text hot self-start" onClick={() => void switchOn()}>
          Allow notifications
        </button>
      ) : null}
      {prefs.on ? (
        <>
          <div className="flex items-center justify-between gap-3">
            <div className="min-w-0">
              <p className="font-semibold">Time</p>
              <p className="t-meta">When it comes, on the day.</p>
            </div>
            <input
              type="time"
              aria-label="Reminder time"
              required
              value={prefs.time}
              onChange={(event) => {
                const time = event.currentTarget.value;
                // Cleared, the field keeps the time it had.
                if (/^\d\d:\d\d$/.test(time)) change({ ...prefs, time });
              }}
              className="w-28 shrink-0 rounded-md border border-line bg-raised px-2 py-2 text-center font-semibold tabular-nums text-chalk focus:border-hot focus:outline-none"
            />
          </div>
          <Toggle
            label="Streak nudge"
            hint="With a streak going and the week short, a reminder on the last day it can still be made."
            checked={prefs.streak}
            onChange={(streak) => change({ ...prefs, streak })}
          />
        </>
      ) : null}
    </section>
  );
}
