/**
 * Which movement an exercise is drawn as.
 *
 * Read off the name first, most specific first, because the name says the
 * most: "Incline Dumbbell Press" is a bench press, on an incline, with
 * dumbbells. Only a name no rule knows falls back on the movement pattern
 * and the muscle, which every exercise has, so a custom exercise still gets
 * the right kind of movement. `animations.test.ts` holds every seeded
 * exercise to a rule: none of the library may reach the fallback.
 */
import type { Equipment, MovementPattern, Muscle } from '../types';
import { drawScene, type Part } from './draw';
import { BUILDERS, type Load, type MoveName, type Options } from './moves';
import { build, poseAt, type Move } from './pose';

export interface AnimatedExercise {
  name: string;
  equipment: Equipment;
  movement_pattern: MovementPattern;
  primary_muscle: Muscle | string;
}

export interface MovePick {
  move: MoveName;
  load: Load;
  options: Options;
  /** False when no rule knew the name and the pattern and muscle chose. */
  named: boolean;
}

type Rule = [RegExp, MoveName, (Options & { load?: Load })?];

/**
 * Most specific first. Matched against the name in lower case with every
 * run of punctuation turned into one space: "Push-Ups" is "push ups".
 */
const RULES: Rule[] = [
  // Names a broader rule further down would misread.
  [/push up to side plank|bodyweight flyes/, 'pushUp'],
  [/standing concentration curl/, 'curl'],
  [/curl over incline bench/, 'curl', { style: 'preacher' }],
  [/incline bench pull/, 'row', { style: 'incline' }],
  [/straight raises on incline/, 'frontRaise'],
  [/front squat|front barbell squat to a bench/, 'squat', { style: 'front' }],
  [/one leg barbell squat/, 'lunge', { style: 'bulgarian' }],
  [/sled row/, 'row', { load: 'band' }],
  [/slam/, 'woodchop'],

  // Strongman, carries and the one-offs, before a word in them reads as a lift.
  [/atlas stone|keg load|sandbag load|tire flip/, 'loadLift'],
  [/turkish get up/, 'getUp'],
  [/battling ropes/, 'ropes'],
  [/farmer|rickshaw carry|power stairs/, 'carry'],
  [/yoke walk|conan/, 'carry', { style: 'yoke' }],
  [/sled push/, 'carry', { style: 'push' }],
  [/sled overhead backward walk/, 'carry', { style: 'overhead' }],
  [/\bdrags?\b(?! curl)/, 'carry', { style: 'drag' }],
  [/linear jammer/, 'pushPress'],
  [/wind sprints/, 'legRaise', { style: 'knee' }],
  [/rope climb|london bridges|muscle up/, 'pullUp'],
  [/crucifix|^iron cross/, 'hold', { style: 'cross' }],
  [/plate pinch|hand squeeze/, 'hold'],
  [/balance board|downward facing balance/, 'hold', { style: 'balance' }],
  [/car drivers/, 'hold', { style: 'front', load: 'plate' }],
  [/wrist roller/, 'wristRoller'],
  [/svend press/, 'pallof', { load: 'plate' }],
  [/pallof/, 'pallof'],
  [/windmill|bent press/, 'windmill'],
  [/figure 8|pass between the legs/, 'deadlift', { style: 'romanian', one: true }],
  [/pirate ships|landmine 180|spell caster/, 'woodchop', { style: 'lift' }],

  // Core.
  [/suspended fallout/, 'rollout', { style: 'strap' }],
  [/ab roller|rollout/, 'rollout'],
  [/russian twists?|plate twist|barbell twist/, 'twist'],
  [/ab crunch machine|cable seated crunch/, 'crunch', { style: 'seated' }],
  [/cable crunch|rope crunch/, 'crunch', { style: 'cable' }],
  [/decline (oblique )?crunch/, 'crunch', { style: 'decline' }],
  [/parallel bars|gorilla chin/, 'legRaise', { style: 'knee' }],
  [/reverse crunch|hip raise|^bottoms up$/, 'crunch', { style: 'reverse' }],
  [/exercise ball pull in|spider crawl/, 'pushUp', { style: 'climber' }],
  [/pull in|leg tucks/, 'legRaise', { style: 'tuck' }],
  [/hanging (leg raise|pike)/, 'legRaise', { style: 'hanging' }],
  [/flat bench lying leg raise/, 'legRaise', { style: 'bench' }],
  [/side jackknife|heel touchers|elbow to knee|oblique crunch|cross body crunch/, 'crunch', { style: 'oblique' }],
  [/jackknife|cocoons/, 'legRaise', { style: 'vup' }],
  [/air bike/, 'cycle'],
  [/dead bug/, 'cycle', { style: 'deadbug' }],
  [/flutter kicks/, 'backExtension', { style: 'reverse' }],
  [/butt ups/, 'plank', { style: 'pike' }],
  [/side bridge/, 'plank', { style: 'side' }],
  [/\bplank$/, 'plank'],
  [/side bends?/, 'sideBend'],
  [/standing cable lift/, 'woodchop', { style: 'lift' }],
  [/wood chop|judo flip/, 'woodchop'],
  [/exercise ball crunch/, 'crunch', { style: 'ball' }],
  [/sit ups?|otis up/, 'crunch', { style: 'situp' }],
  [/crunch/, 'crunch'],
  [/neck exercise sides/, 'neck', { style: 'side' }],
  [/neck (exercise|resistance)/, 'neck'],

  // Legs.
  [/calf press on the leg press|calf press/, 'legPress', { style: 'calf' }],
  [/leg press|lying machine squat/, 'legPress'],
  [/calf raises?/, 'calfRaise'],
  [/leg extensions?/, 'legExtension'],
  [/lying leg curls?|prone manual hamstring/, 'lyingLegCurl'],
  [/seated (leg curl|band hamstring curl)/, 'legExtension', { style: 'curl' }],
  [/standing leg curl/, 'standingLegCurl'],
  [/ball leg curl|hamstring slides/, 'ballLegCurl'],
  [/glute ham raise/, 'gluteHamRaise'],
  [/thigh abductor/, 'thighMachine'],
  [/thigh adductor/, 'thighMachine', { style: 'adduct' }],
  [/hip adductions?/, 'legSwing', { style: 'adduct' }],
  [/monster walk/, 'sideStep'],
  [/^leg lift/, 'legSwing'],
  [/hip flexion/, 'gluteKickback', { style: 'flexion' }],
  [/hip extension|glute kickback|cable kickback/, 'gluteKickback'],
  [/physioball hip bridge/, 'hipThrust', { style: 'ball' }],
  [/glute bridge|butt lift|hip lift/, 'hipThrust', { style: 'floor' }],
  [/hip thrust/, 'hipThrust'],
  [/pull through/, 'pullThrough'],
  [/good mornings?/, 'goodMorning'],
  [/reverse hyperextension/, 'backExtension', { style: 'reverse' }],
  [/hyperextensions?/, 'backExtension'],
  [/swings?$/, 'swing'],
  [/one legged deadlift/, 'deadlift', { style: 'single' }],
  [/rack pulls?/, 'deadlift', { style: 'rack' }],
  [/romanian|stiff leg/, 'deadlift', { style: 'romanian' }],
  [/deadlifts?|barbell hack squat|jefferson/, 'deadlift'],

  // Olympic lifts, after the deadlifts that share their words.
  [/clean and jerk/, 'olympic', { style: 'cleanJerk' }],
  [/clean and press|log lift|circus bell/, 'olympic', { style: 'cleanPress' }],
  [/thruster/, 'pushPress', { style: 'thruster' }],
  [/snatch balance/, 'squat', { style: 'overhead' }],
  [/(snatch|clean) (pull|shrug)/, 'olympic', { style: 'pull' }],
  [/high pull\b/, 'olympic', { style: 'highPull' }],
  [/snatch/, 'olympic', { style: 'snatch' }],
  [/jerk dip squat/, 'squat', { style: 'front' }],
  [/jerk/, 'olympic', { style: 'jerk' }],
  [/clean|rack delivery/, 'olympic', { style: 'clean' }],
  [/push press/, 'pushPress'],

  // Lunges and squats.
  [/step ups?/, 'lunge', { style: 'stepup' }],
  [/single leg split squat|suspended split squat|elevated back lunge/, 'lunge', { style: 'bulgarian' }],
  [/walking lunge/, 'lunge', { style: 'walking' }],
  [/split squat|lunges?\b/, 'lunge'],
  [/kneeling (jump )?squat/, 'kneelingSquat'],
  [/box squat|squat to a bench|chair squat/, 'squat', { style: 'box' }],
  [/jump squat/, 'squat', { style: 'jump' }],
  [/pistol|one leg barbell squat|single leg high box squat/, 'squat', { style: 'pistol' }],
  [/sissy/, 'squat', { style: 'sissy' }],
  [/front (barbell )?squats?|frankenstein/, 'squat', { style: 'front' }],
  [/goblet|plie/, 'squat', { style: 'goblet' }],
  [/overhead (kettlebell )?squats?/, 'squat', { style: 'overhead' }],
  [/zercher/, 'squat', { style: 'zercher' }],
  [/weighted squat/, 'squat', { style: 'body' }],
  [/squats?\b/, 'squat'],

  // Chest.
  [/handstand push ups?/, 'pushUp', { style: 'handstand' }],
  [/incline push up|body tricep press/, 'pushUp', { style: 'incline' }],
  [/feet on an exercise ball/, 'pushUp', { style: 'decline', seated: true }],
  [/feet elevated|decline push up/, 'pushUp', { style: 'decline' }],
  [/push ?ups?|body up|isometric wipers/, 'pushUp'],
  [/bench dips?/, 'dip', { style: 'bench' }],
  [/\bdips?\b/, 'dip'],
  [/straight arm pulldown|cable incline pushdown/, 'pullover', { style: 'standing' }],
  [/pullover/, 'pullover'],
  [/butterfly/, 'fly', { style: 'deck' }],
  [/reverse machine flyes/, 'fly', { style: 'reverse' }],
  [/band pull apart|sled reverse flye/, 'fly', { style: 'apart' }],
  [/rear delt (fly|raise)|rear lateral|reverse flyes|back flyes|bent over low pulley side lateral/, 'lateralRaise', { style: 'bent' }],
  [/low cable crossover/, 'fly', { style: 'low' }],
  [/cross ?over|cable iron cross/, 'fly', { style: 'crossover' }],
  [/fly(e|es)?\b|around the worlds/, 'fly'],
  [/standing cable chest press/, 'chestPressSeated'],
  [/^(leverage|machine).*(chest|bench) press/, 'chestPressSeated', { load: 'machine' }],
  [/skull ?crusher|triceps press to chin|tate press/, 'tricepsExtension', { style: 'lying' }],
  [/incline.*(bench|press|shoulder raise)/, 'benchPress', { style: 'incline' }],
  [/decline.*(bench|press)/, 'benchPress', { style: 'decline' }],
  [/floor press/, 'benchPress', { style: 'floor' }],
  [/bench press|chest press|board press|pin presses|neck press|jm press|chain press|close grip (dumbbell|ez bar) press/, 'benchPress'],

  // Shoulders.
  [/seated triceps press/, 'tricepsExtension', { seated: true }],
  [/shoulder press|military press|arnold|bradford|press behind|cuban press|anti gravity press|(dumbbell|kettlebell) (seated |seesaw )?press|see saw press|para press|palms? in (one arm )?dumbbell press/, 'overheadPress'],
  [/front.*raise|plate raise|single dumbbell raise|straight raises on incline/, 'frontRaise'],
  [/dumbbell raise|upright.*row/, 'uprightRow'],
  [/lateral|deltoid raise|scaption|power partials/, 'lateralRaise'],
  [/middle back shrug/, 'row', { style: 'incline' }],
  [/scapular pull up/, 'pullUp', { style: 'scapular' }],
  [/shrugs?/, 'shrug'],
  [/face pull|rear delt rows|row to neck/, 'facePull'],
  [/internal rotation/, 'rotation', { style: 'internal' }],
  [/external rotation/, 'rotation'],

  // Back.
  [/chin ups?|v bar pull ?up/, 'pullUp', { style: 'close' }],
  [/pull ?ups?|chins?\b/, 'pullUp'],
  [/(close grip|v bar|underhand).*pull ?downs?/, 'pulldown', { style: 'close' }],
  [/pull ?downs?/, 'pulldown'],
  [/inverted row|bodyweight mid row|suspended row/, 'row', { style: 'inverted' }],
  [/renegade/, 'row', { style: 'renegade' }],
  [/high (pulley )?row|elevated cable rows/, 'row', { style: 'high' }],
  [/leverage iso row/, 'row', { style: 'machine' }],
  [/seated.*rows?|shotgun row/, 'row', { style: 'seated' }],
  [/lying t bar row|incline (bench pull|row)|dumbbell incline row|cambered barbell row/, 'row', { style: 'incline' }],
  [/one arm (dumbbell|kettlebell) row|alternating kettlebell row/, 'row', { style: 'bench' }],
  [/rows?\b/, 'row'],

  // Arms.
  [/behind the back wrist curl/, 'wristCurl', { style: 'standing' }],
  [/palms? down.*wrist curl/, 'wristCurl', { style: 'reverse' }],
  [/wrist curl|finger curls|pronation|supination/, 'wristCurl'],
  [/wrist rotations/, 'wristCurl', { style: 'standing' }],
  [/preacher|over incline bench|machine bicep curl/, 'curl', { style: 'preacher' }],
  [/prone incline curl|spider|high bench barbell curl/, 'curl', { style: 'spider' }],
  [/incline.*curls?|against an incline|supine dumbbell curl/, 'curl', { style: 'incline' }],
  [/high cable curls|overhead cable curl/, 'curl', { style: 'high' }],
  [/lying (cable curl|close grip bar curl)/, 'curl', { style: 'lying' }],
  [/hammer/, 'curl', { style: 'hammer' }],
  [/seated.*curl|concentration/, 'curl', { style: 'seated' }],
  [/curls?\b/, 'curl'],
  [/kickback|bent over.*triceps extension/, 'tricepsExtension', { style: 'kickback' }],
  [/cable one arm tricep extension|machine triceps extension|push ?downs?/, 'pushdown'],
  [/incline.*triceps extension/, 'tricepsExtension', { style: 'incline' }],
  [/decline.*triceps extension/, 'tricepsExtension', { style: 'decline' }],
  [/lying.*tricep|triceps extension behind the head|pronated grip/, 'tricepsExtension', { style: 'lying' }],
  [/tricep|chain handle extension/, 'tricepsExtension'],
];

/** The words that say one side works, the sides take turns, and so on. */
const ONE = /\b(one|single) (arm|leg|legged)\b|\bone legged\b/;
const ALTERNATE = /alternat|see ?saw/;
const SEATED = /\bseated\b/;
const HANG = /\bhang\b|from blocks|hanging/;

function normalise(name: string): string {
  return name.toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim();
}

const LOADS: Record<Equipment, Load> = {
  barbell: 'barbell',
  dumbbell: 'dumbbell',
  kettlebell: 'kettlebell',
  cable: 'cable',
  machine: 'machine',
  bands: 'band',
  ez_bar: 'ezbar',
  medicine_ball: 'ball',
  bodyweight: 'none',
  exercise_ball: 'none',
  other: 'none',
};

/** What the exercise is loaded with: its equipment, unless the name is more exact. */
function loadFor(text: string, equipment: Equipment): Load {
  if (/\bez\b/.test(text)) return 'ezbar';
  if (/\bplates?\b/.test(text) && !/plate movers/.test(text)) return 'plate';
  if (/\bbands?\b/.test(text) && equipment !== 'barbell') return 'band';
  if (/kettlebell/.test(text)) return 'kettlebell';
  if (/dumbbell/.test(text)) return 'dumbbell';
  if (/\bcables?\b|pulley/.test(text)) return 'cable';
  if (/smith|leverage|machine/.test(text)) return 'machine';
  if (/weighted/.test(text) && equipment === 'other') return 'plate';
  return LOADS[equipment];
}

/** With no rule for the name: the pattern, then the muscle, decide. */
function fallback(exercise: AnimatedExercise): { move: MoveName; options: Options } {
  const muscle = exercise.primary_muscle;
  switch (exercise.movement_pattern) {
    case 'squat':
      return { move: 'squat', options: {} };
    case 'lunge':
      return { move: 'lunge', options: {} };
    case 'hinge':
      return muscle === 'glutes' ? { move: 'hipThrust', options: {} } : { move: 'deadlift', options: { style: muscle === 'hamstrings' ? 'romanian' : 'floor' } };
    case 'carry':
      return { move: 'carry', options: {} };
    case 'horizontal_push':
      return muscle === 'shoulders' ? { move: 'overheadPress', options: {} } : exercise.equipment === 'bodyweight' ? { move: 'pushUp', options: {} } : { move: 'benchPress', options: {} };
    case 'vertical_push':
      return { move: 'overheadPress', options: {} };
    case 'vertical_pull':
      return exercise.equipment === 'bodyweight' ? { move: 'pullUp', options: {} } : { move: 'pulldown', options: {} };
    case 'horizontal_pull':
      return { move: 'row', options: exercise.equipment === 'cable' || exercise.equipment === 'machine' ? { style: 'seated' } : {} };
    case 'core':
      return { move: muscle === 'lower back' ? 'backExtension' : 'crunch', options: {} };
    default:
      break;
  }
  switch (muscle) {
    case 'biceps':
      return { move: 'curl', options: {} };
    case 'triceps':
      return exercise.equipment === 'cable' ? { move: 'pushdown', options: {} } : { move: 'tricepsExtension', options: {} };
    case 'shoulders':
      return { move: 'lateralRaise', options: {} };
    case 'chest':
      return { move: 'fly', options: {} };
    case 'quadriceps':
      return { move: 'legExtension', options: {} };
    case 'hamstrings':
      return { move: 'lyingLegCurl', options: {} };
    case 'calves':
      return { move: 'calfRaise', options: {} };
    case 'glutes':
      return { move: 'gluteKickback', options: {} };
    case 'forearms':
      return { move: 'wristCurl', options: {} };
    case 'traps':
      return { move: 'shrug', options: {} };
    case 'lats':
      return { move: 'pullover', options: { style: 'standing' } };
    case 'middle back':
      return { move: 'row', options: {} };
    case 'lower back':
      return { move: 'backExtension', options: {} };
    case 'neck':
      return { move: 'neck', options: {} };
    case 'adductors':
      return { move: 'legSwing', options: { style: 'adduct' } };
    case 'abductors':
      return { move: 'legSwing', options: {} };
    default:
      return { move: 'crunch', options: {} };
  }
}

/** Which movement, with what in the hands, in which version. */
export function pickMove(exercise: AnimatedExercise): MovePick {
  const text = normalise(exercise.name);
  const load = loadFor(text, exercise.equipment);
  const flags: Options = {};
  if (ONE.test(text)) flags.one = true;
  if (ALTERNATE.test(text)) flags.alternate = true;
  if (SEATED.test(text)) flags.seated = true;
  if (HANG.test(text)) flags.hang = true;

  for (const [pattern, move, extra] of RULES) {
    if (!pattern.test(text)) continue;
    const { load: forced, ...options } = extra ?? {};
    return { move, load: forced ?? load, options: { ...flags, ...options }, named: true };
  }
  const { move, options } = fallback(exercise);
  return { move, load, options: { ...flags, ...options }, named: false };
}

/** The parts of the figure lit for a muscle. */
const PARTS: Record<string, Part[]> = {
  chest: ['chest'],
  lats: ['chest'],
  'middle back': ['chest'],
  traps: ['neck', 'chest'],
  'lower back': ['belly'],
  abdominals: ['belly'],
  shoulders: ['shoulders'],
  biceps: ['upperArms'],
  triceps: ['upperArms'],
  forearms: ['forearms'],
  quadriceps: ['thighs'],
  hamstrings: ['thighs'],
  adductors: ['thighs'],
  abductors: ['thighs'],
  glutes: ['hips'],
  calves: ['shins'],
  neck: ['neck'],
};

export function partsFor(muscle: string): ReadonlySet<Part> {
  return new Set(PARTS[muscle] ?? []);
}

export interface Animation {
  /** The same for every exercise drawn the same way, so one can stand in for another. */
  key: string;
  move: Move;
  hot: ReadonlySet<Part>;
  /** The square of the grid the movement happens in: left, top and size. */
  frame: readonly [number, number, number];
}

/** The smallest a frame gets, so a figure lying down is not blown up to fill it. */
const SMALLEST_FRAME = 74;
/** What frames the movement: the body and what it lifts, not the towers and cables behind. */
const FRAMED = /fig-(limb|torso|head|plate|bar|weight|ball|box|pad|roller|hub)/;

/**
 * The square around everything the body and its load reach over a whole
 * cycle. A thumbnail drawn on the full grid leaves a standing figure a third
 * of its tile; drawn on this it fills it.
 */
function frameFor(move: Move): readonly [number, number, number] {
  let left = Infinity;
  let top = Infinity;
  let right = -Infinity;
  let bottom = -Infinity;
  const take = (x: number, y: number, reach: number) => {
    left = Math.min(left, x - reach);
    right = Math.max(right, x + reach);
    top = Math.min(top, y - reach);
    bottom = Math.max(bottom, y + reach);
  };
  const scene = { view: move.view, kit: move.kit, hot: new Set<Part>(), floor: move.floor };
  for (let step = 0; step < 16; step += 1) {
    for (const shape of drawScene(scene, poseAt(move, (move.length * step) / 16))) {
      if (!FRAMED.test(shape.cls)) continue;
      const a = shape.attrs as Record<string, number>;
      if (shape.tag === 'line') {
        take(a.x1!, a.y1!, 3);
        take(a.x2!, a.y2!, 3);
      } else if (shape.tag === 'circle') {
        take(a.cx!, a.cy!, a.r!);
      } else if (shape.tag === 'rect') {
        take(a.x!, a.y!, 0);
        take(a.x! + a.width!, a.y! + a.height!, 0);
      }
    }
  }
  const size = Math.min(124, Math.max(SMALLEST_FRAME, Math.max(right - left, bottom - top) + 10));
  const clamp = (start: number) => Math.min(122 - size, Math.max(-2, start));
  const round = (value: number) => Math.round(value * 10) / 10;
  return [round(clamp((left + right - size) / 2)), round(clamp((top + bottom - size) / 2)), round(size)];
}

const built = new Map<string, { move: Move; frame: readonly [number, number, number] }>();

/** The animation for an exercise. Built once per movement, load and version. */
export function animationFor(exercise: AnimatedExercise): Animation {
  const pick = pickMove(exercise);
  const key = `${pick.move}|${pick.load}|${Object.entries(pick.options)
    .filter(([, value]) => value !== undefined && value !== false)
    .map(([name, value]) => `${name}=${String(value)}`)
    .sort()
    .join(',')}`;
  let made = built.get(key);
  if (!made) {
    const move = build(BUILDERS[pick.move](pick.load, pick.options));
    made = { move, frame: frameFor(move) };
    built.set(key, made);
  }
  return { key, move: made.move, frame: made.frame, hot: partsFor(exercise.primary_muscle) };
}
