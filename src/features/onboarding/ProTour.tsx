import { useCallback, useEffect, useRef, useState, type ReactNode } from 'react';
import { createPortal } from 'react-dom';
import { updateSettings } from '@/db/mutations';
import { loadingProfileFor } from '@/domain/plates';
import type { Mode } from '@/domain/types';
import { Button } from '@/components/ui';
import { Icon } from '@/components/icons';
import { markProTourShown } from '@/lib/proTour';
import PlateDiagram from '@/features/workout/PlateDiagram';

/** A swipe has to travel this far, and mostly sideways, to turn the card. */
const SWIPE_PX = 40;

const RIR_OPTIONS = [0, 1, 2, 3, 4];
const BARBELL = loadingProfileFor('barbell');

interface Card {
  kicker: string;
  title: string;
  body: string;
  stage: ReactNode;
}

/**
 * What Pro adds to a session, shown rather than told.
 *
 * Each card plays a few seconds of the logging screen on a loop, built from
 * the screen's own parts — the set in hand, the RIR row, the rest, the plate
 * diagram — so what you learn here is what you see under the bar. A ghost
 * fingertip taps where you would. With Reduce Motion on, every card holds
 * its last frame, and the words carry the rest.
 *
 * The claims are the engine's, so they stay true: RIR counts once a lift's
 * last working set is rated (`loggedRir`; the set the watch asks about on
 * its rest, `asksForRir`), 3 left at the top of the range or an AMRAP 3
 * past it doubles the next jump, 0 left holds the weight, and drops
 * and back-offs count toward volume but never records. Change those rules
 * and this copy changes with them.
 */
const CARDS: Card[] = [
  {
    kicker: 'Pro mode',
    title: 'More control, same app',
    body: 'Two things join the logging screen: how hard each set felt, and ways to push past a set when there is more in you.',
    stage: <StageWhat />,
  },
  {
    kicker: 'Before you tap Done',
    title: 'Reps in reserve',
    body: "Tap how many more reps you had in you. Rate a lift's last set and GymGo acts on it; the watch asks on the rest. 3 left at the top of your range doubles the next jump, and 0 holds the weight until you own it.",
    stage: <StageRir />,
  },
  {
    kicker: 'As many reps as possible',
    title: 'AMRAP',
    body: 'Mark a set AMRAP and take it as far as it goes. It is a count, not a feeling, so it can move the weight: finish 3 past the top of your range and the next jump can double.',
    stage: <StageAmrap />,
  },
  {
    kicker: 'On the rest screen',
    title: 'Push past a set',
    body: '+ Drop goes again straight away, lighter, rounded down to plates you can load. Rest-pause, myo and cluster start a short rest; back-off adds a lighter set. Volume counts them all; records never do.',
    stage: <StageTechniques />,
  },
];

export default function ProTour({ mode, onClose }: { mode: Mode; onClose: () => void }) {
  const [index, setIndex] = useState(0);
  const [direction, setDirection] = useState<'next' | 'previous' | null>(null);
  const ref = useRef<HTMLDivElement>(null);
  const swipe = useRef<{ x: number; y: number } | null>(null);

  // From Beginner the last card offers to turn Pro on; in Pro it sends you off.
  const finalCard: Card = {
    kicker: mode === 'pro' ? 'Pro is on' : 'Pro mode',
    title: mode === 'pro' ? 'Ready when you are' : 'Try it next session',
    body: 'Everything else works as it always has. Switch back in Settings any time; nothing you log is lost.',
    stage: <StageReady />,
  };
  const cards = [...CARDS, finalCard];
  const last = index === cards.length - 1;
  const card = cards[index] ?? finalCard;

  const go = useCallback(
    (step: 1 | -1) => {
      const target = Math.min(cards.length - 1, Math.max(0, index + step));
      if (target === index) return;
      setDirection(step > 0 ? 'next' : 'previous');
      setIndex(target);
    },
    [cards.length, index],
  );

  // Opening it is seeing it: from now on it waits to be asked for.
  useEffect(() => {
    markProTourShown();
    ref.current?.focus({ preventScroll: true });
  }, []);

  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (event.key === 'Escape') onClose();
      else if (event.key === 'ArrowRight') go(1);
      else if (event.key === 'ArrowLeft') go(-1);
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [go, onClose]);

  // The app beneath is out of reach while the tour is up: no stray taps, and
  // a screen reader stays inside. The tour lives outside #root for this.
  useEffect(() => {
    const app = document.getElementById('root');
    app?.setAttribute('inert', '');
    return () => app?.removeAttribute('inert');
  }, []);

  const turnOn = () => {
    void updateSettings({ mode: 'pro' });
    onClose();
  };

  return createPortal(
    <div className="tour">
      <div ref={ref} className="tour-col" role="dialog" aria-modal="true" aria-label="How Pro works" tabIndex={-1}>
        <div className="tour-top">
          <ol className="tour-dots" aria-hidden="true">
            {cards.map((_, at) => (
              <li key={at} className={at === index ? 'on' : undefined} />
            ))}
          </ol>
          {last ? null : (
            <button type="button" className="btn-text" onClick={onClose}>
              Skip
            </button>
          )}
        </div>

        <p className="sr-only" aria-live="polite">
          {`${index + 1} of ${cards.length}: ${card.title}`}
        </p>

        <div
          key={index}
          className={`tour-card ${direction ? `from-${direction}` : ''}`}
          onPointerDown={(event) => {
            swipe.current = { x: event.clientX, y: event.clientY };
          }}
          onPointerUp={(event) => {
            const start = swipe.current;
            swipe.current = null;
            if (!start) return;
            const dx = event.clientX - start.x;
            const dy = event.clientY - start.y;
            if (Math.abs(dx) < SWIPE_PX || Math.abs(dx) < Math.abs(dy) * 1.5) return;
            go(dx < 0 ? 1 : -1);
          }}
          onPointerCancel={() => {
            swipe.current = null;
          }}
        >
          <div className="tour-stage" aria-hidden="true" inert>
            {card.stage}
          </div>
          <div className="tour-copy">
            <p className="kicker">{card.kicker}</p>
            <h2 className="t-title">{card.title}</h2>
            <p className="tour-body">{card.body}</p>
          </div>
        </div>

        <div className={`tour-nav ${index === 0 ? 'solo' : ''}`}>
          {last && mode !== 'pro' ? (
            <>
              <Button size="lg" onClick={onClose}>
                Not now
              </Button>
              <Button variant="primary" size="lg" onClick={turnOn}>
                Turn on Pro
              </Button>
            </>
          ) : (
            <>
              {index > 0 ? (
                <Button size="lg" onClick={() => go(-1)}>
                  Back
                </Button>
              ) : null}
              <Button variant="primary" size="lg" onClick={last ? onClose : () => go(1)}>
                {last ? 'Got it' : 'Next'}
              </Button>
            </>
          )}
        </div>
      </div>
    </div>,
    document.body,
  );
}

/** The ghost fingertip, centred on what it taps. */
function Finger({ className = '' }: { className?: string }) {
  return <i className={`ts-finger ${className}`} />;
}

function RirRow({ lit, amrap = false, target }: { lit?: number; amrap?: boolean; target?: 'rir' | 'amrap' }) {
  return (
    <div className="rir">
      <span className="t-label">RIR</span>
      {RIR_OPTIONS.map((value) => (
        <button
          key={value}
          type="button"
          className={value === lit ? 'ts-target ts-lit' : undefined}
          aria-pressed={value === lit}
        >
          {value}
          {value === lit && target === 'rir' ? <Finger /> : null}
        </button>
      ))}
      <button type="button" className={`amrap ${amrap ? 'ts-target ts-lit' : ''}`} aria-pressed={amrap}>
        AMRAP
        {target === 'amrap' ? <Finger /> : null}
      </button>
    </div>
  );
}

/** Beginner's set in hand, and then Pro's row arriving under it. */
function StageWhat() {
  return (
    <div className="ts ts-what">
      <p className="ts-mode">
        <span className="chip">Beginner</span>
        <span className="chip chip-hot">Pro</span>
      </p>
      <p className="b-setlabel">Set 1 of 3</p>
      <Numbers weight="100" reps="8" />
      <div className="ts-arrive">
        <RirRow />
      </div>
    </div>
  );
}

/** Rate the set, then log it. */
function StageRir() {
  return (
    <div className="ts ts-rir">
      <p className="b-setlabel">Set 2 of 3</p>
      <Numbers weight="100" reps="8" />
      <RirRow lit={2} target="rir" />
      <p className="t-label ts-caption">2 left in the tank</p>
      <span className="btn btn-primary ts-done ts-target">
        Done · 100 × 8
        <Finger className="second" />
      </span>
    </div>
  );
}

/** AMRAP on, and the reps keep going past the range. */
function StageAmrap() {
  return (
    <div className="ts ts-amrap">
      <p className="b-setlabel">Set 3 of 3 · range 6–9</p>
      <div className="ts-numbers">
        <span className="ts-big">100</span>
        <span className="ts-x">×</span>
        <span className="ts-big ts-odo">
          <span className="ts-odo-roll">
            {[8, 9, 10, 11, 12].map((reps) => (
              <span key={reps}>{reps}</span>
            ))}
          </span>
        </span>
      </div>
      <RirRow amrap target="amrap" />
      <p className="chip chip-hot ts-flag">3 past the range</p>
    </div>
  );
}

/** The rest, a tap on + Drop, and the drop already loaded. */
function StageTechniques() {
  return (
    <div className="ts ts-tech">
      <div className="ts-rest">
        <p className="t-label">Rest</p>
        <p className="ts-clock">2:29</p>
        <div className="rb-bar">
          <i className="ts-bar" />
        </div>
        <div className="rb-attach">
          <button type="button" className="btn btn-secondary btn-sm ts-target ts-press">
            + Drop
            <Finger />
          </button>
          {['Rest-pause', 'Myo', 'Cluster', 'Back-off'].map((label) => (
            <button key={label} type="button" className="btn btn-secondary btn-sm">
              + {label}
            </button>
          ))}
        </div>
      </div>
      <div className="ts-drop">
        <ul className="b-chips">
          <li>
            <span className="b-chip done">
              100 × 8 <Icon name="check" />
            </span>
          </li>
          <li>
            <span className="b-chip cur child">D</span>
          </li>
        </ul>
        <p className="b-setlabel">Drop · set 1</p>
        <p className="ts-big ts-pop">80</p>
        <PlateDiagram weight={80} loading={BARBELL} equipment="barbell" />
      </div>
    </div>
  );
}

/** Pro, in the icon's own manner: chalk letters over a blue bar. */
function StageReady() {
  return (
    <div className="ts ts-ready">
      <p className="ts-pro">Pro</p>
      <span className="ts-pro-bar" />
      <ul className="ts-recap">
        {['RIR', 'AMRAP', 'Drop', 'Rest-pause', 'Myo', 'Cluster', 'Back-off'].map((label) => (
          <li key={label} className="chip">
            {label}
          </li>
        ))}
      </ul>
    </div>
  );
}

function Numbers({ weight, reps }: { weight: string; reps: string }) {
  return (
    <div className="ts-numbers">
      <span className="ts-big">{weight}</span>
      <span className="ts-x">×</span>
      <span className="ts-big">{reps}</span>
    </div>
  );
}
