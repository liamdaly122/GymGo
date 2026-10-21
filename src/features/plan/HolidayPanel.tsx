import { useState } from 'react';
import { Button, SectionLabel, Sheet } from '@/components/ui';
import { currentHoliday, endHolidayEarly, replaceCurrentHoliday, type Holiday } from '@/domain/holidays';
import { addIsoDays } from '@/domain/rewards';
import { useHolidays } from '@/hooks/useHolidays';
import { formatShortDate } from '@/lib/dates';
import { saveHolidays } from '@/lib/holidays';

const DATE_FIELD =
  'w-40 shrink-0 rounded-md border border-line bg-raised px-2 py-2 text-center font-semibold tabular-nums text-chalk focus:border-hot focus:outline-none';

/**
 * Going away: the holiday the block pauses over (`src/domain/holidays.ts`).
 *
 * Set ahead, on Plan, by its first and last day away: the owner's choice. The
 * one coming or under way shows here, with the way to change its dates, take
 * it away, or come home early. Ones that are over are kept, for the dates
 * they shifted, and not shown.
 */
export default function HolidayPanel({ today }: { today: string }) {
  const holidays = useHolidays();
  const current = currentHoliday(today, holidays);
  const underWay = current !== null && current.from <= today;
  const [editing, setEditing] = useState(false);

  return (
    <section aria-labelledby="holiday" className="stack-sm">
      <SectionLabel id="holiday">Holiday</SectionLabel>
      {current ? (
        <>
          <p className="font-semibold">
            {underWay
              ? `On holiday until ${formatShortDate(current.to)}`
              : `Away ${formatShortDate(current.from)} – ${formatShortDate(current.to)}`}
          </p>
          <p className="t-meta">
            Your block is paused for it: nothing is due, reminders stay quiet, and your streak is kept.
          </p>
          <div className="row2">
            {underWay ? (
              <Button onClick={() => saveHolidays(endHolidayEarly(holidays, today))}>End holiday early</Button>
            ) : (
              <Button onClick={() => saveHolidays(replaceCurrentHoliday(holidays, today, null))}>Remove holiday</Button>
            )}
            <Button onClick={() => setEditing(true)}>Change dates</Button>
          </div>
        </>
      ) : (
        <>
          <p className="t-meta">Pause the block while you are away, so nothing piles up for when you are back.</p>
          <Button block onClick={() => setEditing(true)}>
            Going away?
          </Button>
        </>
      )}

      {editing ? (
        <HolidaySheet
          holiday={current}
          today={today}
          onSave={(holiday) => {
            saveHolidays(replaceCurrentHoliday(holidays, today, holiday));
            setEditing(false);
          }}
          onClose={() => setEditing(false)}
        />
      ) : null}
    </section>
  );
}

function HolidaySheet({
  holiday,
  today,
  onSave,
  onClose,
}: {
  holiday: Holiday | null;
  today: string;
  onSave: (holiday: Holiday) => void;
  onClose: () => void;
}) {
  const [from, setFrom] = useState(holiday?.from ?? today);
  const [to, setTo] = useState(holiday?.to ?? addIsoDays(holiday?.from ?? today, 6));
  // One already under way keeps the day it began; a new one starts today at the earliest.
  const earliest = holiday && holiday.from < today ? holiday.from : today;
  const valid = /^\d{4}-\d{2}-\d{2}$/.test(from) && /^\d{4}-\d{2}-\d{2}$/.test(to) && from >= earliest && to >= from && to >= today;

  return (
    <Sheet label="Going away" onClose={onClose}>
      <h2>Going away</h2>
      <p className="sheet-note">
        Your block pauses for these days. The sessions you would miss move to after you are back, on your usual
        days, so nothing piles up. Reminders stay quiet, and your streak is kept. After two weeks or more away, your
        first session back starts 10% lighter.
      </p>
      <div className="flex items-center justify-between gap-3">
        <p className="font-semibold">First day away</p>
        <input
          type="date"
          aria-label="First day away"
          required
          min={earliest}
          value={from}
          onChange={(event) => {
            const next = event.currentTarget.value;
            setFrom(next);
            if (next > to) setTo(next);
          }}
          className={DATE_FIELD}
        />
      </div>
      <div className="flex items-center justify-between gap-3">
        <p className="font-semibold">Last day away</p>
        <input
          type="date"
          aria-label="Last day away"
          required
          min={from > today ? from : today}
          value={to}
          onChange={(event) => setTo(event.currentTarget.value)}
          className={DATE_FIELD}
        />
      </div>
      <Button variant="primary" disabled={!valid} onClick={() => onSave({ from, to })}>
        Save holiday
      </Button>
      <Button onClick={onClose}>Cancel</Button>
    </Sheet>
  );
}
