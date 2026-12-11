import { createElement, memo, useEffect, useMemo, useRef, useState } from 'react';
import { drawScene, type Scene } from '@/domain/animations/draw';
import { poseAt, stillPose } from '@/domain/animations/pose';
import { animationFor, type AnimatedExercise } from '@/domain/animations/resolve';

/**
 * The drawn figure performing an exercise: still, or moving through the lift.
 *
 * Drawn, never fetched, so it works with the network cut and costs the
 * install nothing per exercise. The shapes and the movement come from
 * `src/domain/animations`; this only puts them on screen.
 *
 * Three things keep a list of 675 of these cheap:
 * - a figure is only in the page while it is near the screen;
 * - every moving figure shares one clock, so there is one animation frame
 *   callback however many are in view, and it stops while the app is hidden;
 * - a frame writes only the numbers that changed, straight to the SVG, with
 *   no React render.
 */

type Tick = (seconds: number) => void;
const ticks = new Set<Tick>();
let frame = 0;
let listening = false;

function loop(now: number) {
  frame = 0;
  if (document.hidden || ticks.size === 0) return;
  const seconds = now / 1000;
  for (const tick of ticks) tick(seconds);
  frame = requestAnimationFrame(loop);
}

function wake() {
  if (frame === 0 && ticks.size > 0 && !document.hidden) frame = requestAnimationFrame(loop);
}

function onTick(tick: Tick): () => void {
  if (!listening) {
    listening = true;
    document.addEventListener('visibilitychange', wake);
  }
  ticks.add(tick);
  wake();
  return () => {
    ticks.delete(tick);
  };
}

const watched = new WeakMap<Element, (near: boolean) => void>();
let observer: IntersectionObserver | null = null;

/** Tells one element when it comes near the screen and when it leaves. */
function watch(element: Element, report: (near: boolean) => void): () => void {
  if (typeof IntersectionObserver === 'undefined') {
    report(true);
    return () => {};
  }
  observer ??= new IntersectionObserver(
    (entries) => {
      for (const entry of entries) watched.get(entry.target)?.(entry.isIntersecting);
    },
    { rootMargin: '160px 0px' },
  );
  watched.set(element, report);
  observer.observe(element);
  return () => {
    watched.delete(element);
    observer?.unobserve(element);
  };
}

const prefersStill = () =>
  typeof window !== 'undefined' && window.matchMedia?.('(prefers-reduced-motion: reduce)').matches === true;

function ExerciseFigure({
  exercise,
  moving = false,
  className = '',
}: {
  exercise: AnimatedExercise;
  /** Performs the lift on a loop. Still otherwise, and always still for reduced motion. */
  moving?: boolean;
  className?: string;
}) {
  const box = useRef<HTMLDivElement>(null);
  const svg = useRef<SVGSVGElement>(null);
  const [near, setNear] = useState(false);

  const { name, equipment, movement_pattern: pattern, primary_muscle: muscle } = exercise;
  const animation = useMemo(
    () => animationFor({ name, equipment, movement_pattern: pattern, primary_muscle: muscle }),
    [name, equipment, pattern, muscle],
  );
  const scene = useMemo<Scene>(
    () => ({ view: animation.move.view, kit: animation.move.kit, hot: animation.hot, floor: animation.move.floor }),
    [animation],
  );
  const still = useMemo(() => drawScene(scene, stillPose(animation.move)), [scene, animation]);

  useEffect(() => {
    const element = box.current;
    return element ? watch(element, setNear) : undefined;
  }, []);

  useEffect(() => {
    const node = svg.current;
    if (!near || !moving || !node || prefersStill()) return undefined;
    // What each shape last had written to it, so a frame touches only what moved.
    const last: Array<Record<string, number | string>> = [];
    return onTick((seconds) => {
      const shapes = drawScene(scene, poseAt(animation.move, seconds));
      const elements = node.children;
      for (let index = 0; index < shapes.length; index += 1) {
        const element = elements[index];
        if (!element) continue;
        const attrs = shapes[index]!.attrs;
        const before = (last[index] ??= {});
        for (const key in attrs) {
          const value = attrs[key]!;
          if (before[key] === value) continue;
          before[key] = value;
          element.setAttribute(key, String(value));
        }
      }
    });
  }, [near, moving, scene, animation]);

  return (
    <div ref={box} className={`fig ${className}`} aria-hidden="true">
      {near ? (
        <svg ref={svg} viewBox={`${animation.frame[0]} ${animation.frame[1]} ${animation.frame[2]} ${animation.frame[2]}`} focusable="false">
          {still.map((shape, index) => createElement(shape.tag, { key: index, className: shape.cls, ...shape.attrs }))}
        </svg>
      ) : null}
    </div>
  );
}

export default memo(ExerciseFigure);
