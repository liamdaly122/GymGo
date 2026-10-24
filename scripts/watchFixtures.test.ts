import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import { parseStartLayout } from '../src/domain/startLayout';
import type { WatchContext, WatchEvent } from '../src/domain/watchProtocol';
import { watchFixtures } from './watchFixtures';

/**
 * The watch's Swift port is tested against fixtures/watch/. If the TypeScript
 * rules change and the files are not rebuilt, the two sides would quietly
 * disagree; this fails instead. Run `npm run fixtures:watch`.
 */
describe('the watch fixtures', () => {
  for (const [name, cases] of Object.entries(watchFixtures())) {
    it(`${name} matches what the TypeScript rules answer today`, () => {
      const onDisk = JSON.parse(readFileSync(resolve(import.meta.dirname, '../fixtures/watch', name), 'utf8'));
      expect(onDisk).toEqual(JSON.parse(JSON.stringify(cases)));
    });
  }
});

/** The protocol cases have to be ones the phone could really send and apply. */
describe('the protocol fixtures', () => {
  const fixtures = watchFixtures();
  const contexts = fixtures['context.json'] as Array<{ name: string; context: WatchContext }>;
  const events = fixtures['events.json'] as WatchEvent[];

  it('offer ready sessions whose layout is the session its snapshot shows', () => {
    // Today's, and the same session waiting until after a holiday.
    const ready = contexts.map(({ context }) => context.home.ready).filter((value) => value !== null);
    expect(ready).toHaveLength(2);
    for (const offer of ready) {
      const layout = parseStartLayout(JSON.parse(offer!.layout))!;
      expect(layout).not.toBeNull();
      expect(offer!.snapshot.workoutId).toBe(layout.workoutId);
      expect(offer!.snapshot.sets.map((set) => set.id).sort()).toEqual(
        layout.exercises.flatMap((entry) => entry.sets.map((set) => set.id)).sort(),
      );
      expect(offer!.exercises).toHaveLength(layout.exercises.length);
    }
  });

  it('keep ready set only in the ready state, and the live workout out of it', () => {
    for (const { name, context } of contexts) {
      expect(context.home.state === 'ready', name).toBe(context.home.ready !== null);
      if (context.live) expect(context.home.ready, name).toBeNull();
      expect(context.home.week.length === 0 || context.home.week.length === 7, name).toBe(true);
    }
    expect(contexts.some(({ context }) => context.phoneClaim !== null && context.home.closed.length > 0)).toBe(true);
  });

  it('hold one event of every kind, the start echoing the ready layout and the finish carrying its sets', () => {
    expect(events.map((event) => event.kind).sort()).toEqual(['completeSet', 'discard', 'finish', 'rateSet', 'skipRest', 'startWorkout']);
    const ready = contexts.find(({ context }) => context.home.ready)!.context.home.ready!;
    const start = events.find((event) => event.kind === 'startWorkout')!;
    expect(start.layout).toBe(ready.layout);
    expect(start.workoutId).toBe(ready.snapshot.workoutId);
    const finish = events.find((event) => event.kind === 'finish')!;
    expect(finish.sets!.length).toBeGreaterThan(0);
    expect(finish.sets!.every((set) => (set.kind === 'completeSet' || set.kind === 'rateSet') && set.workoutId === finish.workoutId)).toBe(true);
    // A rating follows its set, and names a set the ready session lays out, with an answer the phone offers.
    const setIds = ready.snapshot.sets.map((set) => set.id);
    for (const rating of [...events, ...finish.sets!].filter((event) => event.kind === 'rateSet')) {
      expect(setIds, rating.id).toContain(rating.setId);
      expect([0, 1, 2, 3, 4], rating.id).toContain(rating.rir);
    }
    const carried = finish.sets!.map((set) => set.kind);
    expect(carried.indexOf('completeSet')).toBeLessThan(carried.indexOf('rateSet'));
    for (const event of [...events, ...finish.sets!]) expect(Number.isNaN(Date.parse(event.at)), event.id).toBe(false);
  });

  it('start on a rough day the ready session really offers, which a pick changes', () => {
    const start = events.find((event) => event.kind === 'startWorkout')!;
    expect(start.readiness).toBe('low');
    const ready = contexts.find(({ context }) => context.home.ready)!.context.home.ready!;
    expect(ready.snapshot.sets.some((set) => set.rough)).toBe(true);
    expect(Object.values(ready.snapshot.lifts).some((lift) => lift.roughPlan)).toBe(true);
    const picks = fixtures['readiness.json'] as Array<{ name: string; rough: unknown; plain: unknown }>;
    for (const pick of picks) expect(pick.rough, pick.name).not.toEqual(pick.plain);
  });
});
