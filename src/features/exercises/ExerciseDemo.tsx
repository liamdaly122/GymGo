import { useEffect, useMemo, useState } from 'react';
import type { Exercise } from '@/db/schema';
import ExerciseFigure from '@/components/ExerciseFigure';
import { SectionLabel } from '@/components/ui';

/**
 * How to perform each lift, by the dataset's slug. A file of its own that
 * loads when a lift's screen first opens: half a megabyte of prose has no
 * place in the bundle every launch reads. It ships with the app, so this is
 * a read from the phone, never from the network.
 */
function useSteps(sourceId: string | null): string[] | null {
  const [steps, setSteps] = useState<string[] | null>(null);
  useEffect(() => {
    let current = true;
    setSteps(null);
    if (!sourceId) return undefined;
    void import('@/db/instructions.data.json').then((module) => {
      const all = module.default as unknown as Record<string, string[] | undefined>;
      if (current) setSteps(all[sourceId] ?? null);
    });
    return () => {
      current = false;
    };
  }, [sourceId]);
  return steps;
}

/**
 * The lift, performed: the figure moving through it with the working muscle
 * lit, what it works in words, and the steps a tap away: folded, because
 * this is a progress screen first and six paragraphs would bury the chart.
 *
 * The figure is a button that pauses it, because anything that moves by
 * itself for more than a few seconds must be stoppable. With reduced motion
 * asked for it never moves, so there is nothing to pause and no button.
 */
export default function ExerciseDemo({
  exercise,
  compact = false,
}: {
  exercise: Exercise;
  /** The figure and what it works, small, with no heading and no steps: for a sheet. */
  compact?: boolean;
}) {
  const [paused, setPaused] = useState(false);
  const steps = useSteps(compact || exercise.is_custom ? null : exercise.source_id);
  const still = useMemo(
    () => typeof window !== 'undefined' && window.matchMedia?.('(prefers-reduced-motion: reduce)').matches === true,
    [],
  );

  const stage = (
    <div className={compact ? 'demo compact' : 'demo'}>
      {still ? (
        <div className="demo-stage">
          <ExerciseFigure exercise={exercise} />
        </div>
      ) : (
        <button
          type="button"
          className="demo-stage"
          aria-label="Pause the demonstration"
          aria-pressed={paused}
          onClick={() => setPaused((value) => !value)}
        >
          <ExerciseFigure exercise={exercise} moving={!paused} />
          <span className="demo-state" aria-hidden="true">
            <svg viewBox="0 0 12 12" fill="currentColor">
              {paused ? <path d="M3 1.5v9l7.5-4.5z" /> : <path d="M2.5 1.5h2.5v9H2.5zM7 1.5h2.5v9H7z" />}
            </svg>
          </span>
        </button>
      )}
      <div className="demo-text">
        <p className="t-label">Works</p>
        <p className="demo-muscle">{exercise.primary_muscle}</p>
        {exercise.secondary_muscles.length > 0 ? (
          <p className="t-meta first-letter:uppercase">Also {exercise.secondary_muscles.join(', ')}</p>
        ) : null}
      </div>
    </div>
  );
  if (compact) return stage;

  return (
    <section aria-labelledby="demo">
      <SectionLabel id="demo">How it moves</SectionLabel>
      {stage}
      {steps ? (
        <details className="tbl">
          <summary>How to do it</summary>
          <ol className="steps">
            {steps.map((step, index) => (
              <li key={index}>{step}</li>
            ))}
          </ol>
        </details>
      ) : null}
    </section>
  );
}
