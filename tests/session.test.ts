import { describe, expect, it } from 'vitest';
import { QUESTIONS, QUESTION_BY_ID } from '../src/quiz/model';
import { createSession, currentId, recordAnswer } from '../src/quiz/session';

const rng = (() => { let s = 42; return () => ((s = (s * 1103515245 + 12345) % 2 ** 31) / 2 ** 31); })();

describe('session rules', () => {
  it('test run asks all 80 exactly once with no requeue', () => {
    const s = createSession('test', [], QUESTIONS, rng);
    const asked: number[] = [];
    let i = 0;
    while (!s.over) {
      const id = currentId(s)!;
      asked.push(id);
      recordAnswer(s, QUESTION_BY_ID.get(id)!, i++ % 3 !== 0, 100, rng);
    }
    expect(asked).toHaveLength(80);
    expect(new Set(asked).size).toBe(80);
    expect(s.right + s.wrong).toBe(80);
  });

  it('a wrong answer comes back 5 to 8 questions later', () => {
    for (let trial = 0; trial < 50; trial++) {
      const s = createSession('arcade', [], QUESTIONS, rng);
      const id = currentId(s)!;
      recordAnswer(s, QUESTION_BY_ID.get(id)!, false, 100, rng);
      const pos = s.queue.indexOf(id);
      expect(pos + 1).toBeGreaterThanOrEqual(5);
      expect(pos + 1).toBeLessThanOrEqual(8);
    }
  });

  it('study: a missed question must be answered right twice', () => {
    const s = createSession('study', ['characters'], QUESTIONS.filter((q) => q.category === 'characters'), rng);
    const first = currentId(s)!;
    recordAnswer(s, QUESTION_BY_ID.get(first)!, false, 100, rng);
    let rightCount = 0;
    let guard = 0;
    while (!s.over && guard++ < 20) {
      const id = currentId(s)!;
      if (id === first) rightCount++;
      recordAnswer(s, QUESTION_BY_ID.get(id)!, true, 100, rng);
    }
    expect(rightCount).toBe(2);
    expect(s.over).toBe(true);
  });

  it('arcade: three misses end the game and a boss wave starts every 20 questions', () => {
    const s = createSession('arcade', [], QUESTIONS, rng);
    let boss = 0;
    for (let i = 0; i < 20; i++) {
      const r = recordAnswer(s, QUESTION_BY_ID.get(currentId(s)!)!, true, 100, rng);
      if (r.bossStarted) boss++;
    }
    expect(boss).toBe(1);
    expect(s.bossLeft).toBe(3);
    for (let i = 0; i < 3; i++) recordAnswer(s, QUESTION_BY_ID.get(currentId(s)!)!, false, 100, rng);
    expect(s.gameOver).toBe(true);
  });

  it('arcade multiplier grows with the streak', () => {
    const s = createSession('arcade', [], QUESTIONS, rng);
    const pts: number[] = [];
    for (let i = 0; i < 7; i++) pts.push(recordAnswer(s, QUESTION_BY_ID.get(currentId(s)!)!, true, 100, rng).points);
    expect(pts).toEqual([100, 100, 150, 150, 150, 200, 200]);
  });
});
