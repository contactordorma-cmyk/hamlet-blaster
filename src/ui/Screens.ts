import { CATEGORY_LABEL, CATEGORIES, FILTER_LABEL, type FilterKey, QUESTION_BY_ID, correctAnswerText } from '../quiz/model';
import { MODE_INFO, type Mode, type SessionData, accuracy } from '../quiz/session';
import type { Settings } from '../settings';
import type { CameraErrorKind } from '../tracking/HandTracker';

export function h<K extends keyof HTMLElementTagNameMap>(tag: K, cls = '', html = ''): HTMLElementTagNameMap[K] {
  const e = document.createElement(tag);
  if (cls) e.className = cls;
  if (html) e.innerHTML = html;
  return e;
}

export function esc(s: string): string {
  return s.replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]!);
}

export class Overlays {
  constructor(private root: HTMLElement) {}

  clear(): void {
    this.root.innerHTML = '';
  }

  private screen(clear = false): HTMLDivElement {
    this.clear();
    const s = h('div', `screen${clear ? ' clear' : ''}`);
    this.root.appendChild(s);
    return s;
  }

  title(opts: {
    mode: Mode;
    filters: FilterKey[];
    missedCount: number;
    countFor: (filters: FilterKey[]) => number;
    resume: SessionData | null;
    hasCalibration: boolean;
    onStart: (mode: Mode, filters: FilterKey[], input: 'hand' | 'mouse') => void;
    onResume: (input: 'hand' | 'mouse') => void;
    onSettings: () => void;
    onHelp: () => void;
    onCalibrate: () => void;
  }): void {
    const s = this.screen();
    let mode = opts.mode;
    let filters = opts.filters.slice();
    const card = h('div', 'card');
    card.innerHTML = `
      <div class="logo"><h1>HAMLET BLASTER</h1>
        <div class="tag">Elsinore, midnight. Grab a blaster with your real hand and shoot the right answer.</div></div>
      <div class="modes"></div>
      <div class="filters"><span class="label">Questions:</span></div>
      <div class="btn-row main-btns"></div>
      <div class="btn-row" style="margin-top:12px">
        <button class="link" data-a="help">How to play &amp; gestures</button>
        <button class="link" data-a="settings">Settings</button>
        <button class="link" data-a="cal">${opts.hasCalibration ? 'Redo hand calibration' : 'Calibrate hand'}</button>
      </div>
      <div class="privacy">Your webcam video stays on this device. Hand tracking runs locally in your browser; nothing is uploaded or recorded, and there are no accounts. Everything works with a mouse too.</div>`;
    s.appendChild(card);
    const modesEl = card.querySelector('.modes')!;
    (Object.keys(MODE_INFO) as Mode[]).forEach((m) => {
      const b = h('button', `mode${m === mode ? ' sel' : ''}`, `<b>${MODE_INFO[m].label}</b><span>${MODE_INFO[m].blurb}</span>`);
      b.dataset.mode = m;
      b.onclick = () => {
        mode = m;
        modesEl.querySelectorAll('.mode').forEach((x) => x.classList.toggle('sel', (x as HTMLElement).dataset.mode === m));
      };
      modesEl.appendChild(b);
    });
    const fEl = card.querySelector('.filters')!;
    const note = h('span', 'count-note');
    const keys: FilterKey[] = [...CATEGORIES, 'missed'];
    const refresh = () => {
      fEl.querySelectorAll('.chip').forEach((c) => c.classList.toggle('sel', filters.includes((c as HTMLElement).dataset.f as FilterKey)));
      const n = opts.countFor(filters);
      note.textContent = filters.length === 0 ? `All ${n} questions` : `${n} question${n === 1 ? '' : 's'} selected`;
      startBtns.forEach((b) => (b.disabled = n === 0));
    };
    for (const k of keys) {
      const label = k === 'missed' ? `${FILTER_LABEL[k]} (${opts.missedCount})` : FILTER_LABEL[k];
      const c = h('button', 'chip', esc(label));
      c.dataset.f = k;
      if (k === 'missed' && opts.missedCount === 0) c.disabled = true;
      c.onclick = () => {
        filters = filters.includes(k) ? filters.filter((x) => x !== k) : [...filters, k];
        refresh();
      };
      fEl.appendChild(c);
    }
    fEl.appendChild(note);
    const btns = card.querySelector('.main-btns')!;
    const startBtns: HTMLButtonElement[] = [];
    if (opts.resume) {
      const r = opts.resume;
      const rb = h('button', 'btn pink', `Resume ${MODE_INFO[r.mode].label} · ${r.completed}/${r.total} done`);
      rb.onclick = () => opts.onResume('hand');
      const rm = h('button', 'btn small', 'Resume with mouse');
      rm.onclick = () => opts.onResume('mouse');
      btns.append(rb, rm);
    }
    const hand = h('button', 'btn primary', 'Play with hand tracking');
    hand.onclick = () => opts.onStart(mode, filters, 'hand');
    const mouse = h('button', 'btn', 'Play with mouse');
    mouse.onclick = () => opts.onStart(mode, filters, 'mouse');
    startBtns.push(hand, mouse);
    btns.append(hand, mouse);
    card.querySelector<HTMLButtonElement>('[data-a=help]')!.onclick = opts.onHelp;
    card.querySelector<HTMLButtonElement>('[data-a=settings]')!.onclick = opts.onSettings;
    card.querySelector<HTMLButtonElement>('[data-a=cal]')!.onclick = opts.onCalibrate;
    refresh();
  }

  settings(st: Settings, onChange: (s: Settings) => void, onBack: () => void, extra: { onResetProgress: () => void; onRecalibrate?: () => void }): void {
    const s = this.screen();
    const card = h('div', 'card');
    card.style.maxWidth = '620px';
    card.innerHTML = `<h2>Settings</h2>
      <div class="settings-grid">
        <label for="s-vol">Volume</label><input id="s-vol" type="range" min="0" max="1" step="0.05" value="${st.volume}">
        <label for="s-rm">Reduced motion (no shake, drift or big particle bursts)</label><input id="s-rm" type="checkbox" ${st.reducedMotion ? 'checked' : ''}>
        <label for="s-ra">Read questions aloud</label><input id="s-ra" type="checkbox" ${st.readAloud ? 'checked' : ''}>
        <label for="s-pv">Show webcam preview with hand skeleton</label><input id="s-pv" type="checkbox" ${st.showPreview ? 'checked' : ''}>
        <label for="s-aa">Aim assist (hand mode)</label><input id="s-aa" type="checkbox" ${st.aimAssist ? 'checked' : ''}>
      </div>
      <div class="btn-row"><button class="btn primary" data-a="back">Done</button>
      ${extra.onRecalibrate ? '<button class="btn" data-a="cal">Recalibrate hand</button>' : ''}
      <button class="btn small" data-a="reset">Reset saved progress</button></div>`;
    s.appendChild(card);
    const cur = { ...st };
    const bind = (id: string, key: keyof Settings) => {
      const inp = card.querySelector<HTMLInputElement>(`#${id}`)!;
      inp.oninput = () => {
        (cur as Record<string, unknown>)[key] = inp.type === 'checkbox' ? inp.checked : Number(inp.value);
        onChange({ ...cur });
      };
    };
    bind('s-vol', 'volume');
    bind('s-rm', 'reducedMotion');
    bind('s-ra', 'readAloud');
    bind('s-pv', 'showPreview');
    bind('s-aa', 'aimAssist');
    card.querySelector<HTMLButtonElement>('[data-a=back]')!.onclick = onBack;
    const cal = card.querySelector<HTMLButtonElement>('[data-a=cal]');
    if (cal && extra.onRecalibrate) cal.onclick = extra.onRecalibrate;
    const reset = card.querySelector<HTMLButtonElement>('[data-a=reset]')!;
    reset.onclick = () => {
      if (reset.dataset.confirm) {
        extra.onResetProgress();
        reset.textContent = 'Progress reset';
        reset.disabled = true;
      } else {
        reset.dataset.confirm = '1';
        reset.textContent = 'Click again to confirm';
      }
    };
  }

  help(onBack: () => void): void {
    const s = this.screen();
    const card = h('div', 'card');
    card.innerHTML = `<h2>How to play</h2>
      <p>A question appears on the panel at the top. Each answer rides on a shield carried by a drone. Shoot the right one. Shields stay up for a moment at the start so you can read first.</p>
      <div class="help-grid">
        <div><b>Grab a weapon:</b> move your robotic hand over a blaster on the rack and close your hand. It stays in your hand; you can relax.</div>
        <div><b>Aim:</b> finger-gun pose (index out, other three curled, thumb up). Move your whole hand; the reticle follows.</div>
        <div><b>Fire:</b> drop your thumb like a hammer. One shot per drop. Lift the thumb to re-arm.</div>
        <div><b>Swap weapon:</b> hold an open palm for 0.6 s to bring the rack back.</div>
        <div><b>Matching:</b> shoot a quote or description card to load it, then shoot the character it belongs to.</div>
        <div><b>Mouse:</b> move to aim, click to fire, <b>1–5</b> picks a weapon, <b>R</b> shows the rack, <b>Esc</b> pauses.</div>
        <div><b>Weapons:</b> Pulse Pistol (accurate), Scatter Blaster (wide), Rail Beam (charges, +50%), Plasma Launcher (arcing splash), Ghost Crossbow (unlocks at a 10 streak, double points).</div>
        <div><b>Lighting:</b> light your hand from the front, avoid a bright window behind you, keep your hand 40–80 cm from the camera.</div>
      </div>
      <div class="btn-row" style="margin-top:20px"><button class="btn primary">Back</button></div>`;
    s.appendChild(card);
    card.querySelector<HTMLButtonElement>('button')!.onclick = onBack;
  }

  loading(text: string): HTMLElement {
    const s = this.screen();
    const box = h('div', 'loading', `<div class="spinner"></div><div class="lt">${esc(text)}</div>`);
    s.appendChild(box);
    return box.querySelector('.lt')!;
  }

  cameraError(kind: CameraErrorKind, message: string, onMouse: () => void, onRetry: () => void): void {
    const s = this.screen();
    const titles: Record<CameraErrorKind, string> = {
      denied: 'Camera access was denied',
      'no-camera': 'No camera found',
      insecure: 'Camera needs localhost or HTTPS',
      'in-use': 'The camera is busy',
      model: 'Hand tracking could not start',
      unknown: 'The camera could not start',
    };
    const tips: Record<CameraErrorKind, string> = {
      denied: 'To use hand tracking, click the camera icon in the address bar, allow the camera for this page, then press Try again. Your video never leaves this device.',
      'no-camera': 'Plug in a webcam (or enable the built-in one) and press Try again.',
      insecure: 'Browsers only allow webcams on secure pages. Run <code>npm run dev</code> and open http://localhost:5173.',
      'in-use': 'Close other apps that use the camera (video calls, camera apps), then press Try again.',
      model: 'The local hand-tracking files could not load. Check that public/models and public/mediapipe exist.',
      unknown: 'Try again, or reload the page.',
    };
    const card = h('div', 'card');
    card.style.maxWidth = '640px';
    const msg = message.replace(/\.$/, '') === titles[kind] ? '' : `<p>${esc(message)}</p>`;
    card.innerHTML = `<h2>${titles[kind]}</h2>${msg}<p>${tips[kind]}</p>
      <p>You can play the whole game with the mouse instead: move to aim, click to fire, 1–5 picks a weapon.</p>
      <div class="btn-row"><button class="btn primary" data-a="mouse">Play with mouse</button><button class="btn" data-a="retry">Try again</button></div>`;
    s.appendChild(card);
    card.querySelector<HTMLButtonElement>('[data-a=mouse]')!.onclick = onMouse;
    card.querySelector<HTMLButtonElement>('[data-a=retry]')!.onclick = onRetry;
    card.querySelector<HTMLButtonElement>('[data-a=mouse]')!.focus();
  }

  pause(opts: { onResume: () => void; onSettings: () => void; onQuit: () => void; onCalibrate?: () => void; onMouse?: () => void }): void {
    const s = this.screen();
    const card = h('div', 'card');
    card.style.maxWidth = '480px';
    card.innerHTML = `<h2>Paused</h2><p>Your progress is saved. You can close the tab and resume later.</p>
      <div class="btn-row" style="flex-direction:column;align-items:stretch">
        <button class="btn primary" data-a="resume">Resume (Esc)</button>
        <button class="btn" data-a="settings">Settings</button>
        ${opts.onCalibrate ? '<button class="btn" data-a="cal">Recalibrate hand</button>' : ''}
        ${opts.onMouse ? '<button class="btn" data-a="mouse">Switch to mouse</button>' : ''}
        <button class="btn" data-a="quit">Save and quit to title</button>
      </div>`;
    s.appendChild(card);
    card.querySelector<HTMLButtonElement>('[data-a=resume]')!.onclick = opts.onResume;
    card.querySelector<HTMLButtonElement>('[data-a=settings]')!.onclick = opts.onSettings;
    card.querySelector<HTMLButtonElement>('[data-a=quit]')!.onclick = opts.onQuit;
    const c = card.querySelector<HTMLButtonElement>('[data-a=cal]');
    if (c && opts.onCalibrate) c.onclick = opts.onCalibrate;
    const m = card.querySelector<HTMLButtonElement>('[data-a=mouse]');
    if (m && opts.onMouse) m.onclick = opts.onMouse;
  }

  end(s: SessionData, opts: { onAgain: () => void; onMissed: () => void; onTitle: () => void; best: boolean }): void {
    const sc = this.screen();
    const card = h('div', 'card');
    const total = s.right + s.wrong;
    const acc = total ? Math.round((s.right / total) * 100) : 0;
    const title = s.gameOver ? 'Shields down!' : s.mode === 'test' ? 'Test run complete' : 'Wave cleared!';
    const cats = CATEGORIES.filter((c) => s.stats[c].right + s.stats[c].wrong > 0)
      .map((c) => {
        const a = accuracy(s.stats[c])!;
        return `<div class="cat-row"><span>${CATEGORY_LABEL[c]}</span><div class="bar"><div style="width:${Math.round(a * 100)}%"></div></div><span>${Math.round(a * 100)}% (${s.stats[c].right}/${s.stats[c].right + s.stats[c].wrong})</span></div>`;
      })
      .join('');
    const missed = s.missed
      .map((id) => {
        const q = QUESTION_BY_ID.get(id)!;
        const ans = correctAnswerText(q).split('\n').map((l) => `✔ ${esc(l)}`).join('\n');
        return `<div class="missed"><div class="mq"><b>Q${id}.</b> ${esc(q.question)}</div><div class="ma">${ans}</div></div>`;
      })
      .join('');
    card.innerHTML = `<h2>${title}</h2>
      <div class="end-top">
        <div class="big-stat"><b>${s.score.toLocaleString()}</b><span>Score${opts.best ? ' · new best' : ''}</span></div>
        <div class="big-stat"><b>${acc}%</b><span>Accuracy (${s.right}/${total})</span></div>
        <div class="big-stat"><b>${s.bestStreak}</b><span>Best streak</span></div>
        <div class="big-stat"><b>${s.missed.length}</b><span>Questions missed</span></div>
      </div>
      <h3 style="margin:6px 0">Accuracy by category</h3>${cats || '<p>No answers yet.</p>'}
      ${s.missed.length ? `<h3 style="margin:18px 0 4px">What you missed, with the right answer</h3><div class="missed-list">${missed}</div>` : '<p style="color:var(--green)">You missed nothing. Flights of angels sing thee to thy rest.</p>'}
      <div class="btn-row" style="margin-top:20px">
        <button class="btn primary" data-a="again">Play again</button>
        ${s.missed.length ? '<button class="btn pink" data-a="missed">Study what I missed</button>' : ''}
        <button class="btn" data-a="title">Title screen</button>
      </div>`;
    sc.appendChild(card);
    card.querySelector<HTMLButtonElement>('[data-a=again]')!.onclick = opts.onAgain;
    card.querySelector<HTMLButtonElement>('[data-a=title]')!.onclick = opts.onTitle;
    const m = card.querySelector<HTMLButtonElement>('[data-a=missed]');
    if (m) m.onclick = opts.onMissed;
  }
}
