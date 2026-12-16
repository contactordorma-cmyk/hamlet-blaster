import { CONFIG } from '../config';
import { distToRect, type Rect } from '../input/Gestures';
import { CATEGORY_LABEL, type ChoiceQuestion, type MatchQuestion, type Question } from './model';

export type CardKind = 'choice' | 'prompt' | 'answer';

export interface TargetCard {
  key: string;
  kind: CardKind;
  /** choice: display index. prompt: pair index. answer: index into answers list. */
  index: number;
  text: string;
  el: HTMLDivElement;
  base: Rect;
  rect: Rect;
  phase: number;
  hold: number;
  alive: boolean;
  visible: boolean;
}

interface Area {
  x: number;
  y: number;
  w: number;
  h: number;
}

const ROW_GAP = 30;
const COL_GAP = 26;
const CARD_MIN_W = 190;
const CARD_MAX_W = 600;

function patternsFor(n: number, short: boolean): number[][] {
  switch (n) {
    case 1:
      return [[1]];
    case 2:
      return [[2], [1, 1]];
    case 3:
      return short ? [[3], [2, 1], [1, 1, 1]] : [[3], [1, 1, 1], [2, 1]];
    case 4:
      return short ? [[4], [2, 2], [1, 1, 1, 1]] : [[2, 2], [4], [1, 1, 1, 1]];
    case 5:
      return short ? [[5], [3, 2], [2, 2, 1]] : [[3, 2], [2, 2, 1], [5], [1, 1, 1, 1, 1]];
    default: {
      const rows: number[] = [];
      let left = n;
      while (left > 0) {
        rows.push(Math.min(3, left));
        left -= 3;
      }
      return [rows];
    }
  }
}

export class QuizView {
  readonly root: HTMLElement;
  private panel: HTMLElement;
  private qText: HTMLElement;
  private qMeta: HTMLElement;
  private qSub: HTMLElement;
  private passage: HTMLElement;
  private passageBody: HTMLElement;
  private targetsEl: HTMLElement;
  private beams: SVGSVGElement;
  private measurer: HTMLDivElement;
  cards: TargetCard[] = [];
  fontPx = 0;
  private time = 0;
  private beamLines: { a: TargetCard; b: TargetCard; line: SVGLineElement; glow: SVGLineElement }[] = [];
  /** Match mode: show one prompt at a time. */
  oneAtATime = false;
  private lastQuestion: Question | null = null;
  private lastAnswers: string[] = [];
  private lastChoices: string[] = [];
  private lastMeta = '';

  constructor(root: HTMLElement) {
    this.root = root;
    root.innerHTML = `
      <div id="question-panel" class="holo">
        <div class="q-meta"></div>
        <div class="q-text"></div>
        <div class="q-sub"></div>
      </div>
      <aside id="passage-panel" class="holo" hidden>
        <div class="passage-title">Passage</div>
        <div class="passage-body"></div>
      </aside>
      <svg id="beams" xmlns="http://www.w3.org/2000/svg"></svg>
      <div id="targets"></div>`;
    this.panel = root.querySelector('#question-panel')!;
    this.qText = root.querySelector('.q-text')!;
    this.qMeta = root.querySelector('.q-meta')!;
    this.qSub = root.querySelector('.q-sub')!;
    this.passage = root.querySelector('#passage-panel')!;
    this.passageBody = root.querySelector('.passage-body')!;
    this.targetsEl = root.querySelector('#targets')!;
    this.beams = root.querySelector('#beams')! as SVGSVGElement;
    this.measurer = document.createElement('div');
    this.measurer.className = 'target measure';
    this.measurer.innerHTML = '<div class="t-text"></div>';
    root.appendChild(this.measurer);
  }

  get W(): number {
    return window.innerWidth;
  }
  get H(): number {
    return window.innerHeight;
  }

  /** Scale factor so the layout is designed at 1280x720 but text never drops below the minimum. */
  private uiScale(): number {
    return Math.max(1, Math.min(this.W / 1280, this.H / 720));
  }

  clear(): void {
    this.targetsEl.innerHTML = '';
    this.beams.innerHTML = '';
    this.cards = [];
    this.beamLines = [];
    this.passage.hidden = true;
    this.panel.style.visibility = 'hidden';
    this.lastQuestion = null;
  }

  setSub(text: string): void {
    this.qSub.textContent = text;
    this.qSub.hidden = !text;
  }

  /** Render a question. `choices` are already shuffled; for match `answers` are the shuffled characters. */
  show(q: Question, meta: string, choices: string[], answers: string[]): void {
    this.lastQuestion = q;
    this.lastChoices = choices;
    this.lastAnswers = answers;
    this.lastMeta = meta;
    this.layoutAll();
  }

  relayout(): void {
    if (!this.lastQuestion) return;
    // keep card states across a resize
    const states = this.cards.map((c) => ({ key: c.key, cls: c.el.className, alive: c.alive, visible: c.visible }));
    const beams = this.beamLines.map((b) => [b.a.key, b.b.key]);
    this.layoutAll();
    for (const s of states) {
      const c = this.cards.find((x) => x.key === s.key);
      if (c) {
        c.el.className = s.cls;
        c.alive = s.alive;
        c.visible = s.visible;
        c.el.style.display = s.visible ? '' : 'none';
      }
    }
    for (const [a, b] of beams) this.addBeam(a, b);
  }

  private layoutAll(): void {
    const q = this.lastQuestion!;
    const s = this.uiScale();
    this.targetsEl.innerHTML = '';
    this.beams.innerHTML = '';
    this.cards = [];
    this.beamLines = [];
    const W = this.W;
    const H = this.H;
    const margin = 16 * s;
    let left = margin;

    // ---- passage side panel ----
    const hasPassage = q.type === 'choice' && !!q.passage;
    this.passage.hidden = !hasPassage;
    if (hasPassage) {
      const pw = Math.round(Math.min(Math.max(W * 0.42, 380), 640));
      this.passage.style.left = `${margin}px`;
      this.passage.style.top = `${margin}px`;
      this.passage.style.width = `${pw}px`;
      this.passage.style.maxHeight = `${H - margin * 2}px`;
      this.passageBody.textContent = (q as ChoiceQuestion).passage!;
      // fit the passage: start large, shrink only as needed
      let fs = 21 * s;
      for (; fs >= 17 * s; fs -= 0.5) {
        this.passageBody.style.fontSize = `${fs}px`;
        if (this.passage.scrollHeight <= H - margin * 2) break;
      }
      left = margin + pw + margin;
    }

    // ---- question panel ----
    const panelW = Math.min(W - left - margin, 1200 * s);
    this.panel.style.visibility = 'visible';
    this.panel.style.left = `${left + (W - left - margin - panelW) / 2}px`;
    this.panel.style.top = `${margin}px`;
    this.panel.style.width = `${panelW}px`;
    this.qMeta.textContent = this.lastMeta;
    this.qText.textContent = q.question;
    const qLen = q.question.length;
    this.qText.style.fontSize = `${(qLen > 180 ? 24 : qLen > 110 ? 26 : 29) * s}px`;
    const panelBottom = this.panel.offsetTop + this.panel.offsetHeight;

    const area: Area = {
      x: left,
      y: panelBottom + 26 * s,
      w: W - left - margin,
      h: H * (1 - CONFIG.layout.bottomReserve) - (panelBottom + 26 * s),
    };
    const fallback: Area = { ...area, h: H - margin - area.y };

    if (q.type === 'choice') {
      const items = this.lastChoices.map((text, i) => ({ key: `c${i}`, kind: 'choice' as const, index: i, text }));
      this.placeGrid(items, area, fallback);
    } else {
      this.layoutMatch(q, area, fallback);
    }
  }

  private measure(text: string, width: number | null, font: number): { w: number; h: number } {
    const m = this.measurer;
    m.style.fontSize = `${font}px`;
    (m.firstElementChild as HTMLElement).textContent = text;
    if (width === null) {
      m.style.width = 'auto';
      m.style.whiteSpace = 'nowrap';
      const r = { w: m.offsetWidth + 2, h: m.offsetHeight };
      m.style.whiteSpace = '';
      return r;
    }
    m.style.width = `${width}px`;
    return { w: width, h: m.offsetHeight };
  }

  /**
   * Try row patterns and font sizes until everything fits.
   * Larger font wins first; for the same font, the pattern listed first wins.
   */
  private placeGrid(items: { key: string; kind: CardKind; index: number; text: string }[], area: Area, fallback: Area): void {
    const s = this.uiScale();
    const n = items.length;
    const short = items.every((it) => it.text.length <= 30);
    const pats = patternsFor(n, short);
    const minF = CONFIG.layout.minFont * s;
    const maxF = CONFIG.layout.maxFont * s;
    type Plan = { font: number; rows: { idx: number[]; w: number; h: number }[]; total: number };
    let best: Plan | null = null;
    let bestOverflow = Infinity;
    const tryArea = (a: Area): Plan | null => {
      for (let font = maxF; font >= minF - 0.01; font -= 1 * s) {
        for (const pat of pats) {
          const rows: Plan['rows'] = [];
          let k = 0;
          let total = 0;
          let ok = true;
          for (const c of pat) {
            const idx = items.slice(k, k + c).map((_, j) => k + j);
            k += c;
            const colW = Math.min(CARD_MAX_W * s, (a.w - (c - 1) * COL_GAP * s) / c);
            if (colW < CARD_MIN_W * s) {
              ok = false;
              break;
            }
            const natural = Math.max(...idx.map((i) => this.measure(items[i].text, null, font).w));
            const w = Math.max(CARD_MIN_W * s, Math.min(colW, natural));
            const h = Math.max(...idx.map((i) => this.measure(items[i].text, w, font).h));
            rows.push({ idx, w, h });
            total += h;
          }
          if (!ok) continue;
          total += (pat.length - 1) * ROW_GAP * s;
          const plan = { font, rows, total };
          if (total <= a.h) return plan;
          if (total - a.h < bestOverflow) {
            bestOverflow = total - a.h;
            best = plan;
          }
        }
      }
      return null;
    };
    let plan = tryArea(area);
    let useArea = area;
    if (!plan) {
      plan = tryArea(fallback);
      useArea = fallback;
    }
    if (!plan) {
      plan = best!;
      useArea = fallback;
      console.warn('[layout] answers do not fit; overflow', bestOverflow);
    }
    this.fontPx = plan.font / s;
    let y = useArea.y + Math.max(0, (useArea.h - plan.total) / 2);
    for (const row of plan.rows) {
      const c = row.idx.length;
      const rowW = c * row.w + (c - 1) * COL_GAP * s;
      let x = useArea.x + (useArea.w - rowW) / 2;
      for (const i of row.idx) {
        this.addCard(items[i], { x, y, w: row.w, h: row.h }, plan.font);
        x += row.w + COL_GAP * s;
      }
      y += row.h + ROW_GAP * s;
    }
  }

  private layoutMatch(q: MatchQuestion, area: Area, fallback: Area): void {
    const s = this.uiScale();
    const maxPrompt = Math.max(...q.pairs.map((p) => p.prompt.length));
    this.oneAtATime = maxPrompt > 60;
    const answers = this.lastAnswers.map((text, i) => ({ key: `a${i}`, kind: 'answer' as const, index: i, text }));
    const font = 22 * s;
    if (!this.oneAtATime) {
      // two columns: prompts on the left, characters on the right
      const leftW = Math.min(area.w * 0.5, 560 * s);
      const rightW = Math.min(area.w * 0.28, 320 * s);
      const gap = Math.max(120 * s, area.w - leftW - rightW - area.w * 0.12);
      const x0 = area.x + (area.w - (leftW + gap + rightW)) / 2;
      const stack = (list: { key: string; kind: CardKind; index: number; text: string }[], x: number, w: number) => {
        let f = font;
        let heights: number[] = [];
        for (; f >= CONFIG.layout.minFont * s; f -= s) {
          heights = list.map((it) => this.measure(it.text, w, f).h);
          if (heights.reduce((a, b) => a + b, 0) + (list.length - 1) * 14 * s <= area.h) break;
        }
        const total = heights.reduce((a, b) => a + b, 0) + (list.length - 1) * 14 * s;
        let y = area.y + Math.max(0, (area.h - total) / 2);
        list.forEach((it, i) => {
          this.addCard(it, { x, y, w, h: heights[i] }, f);
          y += heights[i] + 14 * s;
        });
        return f;
      };
      const prompts = q.pairs.map((p, i) => ({ key: `p${i}`, kind: 'prompt' as const, index: i, text: p.prompt }));
      this.fontPx = stack(prompts, x0, leftW) / s;
      stack(answers, x0 + leftW + gap, rightW);
      return;
    }
    // one prompt at a time: a big prompt card on top, characters in a row below
    const promptW = Math.min(area.w, 900 * s);
    let pf = 25 * s;
    let ph = 0;
    const longest = q.pairs.reduce((a, p) => (p.prompt.length > a.length ? p.prompt : a), '');
    for (; pf >= CONFIG.layout.minFont * s; pf -= s) {
      ph = this.measure(longest, promptW, pf).h;
      if (ph <= area.h * 0.45) break;
    }
    const py = area.y;
    q.pairs.forEach((p, i) => {
      const h = this.measure(p.prompt, promptW, pf).h;
      this.addCard({ key: `p${i}`, kind: 'prompt', index: i, text: p.prompt }, { x: area.x + (area.w - promptW) / 2, y: py + (ph - h) / 2, w: promptW, h }, pf);
    });
    const below: Area = { x: area.x, y: py + ph + 44 * s, w: area.w, h: area.y + area.h - (py + ph + 44 * s) };
    const belowFallback: Area = { ...below, h: fallback.y + fallback.h - below.y };
    this.placeGrid(answers, below, belowFallback);
    this.fontPx = Math.min(this.fontPx, pf / s);
  }

  private addCard(it: { key: string; kind: CardKind; index: number; text: string }, r: Rect, font: number): TargetCard {
    const el = document.createElement('div');
    el.className = `target kind-${it.kind}`;
    el.innerHTML = `<div class="t-text"></div><div class="shield"><div class="shield-bar"></div></div><div class="t-tag"></div>`;
    (el.firstElementChild as HTMLElement).textContent = it.text;
    el.style.left = `${r.x}px`;
    el.style.top = `${r.y}px`;
    el.style.width = `${r.w}px`;
    el.style.height = `${r.h}px`;
    el.style.fontSize = `${font}px`;
    this.targetsEl.appendChild(el);
    const card: TargetCard = {
      ...it,
      el,
      base: { ...r },
      rect: { ...r },
      phase: Math.random() * Math.PI * 2,
      hold: 0,
      alive: true,
      visible: true,
    };
    this.cards.push(card);
    return card;
  }

  card(key: string): TargetCard | undefined {
    return this.cards.find((c) => c.key === key);
  }

  setVisible(c: TargetCard, v: boolean): void {
    c.visible = v;
    c.el.style.display = v ? '' : 'none';
  }

  setShield(progress: number | null): void {
    for (const c of this.cards) {
      c.el.classList.toggle('shielded', progress !== null);
      const bar = c.el.querySelector('.shield-bar') as HTMLElement;
      if (progress !== null) bar.style.transform = `scaleX(${1 - progress})`;
    }
  }

  setTag(c: TargetCard, text: string): void {
    (c.el.querySelector('.t-tag') as HTMLElement).textContent = text;
  }

  addBeam(aKey: string, bKey: string): void {
    const a = this.card(aKey);
    const b = this.card(bKey);
    if (!a || !b) return;
    const ns = 'http://www.w3.org/2000/svg';
    const glow = document.createElementNS(ns, 'line');
    glow.setAttribute('class', 'beam-glow');
    const line = document.createElementNS(ns, 'line');
    line.setAttribute('class', 'beam');
    this.beams.append(glow, line);
    this.beamLines.push({ a, b, line, glow });
  }

  /** Targets that can currently be shot. */
  shootable(): TargetCard[] {
    return this.cards.filter((c) => c.alive && c.visible);
  }

  update(dt: number, aim: { x: number; y: number } | null, aimed: TargetCard | null, reduced: boolean, frozen: boolean): void {
    this.time += dt;
    const amp = reduced ? 0 : CONFIG.layout.driftPx * this.uiScale();
    for (const c of this.cards) {
      // targets hold still while you aim at them
      const near = aim ? distToRect(aim.x, aim.y, c.base) < 60 : false;
      const want = near || frozen ? 1 : 0;
      c.hold += (want - c.hold) * Math.min(1, dt * 6);
      const k = 1 - c.hold;
      const dx = Math.sin(this.time * 0.7 + c.phase) * amp * k;
      const dy = Math.cos(this.time * 0.53 + c.phase * 1.3) * amp * 0.8 * k;
      c.rect.x = c.base.x + dx;
      c.rect.y = c.base.y + dy;
      c.el.style.transform = `translate(${dx.toFixed(2)}px, ${dy.toFixed(2)}px)`;
      c.el.classList.toggle('aimed', c === aimed);
    }
    for (const bl of this.beamLines) {
      const a = bl.a.rect;
      const b = bl.b.rect;
      const ax = a.x + a.w;
      const ay = a.y + a.h / 2;
      const bx = b.x;
      const by = b.y + b.h / 2;
      for (const l of [bl.line, bl.glow]) {
        l.setAttribute('x1', `${ax}`);
        l.setAttribute('y1', `${ay}`);
        l.setAttribute('x2', `${bx}`);
        l.setAttribute('y2', `${by}`);
      }
    }
  }

  questionMeta(q: Question, index: number, total: number, modeLabel: string): string {
    return `${modeLabel}  ·  Question ${index} of ${total}  ·  ${CATEGORY_LABEL[q.category]}`;
  }
}
