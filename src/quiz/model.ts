import raw from '../data/questions.json';

export type Category = 'literary-terms' | 'characters' | 'matching' | 'hamlet-plot';

export interface ChoiceQuestion {
  id: number;
  category: Category;
  type: 'choice';
  question: string;
  choices: string[];
  correct: number;
  lockOrder?: boolean;
  passage?: string;
}

export interface MatchPair {
  prompt: string;
  answer: string;
}

export interface MatchQuestion {
  id: number;
  category: Category;
  type: 'match';
  question: string;
  pairs: MatchPair[];
}

export type Question = ChoiceQuestion | MatchQuestion;

export const QUESTIONS: Question[] = raw as Question[];
export const QUESTION_BY_ID = new Map<number, Question>(QUESTIONS.map((q) => [q.id, q]));

export const CATEGORIES: Category[] = ['literary-terms', 'characters', 'hamlet-plot', 'matching'];
export const CATEGORY_LABEL: Record<Category, string> = {
  'literary-terms': 'Literary terms',
  characters: 'Characters',
  'hamlet-plot': 'Plot',
  matching: 'Matching',
};

export type FilterKey = Category | 'missed';
export const FILTER_LABEL: Record<FilterKey, string> = { ...CATEGORY_LABEL, missed: 'Only what I missed' };

export type Rng = () => number;

export function shuffle<T>(arr: readonly T[], rng: Rng = Math.random): T[] {
  const a = arr.slice();
  for (let i = a.length - 1; i > 0; i--) {
    const j = Math.floor(rng() * (i + 1));
    [a[i], a[j]] = [a[j], a[i]];
  }
  return a;
}

export interface ShuffledChoices {
  /** Choice texts in display order. */
  choices: string[];
  /** Index (in display order) of the correct answer. */
  correct: number;
  /** order[displayIndex] = original index in q.choices */
  order: number[];
}

/** Shuffle answers unless lockOrder is set. Never changes which answer is correct. */
export function shuffleChoices(q: ChoiceQuestion, rng: Rng = Math.random): ShuffledChoices {
  const idx = q.choices.map((_, i) => i);
  const order = q.lockOrder ? idx : shuffle(idx, rng);
  return {
    choices: order.map((i) => q.choices[i]),
    correct: order.indexOf(q.correct),
    order,
  };
}

/** Unique character names for a match question (shuffled). */
export function matchAnswers(q: MatchQuestion, rng: Rng = Math.random): string[] {
  const uniq = Array.from(new Set(q.pairs.map((p) => p.answer)));
  return shuffle(uniq, rng);
}

export function correctAnswerText(q: Question): string {
  if (q.type === 'choice') return q.choices[q.correct];
  return q.pairs.map((p) => `${p.prompt} → ${p.answer}`).join('\n');
}

export function questionTextLength(q: Question): number {
  if (q.type === 'choice') {
    return q.question.length + q.choices.reduce((n, c) => n + c.length, 0) + (q.passage ? q.passage.length * 0.5 : 0);
  }
  return q.question.length + q.pairs.reduce((n, p) => n + p.prompt.length + p.answer.length, 0);
}

export function filterQuestions(filters: FilterKey[], missedEver: Set<number>, all: Question[] = QUESTIONS): Question[] {
  const cats = filters.filter((f): f is Category => f !== 'missed');
  const onlyMissed = filters.includes('missed');
  return all.filter((q) => {
    if (cats.length > 0 && !cats.includes(q.category)) return false;
    if (onlyMissed && !missedEver.has(q.id)) return false;
    return true;
  });
}

/** Validate the data set. Returns a list of problems (empty when valid). */
export function validateQuestions(all: Question[]): string[] {
  const problems: string[] = [];
  const ids = new Set<number>();
  for (const q of all) {
    if (ids.has(q.id)) problems.push(`duplicate id ${q.id}`);
    ids.add(q.id);
    if (!CATEGORIES.includes(q.category)) problems.push(`${q.id}: bad category ${q.category}`);
    if (q.type === 'choice') {
      if (!Array.isArray(q.choices) || q.choices.length < 2) problems.push(`${q.id}: too few choices`);
      if (!Number.isInteger(q.correct) || q.correct < 0 || q.correct >= q.choices.length)
        problems.push(`${q.id}: correct index ${q.correct} out of range`);
    } else if (q.type === 'match') {
      if (!Array.isArray(q.pairs) || q.pairs.length === 0) problems.push(`${q.id}: no pairs`);
      for (const p of q.pairs ?? []) {
        if (!p.prompt || !p.answer) problems.push(`${q.id}: empty pair`);
      }
    } else {
      problems.push(`${(q as Question).id}: unknown type`);
    }
  }
  return problems;
}
