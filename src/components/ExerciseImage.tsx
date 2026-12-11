import { useState } from 'react';
import manifest from '@/db/image-manifest.json';
import type { AnimatedExercise } from '@/domain/animations/resolve';
import ExerciseFigure from './ExerciseFigure';

const AVAILABLE = new Set(manifest as string[]);

/**
 * A photo where we have one, the drawn figure where we do not.
 *
 * Photos are bundled for the lifts any generated plan can show, so a plan is
 * never a wall of grey boxes, while the long tail of the 675-exercise library
 * costs the install nothing. Everything else gets the figure in its worked
 * position (`ExerciseFigure`): drawn rather than fetched, so it works offline
 * and cannot flash, and it shows the lift where the old tile showed initials.
 */
export default function ExerciseImage({
  exercise,
  className = '',
  rounded = 'rounded-lg',
}: {
  exercise: AnimatedExercise & { source_id: string | null };
  className?: string;
  rounded?: string;
}) {
  const [failed, setFailed] = useState(false);
  const sourceId = exercise.source_id;
  const hasPhoto = sourceId !== null && AVAILABLE.has(sourceId) && !failed;

  if (hasPhoto) {
    return (
      <img
        src={`/exercise-images/${sourceId}.webp`}
        alt=""
        aria-hidden="true"
        loading="lazy"
        decoding="async"
        onError={() => setFailed(true)}
        className={`bg-raised object-cover ${rounded} ${className}`}
      />
    );
  }

  return <ExerciseFigure exercise={exercise} className={`${rounded} ${className}`} />;
}
