import { CONFIG } from '../config';
import { CATEGORIES, type Category, type FilterKey, type Question, type Rng, shuffle } from './model';

export type Mode = 'study' | 'arcade' | 'test';

export const MODE_INFO: Record<Mode, { label: string; blurb: string }> = {
  study: { label: 'Study', blurb: 'No timer. Anything you miss comes back until you get it right twice.' },
  arcade: { label: 'Arcade', blurb: 'Timer, combo multiplier, 3 shields and a boss wave every 20 questions.' },
  test: { label: 'Test run', blurb: 'Every selected question once. No hints. Score at the end.' },
};

export interface CategoryStat {
  right: number;
  wrong: number;
}

export interface SessionData {
  version: 1;
  mode: Mode;
  filters: FilterKey[];
  /** Upcoming question ids. queue[0] is the current question. */
  queue: number[];
  /** Study mode: correct answers still needed per id. */
  need: Record<number, number>;
  total: number;
  completed: number;
  answered: number;
  right: number;
  wrong: number;
  score: number;
  streak: number;
  bestStreak: number;
  shields: number;
  sinceBoss: number;
  bossLeft: number;
  stats: Record<Category, CategoryStat>;
  /** Ids missed at least once this run, in order. */
  missed: number[];
  /** Ids answered right on the first try this run. */
  firstTryRight: number[];
  /** Ids seen at least once. */
  seen: number[];
  over: boolean;
  gameOver: boolean;
  startedAt: number;
}

export function createSession(mode: Mode, filters: FilterKey[], questions: Question[], rng: Rng = Math.random): SessionData {
  const stats = {} as Record<Category, CategoryStat>;
  for (const c of CATEGORIES) stats[c] = { right: 0, wrong: 0 };
  const queue = shuffle(
    questions.map((q) => q.id),
    rng,
  );
  const need: Record<number, number> = {};
  for (const id of queue) need[id] = 1;
  return {
    version: 1,
    mode,
    filters,
    queue,
    need,
    total: queue.length,
    completed: 0,
    answered: 0,
    right: 0,
    wrong: 0,
    score: 0,
    streak: 0,
    bestStreak: 0,
    shields: mode === 'arcade' ? CONFIG.quiz.arcadeShields : 0,
    sinceBoss: 0,
    bossLeft: 0,
    stats,
    missed: [],
    firstTryRight: [],
    seen: [],
    over: queue.length === 0,
    gameOver: false,
    startedAt: Date.now(),
  };
}

export function currentId(s: SessionData): number | null {
  return s.over || s.queue.length === 0 ? null : s.queue[0];
}

/** Combo multiplier (Arcade only): x1, then +0.5 every 3 in a row, up to x4. */
export function multiplier(s: SessionData): number {
  if (s.mode !== 'arcade') return 1;
  return Math.min(4, 1 + Math.floor(s.streak / 3) * 0.5);
}

export function isBossQuestion(s: SessionData): boolean {
  return s.mode === 'arcade' && s.bossLeft > 0;
}

/** Put `id` back into the queue 5–8 questions later (or at the end if the queue is shorter). */
export function requeue(queue: number[], id: number, rng: Rng = Math.random): number {
  const { requeueMin, requeueMax } = CONFIG.quiz;
  const later = requeueMin + Math.floor(rng() * (requeueMax - requeueMin + 1));
  const pos = Math.min(later - 1, queue.length);
  queue.splice(pos, 0, id);
  return pos;
}

export interface AnswerResult {
  points: number;
  requeued: boolean;
  bossStarted: boolean;
  finished: boolean;
}

/**
 * Record the outcome for the current question (queue[0]).
 * `basePoints` already includes the weapon bonus.
 */
export function recordAnswer(
  s: SessionData,
  q: Question,
  correct: boolean,
  basePoints = 100,
  rng: Rng = Math.random,
): AnswerResult {
  if (s.queue[0] !== q.id) throw new Error(`question ${q.id} is not current`);
  s.queue.shift();
  const firstSeen = !s.seen.includes(q.id);
  if (firstSeen) s.seen.push(q.id);
  s.answered++;
  const wasBoss = isBossQuestion(s);
  let requeued = false;
  let points = 0;

  if (correct) {
    s.right++;
    s.stats[q.category].right++;
    s.streak++;
    s.bestStreak = Math.max(s.bestStreak, s.streak);
    if (firstSeen) s.firstTryRight.push(q.id);
    points = Math.round(basePoints * multiplier(s) * (wasBoss ? 2 : 1));
    s.score += points;
    if (s.mode === 'study') {
      s.need[q.id] = (s.need[q.id] ?? 1) - 1;
      if (s.need[q.id] > 0) {
        requeue(s.queue, q.id, rng);
        requeued = true;
      }
    }
  } else {
    s.wrong++;
    s.stats[q.category].wrong++;
    s.streak = 0;
    if (!s.missed.includes(q.id)) s.missed.push(q.id);
    if (s.mode === 'study') {
      s.need[q.id] = 2; // must now get it right twice
      requeue(s.queue, q.id, rng);
      requeued = true;
    } else if (s.mode === 'arcade') {
      s.shields--;
      requeue(s.queue, q.id, rng);
      requeued = true;
      if (s.shields <= 0) {
        s.gameOver = true;
        s.over = true;
      }
    }
  }
  if (!requeued) s.completed++;

  let bossStarted = false;
  if (s.mode === 'arcade') {
    if (wasBoss) s.bossLeft--;
    s.sinceBoss++;
    if (s.sinceBoss >= CONFIG.quiz.bossEvery && s.bossLeft === 0) {
      s.sinceBoss = 0;
      s.bossLeft = CONFIG.quiz.bossWaveSize;
      bossStarted = true;
    }
  }
  if (s.queue.length === 0) s.over = true;
  return { points, requeued, bossStarted, finished: s.over };
}

export function accuracy(stat: CategoryStat): number | null {
  const n = stat.right + stat.wrong;
  return n === 0 ? null : stat.right / n;
}

// ---------- persistence ----------

const SESSION_KEY = 'hamletBlaster.session.v1';
const PROGRESS_KEY = 'hamletBlaster.progress.v1';

export interface Progress {
  missedEver: number[];
  crossbowUnlocked: boolean;
  bestStreak: number;
  bestScore: number;
}

function storage(): Storage | null {
  try {
    return typeof localStorage === 'undefined' ? null : localStorage;
  } catch {
    return null;
  }
}

export function saveSession(s: SessionData | null): void {
  const st = storage();
  if (!st) return;
  if (!s || s.over) st.removeItem(SESSION_KEY);
  else st.setItem(SESSION_KEY, JSON.stringify(s));
}

export function loadSession(): SessionData | null {
  const st = storage();
  if (!st) return null;
  try {
    const s = JSON.parse(st.getItem(SESSION_KEY) ?? 'null') as SessionData | null;
    if (!s || s.version !== 1 || s.over || !Array.isArray(s.queue) || s.queue.length === 0) return null;
    return s;
  } catch {
    return null;
  }
}

export function loadProgress(): Progress {
  const def: Progress = { missedEver: [], crossbowUnlocked: false, bestStreak: 0, bestScore: 0 };
  const st = storage();
  if (!st) return def;
  try {
    return { ...def, ...(JSON.parse(st.getItem(PROGRESS_KEY) ?? '{}') as Partial<Progress>) };
  } catch {
    return def;
  }
}

export function saveProgress(p: Progress): void {
  storage()?.setItem(PROGRESS_KEY, JSON.stringify(p));
}
