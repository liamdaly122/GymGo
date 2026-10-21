import { useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { useNextBlockRotation } from '@/db/queries';
import { startNextBlock } from '@/db/mutations';
import { Button, Toggle } from '@/components/ui';

/** A set of row ids with one added or taken out. */
const toggled = (current: ReadonlySet<string>, rowId: string, on: boolean) => {
  const next = new Set(current);
  if (on) next.add(rowId);
  else next.delete(rowId);
  return next;
};

/**
 * Starting the next block, with what it will change in view first.
 *
 * The main lifts stay and the accessories rotate. The list is what starting
 * will actually do — preview and mutation work it out from the same rule —
 * and the switch keeps this block's accessories for anyone who likes them.
 * Within the list, a lift that stalled says so, which is why it changes, and
 * one still climbing can be kept on its own. A main lift that stalled is
 * offered another version of itself, off unless the lifter turns it on.
 */
export default function NextBlockPanel({ planId, blockWeeks }: { planId: string; blockWeeks: number }) {
  const navigate = useNavigate();
  const [keep, setKeep] = useState<ReadonlySet<string>>(() => new Set());
  const [rotateMain, setRotateMain] = useState<ReadonlySet<string>>(() => new Set());
  const changes = useNextBlockRotation(planId, keep, rotateMain);
  const [rotate, setRotate] = useState(true);
  const [showChanges, setShowChanges] = useState(false);
  const [starting, setStarting] = useState(false);

  const handleStart = async () => {
    setStarting(true);
    await startNextBlock(planId, { rotate, keep, rotateMain });
    void navigate('/');
  };

  const accessories = changes?.filter((change) => !change.main) ?? [];
  const stalledMain = changes?.filter((change) => change.main) ?? [];
  const count = accessories.filter((change) => !change.kept).length;
  const kept = accessories.length - count;
  const keptNote = kept > 0 ? ` ${kept} still climbing ${kept === 1 ? 'stays' : 'stay'}.` : '';
  const mainOn = stalledMain.filter((change) => !change.kept).length;

  return (
    <div className="stack-sm">
      <p className="t-meta">
        The next block runs the same sessions for another {blockWeeks} weeks and keeps your main
        lifts{mainOn > 0 ? ` except the ${mainOn === 1 ? 'one' : `${mainOn}`} you rotate` : ''}. Your
        weights carry over, so suggestions pick up where this block left off.
      </p>

      {accessories.length > 0 ? (
        <>
          <Toggle
            label="Rotate accessories"
            hint={
              !rotate
                ? mainOn > 0
                  ? 'Every accessory stays as it is.'
                  : 'Every exercise stays as it is.'
                : count > 0
                  ? `${count} ${count === 1 ? 'accessory changes' : 'accessories change'} to another version of the same lift.${keptNote}`
                  : `Nothing changes.${keptNote}`
            }
            checked={rotate}
            onChange={setRotate}
          />
          {rotate ? (
            <button
              type="button"
              className="btn-text self-start"
              aria-expanded={showChanges}
              aria-controls="next-block-changes"
              onClick={() => setShowChanges((open) => !open)}
            >
              {showChanges ? 'Hide what changes' : 'See what changes'}
            </button>
          ) : null}
          {rotate && showChanges ? (
            <ul id="next-block-changes" className="flex flex-col gap-3" aria-label="Accessories that change">
              {accessories.map((change) => (
                <li key={change.rowId} className="flex flex-col gap-1 text-sm">
                  <span className="t-label block">{change.session}</span>
                  {change.kept ? (
                    <span>
                      {change.from} <span className="text-muted">stays</span>
                    </span>
                  ) : (
                    <span>
                      {change.from} → <span className="text-hot">{change.to}</span>
                    </span>
                  )}
                  {change.stalled ? <span className="t-meta">{change.stalled}</span> : null}
                  {change.climbing ? (
                    <Toggle
                      label={`Keep ${change.from}`}
                      hint="Still climbing, so it can stay another block."
                      checked={change.kept}
                      onChange={(on) => setKeep((current) => toggled(current, change.rowId, on))}
                    />
                  ) : null}
                </li>
              ))}
            </ul>
          ) : null}
        </>
      ) : null}

      {/* A main lift is what the block measures, and a new version starts its
          history again, so a stalled one is only ever offered: off until the
          lifter turns it on. */}
      {stalledMain.length > 0 ? (
        <div className="stack-sm">
          <p className="t-section" id="stalled-main-lifts">
            Main lifts that stalled
          </p>
          <ul className="flex flex-col gap-3" aria-labelledby="stalled-main-lifts">
            {stalledMain.map((change) => (
              <li key={change.rowId} className="flex flex-col gap-1 text-sm">
                <span className="t-label block">{change.session}</span>
                {change.kept ? (
                  <span>
                    {change.from} <span className="text-muted">stays</span>
                  </span>
                ) : (
                  <span>
                    {change.from} → <span className="text-hot">{change.to}</span>
                  </span>
                )}
                {change.stalled ? <span className="t-meta">{change.stalled}</span> : null}
                <Toggle
                  label={`Rotate ${change.from}`}
                  hint={`To ${change.to}. Its first weights are estimated from this lift.`}
                  checked={!change.kept}
                  onChange={(on) => setRotateMain((current) => toggled(current, change.rowId, on))}
                />
              </li>
            ))}
          </ul>
        </div>
      ) : null}

      <Button variant="primary" block disabled={starting} onClick={() => void handleStart()}>
        Start the next block
      </Button>
    </div>
  );
}
