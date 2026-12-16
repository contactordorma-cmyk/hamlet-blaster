import { describe, expect, it } from 'vitest';
import {
  QUESTIONS, type ChoiceQuestion, type MatchQuestion, filterQuestions, matchAnswers,
  shuffleChoices, validateQuestions,
} from '../src/quiz/model';

function seeded(seed: number) {
  let s = seed >>> 0;
  return () => {
    s = (s * 1664525 + 1013904223) >>> 0;
    return s / 2 ** 32;
  };
}

describe('question data', () => {
  it('has exactly 80 questions with ids 1..80', () => {
    expect(QUESTIONS).toHaveLength(80);
    expect(QUESTIONS.map((q) => q.id)).toEqual(Array.from({ length: 80 }, (_, i) => i + 1));
  });

  it('passes validation', () => {
    expect(validateQuestions(QUESTIONS)).toEqual([]);
  });

  it('every choice question has a valid correct index', () => {
    const choice = QUESTIONS.filter((q): q is ChoiceQuestion => q.type === 'choice');
    expect(choice.length).toBe(76);
    for (const q of choice) {
      expect(Number.isInteger(q.correct), `q${q.id}`).toBe(true);
      expect(q.correct, `q${q.id}`).toBeGreaterThanOrEqual(0);
      expect(q.correct, `q${q.id}`).toBeLessThan(q.choices.length);
      expect([3, 4, 5]).toContain(q.choices.length);
    }
  });

  it('every match question has pairs, and every pair has a prompt and an answer', () => {
    const match = QUESTIONS.filter((q): q is MatchQuestion => q.type === 'match');
    expect(match.map((q) => q.id)).toEqual([37, 38, 39, 40]);
    for (const q of match) {
      expect(q.pairs.length, `q${q.id}`).toBeGreaterThan(0);
      for (const p of q.pairs) {
        expect(p.prompt.length).toBeGreaterThan(0);
        expect(p.answer.length).toBeGreaterThan(0);
      }
      // every answer appears among the targets
      const answers = matchAnswers(q, seeded(1));
      for (const p of q.pairs) expect(answers).toContain(p.answer);
    }
  });

  it('spot-checks the data is verbatim', () => {
    const q68 = QUESTIONS[67] as ChoiceQuestion;
    expect(q68.choices[0]).toBe(
      'They will challenge Hamlet to a contest of sword-fighting with Laertes, during which Claudius will poison Hamlet’s wine and Laertes will put poison on his sword.',
    );
    const q65 = QUESTIONS[64] as ChoiceQuestion;
    expect(q65.passage?.split('\n')).toHaveLength(18);
    expect(q65.correct).toBe(2);
  });

  it('lockOrder questions all contain "All of the above" / "None of the above" style answers', () => {
    for (const q of QUESTIONS) {
      if (q.type === 'choice' && q.lockOrder) {
        expect(q.choices.some((c) => /of the above|all of these/i.test(c)), `q${q.id}`).toBe(true);
      }
    }
  });
});

describe('shuffling', () => {
  it('never changes which answer is correct (1000 seeds x all questions)', () => {
    for (let seed = 1; seed <= 1000; seed++) {
      const rng = seeded(seed);
      for (const q of QUESTIONS) {
        if (q.type !== 'choice') continue;
        const s = shuffleChoices(q, rng);
        expect(s.choices[s.correct]).toBe(q.choices[q.correct]);
        expect([...s.choices].sort()).toEqual([...q.choices].sort());
        expect(s.order[s.correct]).toBe(q.correct);
      }
    }
  });

  it('keeps lockOrder questions in their original order', () => {
    const rng = seeded(7);
    for (const q of QUESTIONS) {
      if (q.type === 'choice' && q.lockOrder) {
        for (let i = 0; i < 20; i++) expect(shuffleChoices(q, rng).choices).toEqual(q.choices);
      }
    }
  });

  it('actually shuffles questions without lockOrder', () => {
    const q = QUESTIONS[0] as ChoiceQuestion;
    const rng = seeded(3);
    const seen = new Set<string>();
    for (let i = 0; i < 50; i++) seen.add(shuffleChoices(q, rng).choices.join('|'));
    expect(seen.size).toBeGreaterThan(5);
  });
});

describe('filters', () => {
  it('filters by category and by missed', () => {
    expect(filterQuestions([], new Set())).toHaveLength(80);
    expect(filterQuestions(['matching'], new Set())).toHaveLength(4);
    expect(filterQuestions(['characters'], new Set())).toHaveLength(2);
    expect(filterQuestions(['literary-terms'], new Set())).toHaveLength(34);
    expect(filterQuestions(['hamlet-plot'], new Set())).toHaveLength(40);
    expect(filterQuestions(['missed'], new Set([3, 39, 68])).map((q) => q.id)).toEqual([3, 39, 68]);
    expect(filterQuestions(['matching', 'missed'], new Set([3, 39, 68])).map((q) => q.id)).toEqual([39]);
  });
});
