import * as THREE from 'three';
import { Sfx, type WeaponId } from '../audio/Sfx';
import { CONFIG } from '../config';
import { CalibrationRun, CORNERS, STEP_TEXT, type CalStep } from '../input/Calibration';
import {
  AimHistory, applyAffine, BONES, defaultAffine, distToRect, pickTarget, rawAim, type GestureState,
} from '../input/Gestures';
import { synthHand } from '../input/synthHand';
import {
  CATEGORY_LABEL, type FilterKey, type MatchQuestion, type Question, QUESTION_BY_ID, QUESTIONS,
  filterQuestions, matchAnswers, questionTextLength, shuffleChoices,
} from '../quiz/model';
import { QuizView, type TargetCard } from '../quiz/QuizView';
import {
  MODE_INFO, type Mode, type Progress, type SessionData, createSession, currentId, isBossQuestion, loadProgress,
  loadSession, multiplier, recordAnswer, saveProgress, saveSession,
} from '../quiz/session';
import { Background } from '../render/Background';
import { DroneFleet } from '../render/Drones';
import { Effects } from '../render/Effects';
import { RoboticHand } from '../render/RoboticHand';
import { Stage } from '../render/Stage';
import { WEAPON_BY_ID, WEAPONS, WeaponRack, buildWeapon, type WeaponSpec } from '../render/Weapons';
import { type Calibration, type Settings, loadCalibration, loadSettings, saveCalibration, saveSettings } from '../settings';
import { CameraError, HandTracker, type TrackedHand } from '../tracking/HandTracker';
import { HandRig, aimPose, poseFromWorld } from '../tracking/HandRig';
import { Overlays, esc, h } from '../ui/Screens';

type State = 'title' | 'loading' | 'calibrating' | 'playing' | 'paused' | 'ended';

interface QRun {
  token: number;
  q: Question;
  choices: string[];
  correct: number;
  answers: string[];
  shieldUntil: number;
  shieldMs: number;
  deadline: number | null;
  timeMs: number;
  phase: 'active' | 'resolving';
  loaded: number | null;
  paired: Set<number>;
  wrongInQuestion: boolean;
  promptOrder: number[];
}

const RETICLE_SVG = `<svg viewBox="-24 -24 48 48"><circle r="15" fill="none" stroke="var(--c)" stroke-width="2.5"/>
<circle class="charge" r="19" fill="none" stroke="#fff" stroke-width="3" stroke-dasharray="0 200" transform="rotate(-90)"/>
<path d="M0 -22V-9M0 22V9M-22 0H-9M22 0H9" stroke="var(--c)" stroke-width="2.5" stroke-linecap="round"/>
<circle r="2.2" fill="#fff"/></svg>`;

export class Game {
  private stage: Stage;
  private bg: Background;
  private fx: Effects;
  private drones: DroneFleet;
  private rack: WeaponRack;
  private quiz: QuizView;
  private sfx = new Sfx();
  private overlays: Overlays;
  private hud: HTMLElement;
  private reticle: HTMLDivElement;
  private statsEl: HTMLDivElement;
  private weaponHud: HTMLDivElement;
  private toastWrap: HTMLDivElement;
  private banner: HTMLDivElement;
  private preview: HTMLCanvasElement;
  private previewTag: HTMLDivElement;
  private rackLabels: HTMLDivElement[] = [];
  private palmMeter: HTMLDivElement;
  private quizLayer: HTMLElement;

  settings: Settings = loadSettings();
  calibration: Calibration | null = loadCalibration();
  progress: Progress = loadProgress();
  session: SessionData | null = null;
  state: State = 'title';
  inputMode: 'hand' | 'mouse' = 'mouse';
  private lastMode: Mode = 'study';
  private lastFilters: FilterKey[] = [];

  private tracker: HandTracker | null = null;
  private rigs: HandRig[] = [];
  private robo: RoboticHand[] = [];
  private mouseHand: RoboticHand;
  private primary = -1;
  private heldBy = -1;
  private calRun: CalibrationRun | null = null;
  private calEls: { text: HTMLElement; bar: HTMLElement; steps: HTMLElement; dot: HTMLElement; cursor: HTMLElement; video: HTMLCanvasElement } | null = null;
  private afterCalibration: (() => void) | null = null;

  private qr: QRun | null = null;
  private token = 0;
  private weapon: WeaponId | null = null;
  private heldModel: THREE.Group | null = null;
  private cooldownUntil = 0;
  private chargingUntil = 0;
  private recoil = 0;
  private handFade = [1, 1, 1]; // per robotic hand (2 camera + mouse): 1 = solid, lower = see-through over text
  private mouseThumb = 0;
  private aim = { x: 0, y: 0 };
  private mouse = { x: 0, y: 0 };
  private mouseActiveUntil = 0;
  private handAimFrom = { x: 0, y: 0 };
  private handAimTo = { x: 0, y: 0 };
  private handAimT0 = 0;
  private handAimInterval = 33;
  private haveHandAim = false;
  private aimHistory = new AimHistory();
  private aimedCard: TargetCard | null = null;
  private timers: { at: number; fn: () => void }[] = [];
  private pausedAt = 0;
  private lastT = performance.now();
  private noHandSince = 0;
  private lostShown = false;
  private highlightSlot: WeaponId | null = null;
  /** last slot the open hand hovered, and when: closing a hand shifts the palm, so a grab may use it */
  /** show a 'missed the rack' hint in the HUD line until this time */
  private rackMissUntil = 0;
  private lastHover: { id: WeaponId; t: number } | null = null;
  private openPalmProgress = 0;
  private lastTickSec = -1;

  constructor() {
    this.stage = new Stage(document.getElementById('bg') as HTMLCanvasElement, document.getElementById('fg') as HTMLCanvasElement);
    this.bg = new Background(this.stage.bgScene);
    this.quizLayer = document.getElementById('quiz-layer')!;
    this.quiz = new QuizView(this.quizLayer);
    this.drones = new DroneFleet(this.stage.bgScene, this.stage);
    // foreground lighting for metal + toys
    const fg = this.stage.fgScene;
    fg.add(new THREE.HemisphereLight(0x9fb8ff, 0x201018, 1.2));
    const key = new THREE.DirectionalLight(0xffffff, 2.2);
    key.position.set(3, 6, 8);
    fg.add(key);
    const rim = new THREE.DirectionalLight(0xff4fd8, 1.4);
    rim.position.set(-6, 2, -4);
    fg.add(rim);
    const torch = new THREE.PointLight(0xff9a40, 8, 20, 1.5);
    torch.position.set(-8, -3, 4);
    fg.add(torch);
    this.fx = new Effects(fg);
    this.rack = new WeaponRack(fg);
    this.mouseHand = new RoboticHand(fg, 0x2ee8ff);
    this.mouseHand.setOpacity(0);
    this.robo = [new RoboticHand(fg, 0x2ee8ff), new RoboticHand(fg, 0xff5fdc)];
    this.robo.forEach((r) => r.setOpacity(0));

    this.overlays = new Overlays(document.getElementById('overlays')!);
    this.hud = document.getElementById('hud')!;
    this.reticle = h('div', '', RETICLE_SVG);
    this.reticle.id = 'reticle';
    this.statsEl = h('div', 'stats');
    this.weaponHud = h('div', 'weapon-hud');
    this.toastWrap = h('div', 'toast-wrap');
    this.banner = h('div', 'banner interactive');
    this.banner.hidden = true;
    this.preview = h('canvas');
    this.preview.id = 'preview';
    this.preview.width = 416;
    this.preview.height = 312;
    this.previewTag = h('div', 'preview-tag', 'Camera (stays on device)');
    this.palmMeter = h('div', 'palm-meter', `<svg viewBox="0 0 64 64"><circle cx="32" cy="32" r="26" fill="none" stroke="rgba(255,255,255,.15)" stroke-width="6"/><circle class="pm" cx="32" cy="32" r="26" fill="none" stroke="#ffd23f" stroke-width="6" stroke-dasharray="0 200" transform="rotate(-90 32 32)"/></svg>`);
    this.hud.append(this.statsEl, this.weaponHud, this.preview, this.previewTag, this.palmMeter, this.toastWrap, this.banner, this.reticle);
    for (const w of WEAPONS) {
      const l = h('div', 'rack-label');
      l.style.color = w.css;
      this.hud.appendChild(l);
      this.rackLabels.push(l);
    }
    this.setHudVisible(false);
    this.applySettings();

    window.addEventListener('resize', () => {
      this.stage.resize();
      this.quiz.relayout();
      this.drones.sync(this.quiz.cards);
    });
    window.addEventListener('mousemove', (e) => {
      this.mouse = { x: e.clientX, y: e.clientY };
      this.mouseActiveUntil = performance.now() + 1500;
    });
    window.addEventListener('mousedown', (e) => this.onMouseDown(e));
    window.addEventListener('keydown', (e) => this.onKey(e));
    document.addEventListener('visibilitychange', () => {
      if (document.hidden && this.state === 'playing') this.pause();
    });
    this.mouse = { x: window.innerWidth / 2, y: window.innerHeight / 2 };
    this.aim = { ...this.mouse };
    requestAnimationFrame(this.frame);
  }

  // ---------------------------------------------------------------------------
  // Screens
  // ---------------------------------------------------------------------------

  showTitle(): void {
    this.state = 'title';
    this.clearQuestion();
    this.setHudVisible(false);
    this.rack.setOpen(false);
    this.bg.setBoss(false);
    const resume = loadSession();
    this.overlays.title({
      mode: this.lastMode,
      filters: this.lastFilters,
      missedCount: this.progress.missedEver.length,
      countFor: (f) => filterQuestions(f, new Set(this.progress.missedEver)).length,
      resume,
      hasCalibration: !!this.calibration,
      onStart: (mode, filters, input) => {
        this.sfx.unlock();
        this.lastMode = mode;
        this.lastFilters = filters;
        const qs = filterQuestions(filters, new Set(this.progress.missedEver));
        if (qs.length === 0) return;
        this.session = createSession(mode, filters, qs);
        saveSession(this.session);
        this.begin(input);
      },
      onResume: (input) => {
        this.sfx.unlock();
        this.session = resume;
        if (!this.session) return;
        this.lastMode = this.session.mode;
        this.lastFilters = this.session.filters;
        this.begin(input);
      },
      onSettings: () => this.showSettings(() => this.showTitle()),
      onHelp: () => this.overlays.help(() => this.showTitle()),
      onCalibrate: () => {
        this.sfx.unlock();
        this.ensureCamera(() => this.startCalibration(() => this.showTitle()), () => this.showTitle());
      },
    });
  }

  /** Dev/test hook: start a mouse game at specific question ids (e.g. ?q=68,39). */
  debugStart(ids: number[], mode: Mode = 'study'): void {
    const qs = ids.map((id) => QUESTION_BY_ID.get(id)).filter((q): q is Question => !!q);
    if (!qs.length) return;
    this.session = createSession(mode, [], qs);
    this.session.queue = qs.map((q) => q.id);
    this.begin('mouse');
  }

  private showSettings(back: () => void): void {
    this.overlays.settings(
      this.settings,
      (s) => {
        this.settings = s;
        saveSettings(s);
        this.applySettings();
      },
      back,
      {
        onResetProgress: () => {
          this.progress = { missedEver: [], crossbowUnlocked: false, bestStreak: 0, bestScore: 0 };
          saveProgress(this.progress);
          saveSession(null);
        },
        onRecalibrate: this.tracker?.active ? () => this.startCalibration(back) : undefined,
      },
    );
  }

  private applySettings(): void {
    this.sfx.setVolume(this.settings.volume);
    this.fx.reduced = this.settings.reducedMotion;
    document.body.classList.toggle('reduced', this.settings.reducedMotion);
    const pv = this.settings.showPreview && this.inputMode === 'hand' && !!this.tracker?.active;
    this.preview.style.display = pv && this.state !== 'title' ? '' : 'none';
    this.previewTag.style.display = this.preview.style.display;
    if (!this.settings.readAloud && 'speechSynthesis' in window) speechSynthesis.cancel();
  }

  private setHudVisible(v: boolean): void {
    this.statsEl.style.display = v ? '' : 'none';
    this.weaponHud.style.display = v ? '' : 'none';
    this.reticle.style.display = v ? 'block' : 'none';
    document.body.classList.toggle('hide-cursor', v);
    if (!v) {
      this.banner.hidden = true;
      this.preview.style.display = 'none';
      this.previewTag.style.display = 'none';
      this.palmMeter.style.display = 'none';
      this.rackLabels.forEach((l) => (l.style.display = 'none'));
    }
  }

  /** Start (or resume) the game with the chosen input. */
  private begin(input: 'hand' | 'mouse'): void {
    if (input === 'mouse') {
      this.inputMode = 'mouse';
      this.startPlaying();
      return;
    }
    this.ensureCamera(
      () => {
        this.inputMode = 'hand';
        if (!this.calibration) this.startCalibration(() => this.startPlaying());
        else this.startPlaying();
      },
      () => this.showTitle(),
    );
  }

  private ensureCamera(onReady: () => void, onCancel: () => void): void {
    if (this.tracker?.active) {
      onReady();
      return;
    }
    this.state = 'loading';
    const status = this.overlays.loading('Starting camera…');
    const tracker = new HandTracker();
    tracker
      .start((s) => (status.textContent = s))
      .then(() => {
        this.tracker = tracker;
        this.rigs = [new HandRig(tracker.aspect), new HandRig(tracker.aspect)];
        this.applyCalibrationToRigs();
        tracker.onFrame = (t, hands) => this.onHands(t, hands);
        onReady();
      })
      .catch((e: unknown) => {
        const err = e instanceof CameraError ? e : new CameraError('unknown', String(e));
        console.warn('[camera]', err.kind, err.message);
        this.state = 'title';
        this.overlays.cameraError(
          err.kind,
          err.message,
          () => {
            this.inputMode = 'mouse';
            if (this.session) this.startPlaying();
            else onCancel();
          },
          () => this.ensureCamera(onReady, onCancel),
        );
      });
  }

  private applyCalibrationToRigs(): void {
    for (const r of this.rigs) {
      if (this.calibration) r.gestures.th = structuredClone(this.calibration.thresholds);
      else r.gestures.th = new HandRig(4 / 3).gestures.th;
    }
  }

  private startPlaying(): void {
    if (!this.session) {
      this.showTitle();
      return;
    }
    this.overlays.clear();
    this.state = 'playing';
    this.setHudVisible(true);
    this.applySettings();
    this.sfx.startAmbient();
    if (!this.weapon) {
      if (this.inputMode === 'mouse') this.equip('pulse');
      else {
        this.rack.setOpen(true);
      }
    }
    this.bg.setBoss(isBossQuestion(this.session));
    this.nextQuestion();
  }

  private pause(): void {
    if (this.state !== 'playing') return;
    this.state = 'paused';
    this.pausedAt = performance.now();
    if ('speechSynthesis' in window) speechSynthesis.cancel();
    const showPause = () =>
      this.overlays.pause({
        onResume: () => this.resume(),
        onSettings: () => this.showSettings(showPause),
        onQuit: () => {
          saveSession(this.session);
          this.showTitle();
        },
        onCalibrate: this.tracker?.active ? () => this.startCalibration(() => this.resume()) : undefined,
        onMouse: this.inputMode === 'hand' ? () => this.switchToMouse() : undefined,
      });
    showPause();
  }

  /** Push every in-game clock (shield, arcade deadline, pending timers) later by ms. */
  private shiftClocks(ms: number): void {
    if (this.qr) {
      this.qr.shieldUntil += ms;
      if (this.qr.deadline) this.qr.deadline += ms;
    }
    for (const t of this.timers) t.at += ms;
  }

  private resume(): void {
    if (this.state !== 'paused' && this.state !== 'calibrating') return;
    this.shiftClocks(performance.now() - this.pausedAt);
    this.overlays.clear();
    this.state = 'playing';
    this.setHudVisible(true);
    this.applySettings();
  }

  private switchToMouse(): void {
    this.inputMode = 'mouse';
    this.banner.hidden = true;
    this.lostShown = false;
    this.robo.forEach((r) => r.setOpacity(0));
    if (this.heldBy >= 0) this.heldBy = -1;
    if (!this.weapon) this.equip('pulse');
    this.rack.setOpen(false);
    if (this.state === 'paused') this.resume();
    this.applySettings();
  }

  private endGame(): void {
    const s = this.session!;
    this.state = 'ended';
    this.clearQuestion();
    this.setHudVisible(false);
    this.bg.setBoss(false);
    const best = s.score > this.progress.bestScore;
    this.progress.bestScore = Math.max(this.progress.bestScore, s.score);
    this.progress.bestStreak = Math.max(this.progress.bestStreak, s.bestStreak);
    saveProgress(this.progress);
    saveSession(null);
    this.overlays.end(s, {
      best,
      onAgain: () => {
        const qs = filterQuestions(this.lastFilters, new Set(this.progress.missedEver));
        this.session = createSession(s.mode, this.lastFilters, qs.length ? qs : QUESTIONS);
        this.startPlaying();
      },
      onMissed: () => {
        const ids = new Set(s.missed);
        this.session = createSession('study', ['missed'], QUESTIONS.filter((q) => ids.has(q.id)));
        this.lastFilters = ['missed'];
        this.startPlaying();
      },
      onTitle: () => this.showTitle(),
    });
  }

  // ---------------------------------------------------------------------------
  // Calibration
  // ---------------------------------------------------------------------------

  private startCalibration(done: () => void): void {
    if (this.state === 'playing') this.pausedAt = performance.now();
    this.state = 'calibrating';
    this.setHudVisible(false);
    this.calRun = new CalibrationRun();
    this.afterCalibration = done;
    const root = document.getElementById('overlays')!;
    root.innerHTML = '';
    const wrap = h('div', 'cal');
    wrap.innerHTML = `<div class="cal-box"><h2>Hand calibration <span style="color:var(--muted);font-size:18px">(about 15 seconds)</span></h2>
      <div class="cal-steps"></div><div class="cal-text"></div>
      <canvas class="cal-video" width="480" height="360"></canvas>
      <div class="cal-progress"><div></div></div>
      <div class="btn-row" style="justify-content:center"><button class="btn small" data-a="skip">Skip the corners</button><button class="btn small" data-a="cancel">Use defaults</button></div>
      <p style="color:var(--muted);font-size:15px">Tip: light your hand from the front and keep it 40–80 cm from the camera.</p></div>
      <div class="cal-dot" hidden></div><div class="cal-cursor" hidden></div>`;
    root.appendChild(wrap);
    const steps = wrap.querySelector('.cal-steps') as HTMLElement;
    for (let i = 0; i < 7; i++) steps.appendChild(h('i'));
    this.calEls = {
      text: wrap.querySelector('.cal-text')!,
      bar: wrap.querySelector('.cal-progress > div')!,
      steps,
      dot: wrap.querySelector('.cal-dot')!,
      cursor: wrap.querySelector('.cal-cursor')!,
      video: wrap.querySelector('.cal-video')!,
    };
    wrap.querySelector<HTMLButtonElement>('[data-a=skip]')!.onclick = () => {
      this.calRun?.skip();
      this.finishCalibration();
    };
    wrap.querySelector<HTMLButtonElement>('[data-a=cancel]')!.onclick = () => {
      this.calRun = null;
      this.calEls = null;
      this.exitCalibration();
    };
    this.renderCalibration();
  }

  private renderCalibration(): void {
    const c = this.calRun;
    const e = this.calEls;
    if (!c || !e) return;
    const order: CalStep[] = ['open', 'gun', 'drop', 'corner0', 'corner1', 'corner2', 'corner3'];
    const idx = order.indexOf(c.step);
    e.text.textContent = STEP_TEXT[c.step];
    e.bar.style.width = `${Math.round(c.progress * 100)}%`;
    Array.from(e.steps.children).forEach((d, i) => {
      d.className = i < idx ? 'done' : i === idx ? 'cur' : '';
    });
    const corner = c.step.startsWith('corner') ? CORNERS[Number(c.step.slice(-1))] : null;
    e.dot.hidden = !corner;
    e.cursor.hidden = !corner;
    if (corner) {
      e.dot.style.left = `${corner.x * window.innerWidth}px`;
      e.dot.style.top = `${corner.y * window.innerHeight}px`;
    }
    const box = e.text.parentElement as HTMLElement;
    box.style.top = corner ? '50%' : '50%';
  }

  private finishCalibration(): void {
    if (!this.calRun) return;
    const prev = this.calibration;
    const res = this.calRun.result();
    if (!res.affine && prev?.affine) res.affine = prev.affine;
    this.calibration = res;
    saveCalibration(res);
    this.applyCalibrationToRigs();
    this.calRun = null;
    this.calEls = null;
    this.sfx.unlock2();
    this.toast('Calibrated', '#3dff8f');
    this.exitCalibration();
  }

  private exitCalibration(): void {
    const done = this.afterCalibration;
    this.afterCalibration = null;
    this.overlays.clear();
    if (this.qr && done) {
      this.state = 'calibrating';
      this.resume();
      return;
    }
    done?.();
  }

  // ---------------------------------------------------------------------------
  // Questions
  // ---------------------------------------------------------------------------

  private clearQuestion(): void {
    this.qr = null;
    this.quiz.clear();
    this.drones.clear();
    this.timers = [];
    if ('speechSynthesis' in window) speechSynthesis.cancel();
  }

  private nextQuestion(): void {
    const s = this.session!;
    saveSession(s);
    this.quiz.clear();
    this.timers = [];
    const id = currentId(s);
    if (id === null) {
      this.endGame();
      return;
    }
    const q = QUESTION_BY_ID.get(id)!;
    const token = ++this.token;
    let choices: string[] = [];
    let correct = -1;
    let answers: string[] = [];
    if (q.type === 'choice') {
      const sh = shuffleChoices(q);
      choices = sh.choices;
      correct = sh.correct;
    } else {
      answers = matchAnswers(q);
    }
    const len = questionTextLength(q);
    const shieldSec = Math.min(CONFIG.quiz.shieldMaxSec, Math.max(CONFIG.quiz.shieldBaseSec, CONFIG.quiz.shieldBaseSec + (len - 140) / CONFIG.quiz.shieldCharsPerSec));
    const now = performance.now();
    let deadline: number | null = null;
    let timeMs = 0;
    if (s.mode === 'arcade') {
      const sec = Math.min(CONFIG.quiz.arcadeMaxSec, CONFIG.quiz.arcadeBaseSec + len / CONFIG.quiz.arcadeCharsPerSec) * (q.type === 'match' ? 1.8 : 1);
      timeMs = sec * 1000 + shieldSec * 1000;
      deadline = now + timeMs;
    }
    this.qr = {
      token, q, choices, correct, answers,
      shieldUntil: now + shieldSec * 1000,
      shieldMs: shieldSec * 1000,
      deadline, timeMs,
      phase: 'active',
      loaded: null,
      paired: new Set(),
      wrongInQuestion: false,
      promptOrder: q.type === 'match' ? q.pairs.map((_, i) => i) : [],
    };
    const modeLabel = MODE_INFO[s.mode].label + (isBossQuestion(s) ? ' · BOSS WAVE' : '');
    const meta = `${modeLabel}  ·  ${CATEGORY_LABEL[q.category]}  ·  ${s.completed} of ${s.total} cleared`;
    this.quiz.show(q, meta, choices, answers);
    this.updateMatchUi();
    this.drones.sync(this.quiz.cards);
    if (s.mode === 'arcade') {
      const panel = document.getElementById('question-panel')!;
      const tb = h('div', 'q-timer', '<div></div>');
      panel.appendChild(tb);
    }
    if (this.settings.readAloud && 'speechSynthesis' in window) {
      speechSynthesis.cancel();
      const parts = [q.question];
      if (q.type === 'choice') {
        if (q.passage) parts.push(q.passage);
        parts.push(...choices);
      } else parts.push('Shoot a card to load it, then shoot the character it belongs to.');
      const u = new SpeechSynthesisUtterance(parts.join('. '));
      u.rate = 0.95;
      speechSynthesis.speak(u);
    }
  }

  private updateMatchUi(): void {
    const r = this.qr;
    if (!r || r.q.type !== 'match') {
      this.quiz.setSub('');
      return;
    }
    const q = r.q as MatchQuestion;
    const done = r.paired.size;
    const loaded = r.loaded !== null;
    if (this.quiz.oneAtATime) {
      // only the next unpaired prompt is visible
      const next = r.promptOrder.find((i) => !r.paired.has(i));
      for (const c of this.quiz.cards) if (c.kind === 'prompt') this.quiz.setVisible(c, c.index === next);
      this.quiz.setSub(
        `Pair ${Math.min(done + 1, q.pairs.length)} of ${q.pairs.length}: ${loaded ? 'now shoot the character who said it' : 'shoot the quote card to load it'}`,
      );
    } else {
      this.quiz.setSub(`${done} of ${q.pairs.length} paired · ${loaded ? 'now shoot the matching character' : 'shoot a description to load it'}`);
    }
  }

  /** Points base for a hit: 100 × weapon bonus. */
  private basePoints(spec: WeaponSpec | undefined): number {
    return Math.round(100 * (spec?.points ?? 1));
  }

  private resolveHit(card: TargetCard, spec: WeaponSpec, token: number): void {
    const r = this.qr;
    const s = this.session;
    if (!r || !s || r.token !== token || r.phase !== 'active' || !card.alive) return;
    const now = performance.now();
    const center = this.cardWorld(card);
    if (now < r.shieldUntil) {
      this.sfx.deflect();
      this.fx.ring(center, 0x8fe9ff, 1.6, 0.4);
      this.toast('Shielded: read first!', '#8fe9ff', 900);
      return;
    }
    const test = s.mode === 'test';
    if (r.q.type === 'choice') {
      const right = card.index === r.correct;
      this.finishChoice(card, right, spec, test);
      return;
    }
    // ---- matching ----
    const q = r.q as MatchQuestion;
    if (card.kind === 'prompt') {
      r.loaded = card.index;
      for (const c of this.quiz.cards) {
        if (c.kind === 'prompt') {
          c.el.classList.toggle('loaded', c === card);
          this.quiz.setTag(c, c === card ? 'LOADED' : '');
        }
      }
      this.sfx.lock();
      this.fx.burst(center, 0xffd23f, 30, 3, 0.2, 0.5, 0);
      this.updateMatchUi();
      return;
    }
    if (r.loaded === null) {
      this.sfx.deflect();
      this.toast(this.quiz.oneAtATime ? 'Shoot the quote first to load it' : 'Shoot a description first to load it', '#ffd23f', 1300);
      return;
    }
    const prompt = this.quiz.card(`p${r.loaded}`)!;
    const right = r.answers[card.index] === q.pairs[r.loaded].answer;
    if (right || test) {
      // lock the pair
      r.paired.add(r.loaded);
      prompt.alive = false;
      prompt.el.classList.remove('loaded');
      prompt.el.classList.add(test ? 'locked-in' : 'paired');
      this.quiz.setTag(prompt, test ? 'LOCKED' : '✓ PAIRED');
      if (right) {
        if (!test) {
          card.el.classList.add('paired');
          card.alive = !q.pairs.every((p, i) => p.answer !== r.answers[card.index] || r.paired.has(i));
          this.quiz.setTag(card, '✓');
        }
        if (!test) {
          s.score += Math.round(this.basePoints(spec) * 0.5 * multiplier(s));
          this.floatPoints(card, Math.round(this.basePoints(spec) * 0.5 * multiplier(s)));
        }
      } else {
        r.wrongInQuestion = true;
      }
      if (this.quiz.oneAtATime || test) {
        this.fx.beam(this.cardWorld(prompt, 0.5), center, test ? 0xb48cff : 0x3dff8f, 0.12, 0.7);
      } else {
        this.quiz.addBeam(prompt.key, card.key);
      }
      this.sfx.lock();
      this.fx.burst(center, test ? 0xb48cff : 0x3dff8f, 50, 4, 0.22, 0.6, -2);
      r.loaded = null;
      this.updateMatchUi();
      if (r.paired.size === q.pairs.length) this.finishMatch(spec);
      return;
    }
    // wrong pair
    r.wrongInQuestion = true;
    s.streak = 0;
    card.el.classList.add('hit-wrong');
    this.fx.sparks(center);
    this.sfx.wrong();
    this.stage.addShake(0.3);
    this.at(500, () => card.el.classList.remove('hit-wrong'));
    const correctIdx = r.answers.indexOf(q.pairs[r.loaded].answer);
    const cc = this.quiz.card(`a${correctIdx}`);
    if (cc) {
      cc.el.classList.add('reveal');
      this.at(CONFIG.quiz.revealMs, () => cc.el.classList.remove('reveal'));
    }
    this.toast('Wrong match', '#ff4a5a', 1000);
  }

  private finishChoice(card: TargetCard, right: boolean, spec: WeaponSpec, test: boolean): void {
    const r = this.qr!;
    const s = this.session!;
    r.phase = 'resolving';
    const center = this.cardWorld(card);
    const res = recordAnswer(s, r.q, right, this.basePoints(spec));
    this.trackMissed(r.q.id, right);
    if (test) {
      card.el.classList.add('locked-in');
      this.fx.burst(center, 0xb48cff, 40, 3, 0.22, 0.6, 0);
      this.sfx.lock();
      this.afterAnswer(res, 750);
      return;
    }
    if (right) {
      card.el.classList.add('hit-right');
      this.explodeCard(card, spec);
      this.sfx.correct(s.streak);
      this.floatPoints(card, res.points);
      this.cardsDim(card);
      this.celebrateStreak();
      this.afterAnswer(res, CONFIG.quiz.nextDelayMs);
    } else {
      card.el.classList.add('hit-wrong');
      this.fx.sparks(center);
      this.sfx.wrong();
      this.stage.addShake(0.35);
      const cc = this.quiz.cards.find((c) => c.kind === 'choice' && c.index === r.correct);
      cc?.el.classList.add('reveal');
      for (const c of this.quiz.cards) if (c !== cc && c !== card) c.el.classList.add('dim');
      if (s.mode === 'arcade') this.toast(s.gameOver ? 'Shields down!' : `Shield lost · ${s.shields} left`, '#ff4a5a', 1400);
      else this.toast(s.mode === 'study' ? 'Not quite. It will come back later.' : 'Missed', '#ff4a5a', 1400);
      this.afterAnswer(res, CONFIG.quiz.revealMs);
    }
  }

  private finishMatch(spec: WeaponSpec): void {
    const r = this.qr!;
    const s = this.session!;
    r.phase = 'resolving';
    const right = !r.wrongInQuestion;
    const res = recordAnswer(s, r.q, right, this.basePoints(spec));
    this.trackMissed(r.q.id, right);
    if (s.mode === 'test') {
      this.afterAnswer(res, 900);
      return;
    }
    if (right) {
      this.sfx.explode(true);
      this.toast('All pairs matched!', '#3dff8f', 1300);
      for (const c of this.quiz.cards) if (c.visible) this.explodeCard(c, spec, false);
      this.celebrateStreak();
    } else {
      this.toast(s.mode === 'arcade' ? `Pairs done · shield lost (${s.shields} left)` : 'Pairs done. This one will come back.', '#ffd23f', 1500);
    }
    this.afterAnswer(res, 1400);
  }

  private afterAnswer(res: { bossStarted: boolean; finished: boolean }, delay: number): void {
    const s = this.session!;
    saveSession(s);
    if (res.bossStarted) {
      this.at(delay * 0.6, () => {
        this.sfx.boss();
        this.toast('BOSS WAVE · 3 questions · double points', '#ff3fd2', 2200);
        this.bg.setBoss(true);
      });
    } else if (!isBossQuestion(s)) {
      this.bg.setBoss(false);
    }
    this.at(delay, () => {
      if (s.over) this.endGame();
      else this.nextQuestion();
    });
  }

  private trackMissed(id: number, right: boolean): void {
    const set = new Set(this.progress.missedEver);
    if (right && !this.session!.missed.includes(id)) set.delete(id);
    if (!right) set.add(id);
    this.progress.missedEver = Array.from(set).sort((a, b) => a - b);
    saveProgress(this.progress);
  }

  private celebrateStreak(): void {
    const s = this.session!;
    if (s.streak > 0 && s.streak % 5 === 0) this.toast(`${s.streak} in a row!`, '#ffd23f', 1300);
    if (s.streak >= WEAPON_BY_ID.get('crossbow')!.unlockStreak && !this.progress.crossbowUnlocked) {
      this.progress.crossbowUnlocked = true;
      saveProgress(this.progress);
      this.sfx.unlock2();
      this.toast('Ghost Crossbow unlocked! Press 5 or grab it from the rack', '#9dffe0', 3000);
    }
  }

  private timeout(): void {
    const r = this.qr!;
    const s = this.session!;
    r.phase = 'resolving';
    const res = recordAnswer(s, r.q, false, 0);
    this.trackMissed(r.q.id, false);
    this.sfx.wrong();
    this.toast(s.gameOver ? 'Out of time · Shields down!' : `Out of time · ${s.shields} shield${s.shields === 1 ? '' : 's'} left`, '#ff4a5a', 1500);
    if (r.q.type === 'choice') {
      const cc = this.quiz.cards.find((c) => c.kind === 'choice' && c.index === r.correct);
      cc?.el.classList.add('reveal');
    }
    this.afterAnswer(res, CONFIG.quiz.revealMs);
  }

  private cardsDim(except: TargetCard): void {
    for (const c of this.quiz.cards) if (c !== except) c.el.classList.add('dim');
  }

  private explodeCard(card: TargetCard, spec: WeaponSpec | null, big = true): void {
    const center = this.cardWorld(card);
    const k = this.stage.pxToWorld(0);
    this.fx.shatter(center, card.rect.w * k, card.rect.h * k, spec?.color ?? 0x2ee8ff, big ? 60 : 24);
    this.fx.burst(center, 0xffb347, big ? 120 : 40, 7, 0.35, 0.9, -3);
    this.fx.burst(center, spec?.color ?? 0x2ee8ff, big ? 80 : 30, 5, 0.25, 0.8, -2);
    if (spec?.id === 'plasma') this.fx.ring(center, 0xff3fd2, 4, 0.6);
    this.fx.flash(center, 0xffc070, 40);
    if (big) {
      this.sfx.explode(spec?.id === 'plasma');
      this.stage.addShake(spec?.id === 'plasma' ? 0.7 : 0.45);
    }
    const drone = this.drones.worldPos(card.key);
    if (drone) this.fx.burst(drone, 0xff7a3a, 40, 5, 0.25, 0.6, -6);
    card.alive = false;
    this.at(120, () => card.el.classList.add('dead'));
    if (this.session && isBossQuestion(this.session)) this.bg.bossHit();
  }

  private floatPoints(card: TargetCard, pts: number): void {
    if (pts <= 0) return;
    const e = h('div', 'float-points', `+${pts}`);
    e.style.left = `${card.rect.x + card.rect.w / 2}px`;
    e.style.top = `${card.rect.y}px`;
    this.hud.appendChild(e);
    setTimeout(() => e.remove(), 1200);
  }

  private toast(text: string, color: string, ms = 1500): void {
    const t = h('div', 'toast');
    t.textContent = text;
    t.style.color = color;
    t.style.animationDuration = `${ms}ms`;
    this.toastWrap.appendChild(t);
    while (this.toastWrap.children.length > 2) this.toastWrap.firstElementChild!.remove();
    setTimeout(() => t.remove(), ms + 50);
  }

  private at(ms: number, fn: () => void): void {
    this.timers.push({ at: performance.now() + ms, fn });
  }

  private cardWorld(card: TargetCard, z = 0): THREE.Vector3 {
    return this.stage.screenToWorld(card.rect.x + card.rect.w / 2, card.rect.y + card.rect.h / 2, z);
  }

  // ---------------------------------------------------------------------------
  // Weapons and firing
  // ---------------------------------------------------------------------------

  private unlocked(id: WeaponId): boolean {
    return id !== 'crossbow' || this.progress.crossbowUnlocked;
  }

  private equip(id: WeaponId, bySlot = -1): void {
    if (!this.unlocked(id)) {
      this.toast(`Ghost Crossbow unlocks at a ${WEAPON_BY_ID.get('crossbow')!.unlockStreak} streak`, '#9dffe0', 1600);
      this.sfx.deflect();
      return;
    }
    if (this.heldModel) this.stage.fgScene.remove(this.heldModel);
    this.weapon = id;
    this.heldModel = buildWeapon(id);
    this.stage.fgScene.add(this.heldModel);
    this.heldBy = bySlot;
    this.rack.setOpen(false);
    this.sfx.grab();
    this.cooldownUntil = performance.now() + 250;
    const w = WEAPON_BY_ID.get(id)!;
    this.reticle.style.setProperty('--c', w.css);
  }

  private onMouseDown(e: MouseEvent): void {
    this.sfx.unlock();
    if (this.state !== 'playing' || e.button !== 0) return;
    if ((e.target as HTMLElement).closest('.interactive')) return;
    this.mouse = { x: e.clientX, y: e.clientY };
    this.mouseActiveUntil = performance.now() + 1500;
    if (this.rack.isOpen) {
      const slot = this.rackSlotAt(e.clientX, e.clientY, 80);
      if (slot) this.equip(slot);
      else if (this.weapon) this.rack.setOpen(false);
      return;
    }
    if (!this.weapon) this.equip('pulse');
    this.mouseThumb = 1;
    this.fire({ x: e.clientX, y: e.clientY });
  }

  private onKey(e: KeyboardEvent): void {
    if (e.key === 'Escape') {
      if (this.state === 'playing') this.pause();
      else if (this.state === 'paused') this.resume();
      e.preventDefault();
      return;
    }
    if (this.state !== 'playing') return;
    const w = WEAPONS.find((x) => x.key === e.key);
    if (w) {
      this.equip(w.id, this.inputMode === 'hand' ? this.primary : -1);
      return;
    }
    if (e.key === 'r' || e.key === 'R') this.rack.setOpen(!this.rack.isOpen);
    if (e.key === ' ') {
      e.preventDefault();
      if (!this.weapon) this.equip('pulse');
      this.mouseThumb = 1;
      this.fire({ ...this.aim });
    }
  }

  private rackSlotAt(x: number, y: number, radius: number): WeaponId | null {
    let best: WeaponId | null = null;
    let bd = radius;
    for (const s of this.rack.slots) {
      const p = this.stage.worldToScreen(s.holder.getWorldPosition(new THREE.Vector3()));
      const d = Math.hypot(p.x - x, p.y - y);
      if (d < bd) {
        bd = d;
        best = s.id;
      }
    }
    return best;
  }

  private muzzleWorld(): THREE.Vector3 {
    const m = this.heldModel?.getObjectByName('muzzle');
    if (m) return m.getWorldPosition(new THREE.Vector3());
    return this.stage.screenToWorld(this.stage.W * 0.75, this.stage.H * 0.95, 4);
  }

  private fire(aimPt: { x: number; y: number }): void {
    const now = performance.now();
    if (!this.weapon || now < this.cooldownUntil || this.rack.isOpen) return;
    const spec = WEAPON_BY_ID.get(this.weapon)!;
    this.cooldownUntil = now + (spec.charge + spec.cooldown) * 1000;
    const r = this.qr;
    const target = r && r.phase === 'active' ? pickTarget(aimPt.x, aimPt.y, this.quiz.shootable(), spec.tolerance) : null;
    const token = r?.token ?? -1;
    const launch = () => {
      const from = this.muzzleWorld();
      const to = target
        ? this.stage.screenToWorld(
            Math.min(Math.max(aimPt.x, target.rect.x + 8), target.rect.x + target.rect.w - 8),
            Math.min(Math.max(aimPt.y, target.rect.y + 8), target.rect.y + target.rect.h - 8),
            0,
          )
        : this.stage.screenToWorld(aimPt.x, aimPt.y, -4);
      this.sfx.fire(spec.id);
      this.fx.flash(from, spec.color, 30);
      this.fx.burst(from, spec.color, 18, 2.5, 0.16, 0.25, 0);
      this.recoil = Math.min(1.5, this.recoil + spec.recoil);
      this.stage.addShake(spec.shake);
      this.fx.projectile(spec.id, from, to, spec.travel, spec.color, () => {
        if (target) this.resolveHit(target, spec, token);
        else {
          this.fx.burst(to, spec.color, 14, 2, 0.15, 0.4, -4);
          this.sfx.miss();
        }
        if (spec.id === 'plasma') {
          this.fx.ring(to, spec.color, 3.2, 0.55);
          this.fx.burst(to, spec.color, 60, 5, 0.3, 0.7, -2);
          this.stage.addShake(0.3);
        }
      });
    };
    if (spec.charge > 0) {
      this.chargingUntil = now + spec.charge * 1000;
      this.sfx.charge();
      this.fx.charge(() => this.muzzleWorld(), spec.color, spec.charge);
      setTimeout(launch, spec.charge * 1000);
    } else launch();
  }

  // ---------------------------------------------------------------------------
  // Hand input
  // ---------------------------------------------------------------------------

  private onHands(t: number, hands: TrackedHand[]): void {
    if (!this.tracker) return;
    const aspect = this.tracker.aspect;
    // assign hands to rigs by label, keeping slots stable
    const used = new Set<number>();
    const assign: [TrackedHand, number][] = [];
    for (const hnd of hands) {
      let slot = this.rigs.findIndex((r, i) => !used.has(i) && r.label === hnd.label && t - r.lastSeen < 500);
      if (slot < 0) slot = this.rigs.findIndex((_, i) => !used.has(i) && (hnd.label === 'Left' ? i === 0 : i === 1));
      if (slot < 0) slot = this.rigs.findIndex((_, i) => !used.has(i));
      if (slot < 0) continue;
      used.add(slot);
      assign.push([hnd, slot]);
    }
    const gestures: (GestureState | null)[] = [null, null];
    const base = this.calibration?.depthBaseline ?? CONFIG.depth.baseline;
    for (const [hnd, slot] of assign) {
      gestures[slot] = this.rigs[slot].ingest(t, hnd.image, hnd.world, hnd.label);
      this.rigs[slot].retarget(this.stage, aspect, base, t);
    }
    // primary hand: the one holding the weapon, else the most prominent
    const tracked = this.rigs.map((r) => r.tracked(t));
    if (this.heldBy >= 0 && tracked[this.heldBy]) this.primary = this.heldBy;
    else {
      const cand = [0, 1].filter((i) => gestures[i]);
      if (cand.length) this.primary = cand.sort((a, b) => this.rigs[b].imageSize - this.rigs[a].imageSize)[0];
      else if (!tracked.some(Boolean)) this.primary = -1;
    }
    const p = this.primary;
    const g = p >= 0 ? gestures[p] : null;
    const rig = p >= 0 ? this.rigs[p] : null;

    if (this.state === 'calibrating' && this.calRun) {
      const raw = rig?.lastFrame && g ? rawAim(rig.lastFrame.image, aspect) : null;
      this.calRun.update(t, g ? g.measures : null, raw, rig?.imageSize ?? 0.2);
      if (raw && this.calEls) {
        const m = applyAffine(defaultAffine(), raw);
        this.calEls.cursor.style.left = `${m.x * window.innerWidth}px`;
        this.calEls.cursor.style.top = `${m.y * window.innerHeight}px`;
      }
      this.renderCalibration();
      if (this.calRun.step === 'done') this.finishCalibration();
      return;
    }
    if (!g || !rig?.lastFrame) return;

    // aim target (interpolated at render time)
    const raw = rawAim(rig.lastFrame.image, aspect);
    const m = applyAffine(this.calibration?.affine ?? defaultAffine(), raw);
    const W = window.innerWidth;
    const H = window.innerHeight;
    const target = { x: Math.min(W, Math.max(0, m.x * W)), y: Math.min(H, Math.max(0, m.y * H)) };
    if (this.haveHandAim) {
      this.handAimFrom = { ...this.currentHandAim(t) };
      if (t - this.handAimT0 < 200) this.handAimInterval += (t - this.handAimT0 - this.handAimInterval) * 0.2;
    } else this.handAimFrom = { ...target };
    this.handAimTo = target;
    this.handAimT0 = t;
    this.haveHandAim = true;

    if (this.state !== 'playing' || this.inputMode !== 'hand') return;
    this.openPalmProgress = g.openPalm ? g.openPalmProgress : 0;
    if (g.openPalmTriggered && !this.rack.isOpen) {
      this.rack.setOpen(true);
      this.sfx.click();
    }
    if (this.rack.isOpen && g.grabbed) {
      const recent = this.lastHover && t - this.lastHover.t < 400 ? this.lastHover.id : null;
      const slot = this.grabCandidate(p) ?? recent;
      if (slot) this.equip(slot, p);
      else this.rackMissUntil = performance.now() + 1500;
    }
    if (g.fired && g.fireAimTime !== null && !this.rack.isOpen) {
      if (!this.weapon) {
        this.toast('Grab a weapon first: open palm brings the rack', '#2ee8ff', 1500);
        return;
      }
      const aimAt = this.aimHistory.at(g.fireAimTime) ?? this.aim;
      this.fire(aimAt);
    }
  }

  private currentHandAim(now: number): { x: number; y: number } {
    const k = Math.min(1, Math.max(0, (now - this.handAimT0) / Math.max(16, this.handAimInterval)));
    return {
      x: this.handAimFrom.x + (this.handAimTo.x - this.handAimFrom.x) * k,
      y: this.handAimFrom.y + (this.handAimTo.y - this.handAimFrom.y) * k,
    };
  }

  /** Weapon slot within reach of the robotic hand on screen. */
  private grabCandidate(slot: number): WeaponId | null {
    const rh = this.robo[slot];
    if (!rh) return null;
    const pts = rh.points;
    const palm = new THREE.Vector3().add(pts[0]).add(pts[5]).add(pts[9]).add(pts[17]).multiplyScalar(0.25);
    const p = this.stage.worldToScreen(palm);
    const a = this.stage.worldToScreen(pts[0]);
    const b = this.stage.worldToScreen(pts[9]);
    const size = Math.max(40, Math.hypot(a.x - b.x, a.y - b.y));
    const id = this.rackSlotAt(p.x, p.y, size * CONFIG.gestures.grabRadius);
    return id;
  }

  // ---------------------------------------------------------------------------
  // Frame loop
  // ---------------------------------------------------------------------------

  private frame = (now: number): void => {
    requestAnimationFrame(this.frame);
    const gapMs = now - this.lastT;
    const dt = Math.min(0.1, gapMs / 1000);
    this.lastT = now;
    const playing = this.state === 'playing';
    // A long stall (first shader compile, a hidden tab, a slow machine) is time the player
    // never saw: treat it like a pause so it doesn't eat the shield or the arcade clock.
    if (playing && gapMs > CONFIG.quiz.stallMs) this.shiftClocks(gapMs - 100);

    // timers
    if (playing) {
      for (let i = this.timers.length - 1; i >= 0; i--) {
        if (now >= this.timers[i].at) {
          const t = this.timers[i];
          this.timers.splice(i, 1);
          t.fn();
        }
      }
    }

    // ---- aim ----
    const handTracked = this.inputMode === 'hand' && this.primary >= 0 && this.rigs[this.primary]?.tracked(now);
    const mouseActive = now < this.mouseActiveUntil || this.inputMode === 'mouse' || !handTracked;
    let aim: { x: number; y: number };
    if (!mouseActive && this.haveHandAim) {
      aim = this.currentHandAim(now);
      if (this.settings.aimAssist) aim = this.assist(aim);
    } else aim = { ...this.mouse };
    this.aim = aim;
    this.aimHistory.push(now, aim.x, aim.y);

    // ---- question state ----
    const r = this.qr;
    const spec = this.weapon ? WEAPON_BY_ID.get(this.weapon)! : null;
    this.aimedCard = null;
    if (r && playing) {
      const shield = now < r.shieldUntil ? (r.shieldMs - (r.shieldUntil - now)) / r.shieldMs : null;
      this.quiz.setShield(shield);
      if (r.phase === 'active' && !this.rack.isOpen) this.aimedCard = pickTarget(aim.x, aim.y, this.quiz.shootable(), spec?.tolerance ?? 14);
      if (r.deadline && r.phase === 'active') {
        const left = Math.max(0, r.deadline - now);
        const bar = document.querySelector('.q-timer > div') as HTMLElement | null;
        if (bar) bar.style.transform = `scaleX(${left / r.timeMs})`;
        const sec = Math.ceil(left / 1000);
        if (sec <= 5 && sec !== this.lastTickSec && left > 0) {
          this.lastTickSec = sec;
          this.sfx.tick();
        }
        if (left <= 0) this.timeout();
      }
    }
    if (this.state !== 'paused') this.quiz.update(dt, playing ? aim : null, this.aimedCard, this.settings.reducedMotion, false);

    // ---- hands ----
    this.updateHands(now, dt, aim);

    // ---- HUD ----
    if (playing) this.updateHud(now, aim, spec);
    this.updateRackLabels();
    if (this.settings.showPreview && this.inputMode === 'hand' && this.tracker?.active && (playing || this.state === 'paused')) this.drawPreview(this.preview);
    if (this.state === 'calibrating' && this.calEls && this.tracker?.active) this.drawPreview(this.calEls.video);

    // ---- 3D ----
    const sim = this.state === 'paused' ? 0 : dt;
    this.rack.update(sim, (id) => this.unlocked(id), this.weapon, this.highlightSlot);
    this.bg.update(sim, this.settings.reducedMotion);
    this.drones.update(sim, this.quiz.cards);
    this.fx.update(sim);
    const off = this.stage.render(dt, this.settings.reducedMotion);
    this.quizLayer.style.transform = off.x || off.y ? `translate(${off.x.toFixed(1)}px, ${off.y.toFixed(1)}px)` : '';
  };

  private assist(aim: { x: number; y: number }): { x: number; y: number } {
    const R = CONFIG.aim.assistRadius;
    let best: TargetCard | null = null;
    let bd = Infinity;
    for (const c of this.quiz.shootable()) {
      const d = distToRect(aim.x, aim.y, c.rect);
      if (d < bd) {
        bd = d;
        best = c;
      }
    }
    if (!best || bd <= 0 || bd > R) return aim;
    const inset = 14;
    const cx = Math.min(Math.max(aim.x, best.rect.x + inset), best.rect.x + best.rect.w - inset);
    const cy = Math.min(Math.max(aim.y, best.rect.y + inset), best.rect.y + best.rect.h - inset);
    const k = CONFIG.aim.assistStrength * (1 - bd / R);
    return { x: aim.x + (cx - aim.x) * k, y: aim.y + (cy - aim.y) * k };
  }

  private updateHands(now: number, dt: number, aim: { x: number; y: number }): void {
    this.recoil = Math.max(0, this.recoil - dt * 5);
    this.mouseThumb = Math.max(0, this.mouseThumb - dt * 7);
    const aimWorld = this.stage.screenToWorld(aim.x, aim.y, -6);
    const inGame = this.state === 'playing' || this.state === 'paused';
    const handMode = this.inputMode === 'hand' && !!this.tracker?.active;
    let weaponHand: RoboticHand | null = null;

    // camera hands
    this.highlightSlot = null;
    for (let i = 0; i < this.robo.length; i++) {
      const rig = this.rigs[i];
      const rh = this.robo[i];
      if (!handMode || !rig || !inGame) {
        rh.setOpacity(0);
        continue;
      }
      const op = rig.opacity(now);
      if (op <= 0) {
        rh.setOpacity(0);
        continue;
      }
      const pts = rig.sample(now).map((p) => p.clone());
      const holding = this.heldBy === i && !!this.weapon;
      if (holding) aimPose(pts, aimWorld, 0.85);
      this.applyRecoil(pts, holding ? this.recoil : 0, aimWorld);
      rh.setPose(pts);
      const want = this.textOverlap(this.poseBox(pts)) ? 0.35 : 1;
      this.handFade[i] += (want - this.handFade[i]) * Math.min(1, dt * 10);
      rh.setOpacity(op * this.handFade[i]);
      rh.setGlow(rig.lastGesture?.fingerGun ? 1.6 : 1.0);
      if (holding) weaponHand = rh;
      if (this.rack.isOpen && i === this.primary) {
        this.highlightSlot = this.grabCandidate(i);
        if (this.highlightSlot) this.lastHover = { id: this.highlightSlot, t: performance.now() };
      }
    }

    // mouse hand: a posed finger gun that follows the reticle
    const showMouseHand = inGame && !!this.weapon && !this.rack.isOpen && (!handMode || this.heldBy < 0);
    if (!showMouseHand) this.mouseHand.setOpacity(0);
    if (showMouseHand) {
      // a right hand seen from behind: fingers into the screen, thumb on top
      const synth = synthHand({ indexCurl: 0, otherCurl: 1, thumbDrop: this.mouseThumb, rotX: Math.PI / 2, rotZ: -Math.PI / 2, left: true });
      const sx = this.stage.W * (0.79 + (aim.x / this.stage.W - 0.5) * 0.12);
      const sy = this.stage.H * (0.99 + (aim.y / this.stage.H - 0.5) * 0.04);
      const anchor = this.stage.screenToWorld(sx, sy, 5.2);
      const pts = poseFromWorld(synth.world, anchor, Array.from({ length: 21 }, () => new THREE.Vector3()));
      aimPose(pts, aimWorld, 0.9);
      this.applyRecoil(pts, this.recoil, aimWorld);
      this.mouseHand.setPose(pts);
      const want = this.textOverlap(this.poseBox(pts)) ? 0.35 : 1;
      this.handFade[2] += (want - this.handFade[2]) * Math.min(1, dt * 10);
      this.mouseHand.setOpacity(this.handFade[2]);
      weaponHand = this.mouseHand;
    }

    // held weapon
    if (this.heldModel) {
      if (weaponHand) {
        this.heldModel.visible = true;
        const p = weaponHand.points;
        // mounted along the index finger like a gauntlet, barrel past the fingertip
        const grip = new THREE.Vector3().lerpVectors(p[5], p[6], 0.35).lerp(p[9], 0.25);
        const n = new THREE.Vector3().subVectors(p[5], p[0]).cross(new THREE.Vector3().subVectors(p[17], p[0])).normalize();
        grip.addScaledVector(n, -0.06);
        this.heldModel.position.copy(grip);
        this.heldModel.lookAt(aimWorld);
        this.heldModel.rotateX(-this.recoil * 0.35);
        const charging = now < this.chargingUntil;
        this.heldModel.scale.setScalar(1.3 * (charging ? 1 + Math.sin(now * 0.06) * 0.03 : 1));
        const fade = weaponHand === this.mouseHand ? this.handFade[2] : this.handFade[this.robo.indexOf(weaponHand)] ?? 1;
        this.heldModel.traverse((o) => {
          const m = (o as THREE.Mesh).material as THREE.MeshStandardMaterial | undefined;
          if (m && m.isMaterial) {
            if (m.userData.baseOpacity === undefined) m.userData.baseOpacity = m.transparent ? m.opacity : 1;
            m.transparent = true;
            m.opacity = m.userData.baseOpacity * fade;
          }
        });
        const glowMats = this.heldModel.userData.glow as THREE.MeshStandardMaterial[];
        for (const gm of glowMats) gm.emissiveIntensity = charging ? 6 : 2.5 + this.recoil * 2;
      } else this.heldModel.visible = false;
    }
  }

  /** Screen-space bounding box of a pose. */
  private poseBox(pts: THREE.Vector3[]): { x: number; y: number; w: number; h: number } {
    let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
    for (const p of pts) {
      const s = this.stage.worldToScreen(p);
      x0 = Math.min(x0, s.x); y0 = Math.min(y0, s.y); x1 = Math.max(x1, s.x); y1 = Math.max(y1, s.y);
    }
    const pad = 24;
    return { x: x0 - pad, y: y0 - pad, w: x1 - x0 + pad * 2, h: y1 - y0 + pad * 2 };
  }

  /** Text always wins: the hand turns see-through when it covers an answer or panel. */
  private textOverlap(box: { x: number; y: number; w: number; h: number }): boolean {
    const hit = (r: { x: number; y: number; w: number; h: number }) =>
      box.x < r.x + r.w && r.x < box.x + box.w && box.y < r.y + r.h && r.y < box.y + box.h;
    for (const c of this.quiz.cards) if (c.visible && !c.el.classList.contains('dead') && hit(c.rect)) return true;
    for (const id of ['question-panel', 'passage-panel']) {
      const e = document.getElementById(id);
      if (!e || e.hidden || e.style.visibility === 'hidden') continue;
      const b = e.getBoundingClientRect();
      if (hit({ x: b.left, y: b.top, w: b.width, h: b.height })) return true;
    }
    return false;
  }

  private applyRecoil(pts: THREE.Vector3[], amount: number, aimWorld: THREE.Vector3): void {
    if (amount <= 0) return;
    const dir = new THREE.Vector3().subVectors(aimWorld, pts[0]).normalize();
    const pivot = pts[0];
    const axis = new THREE.Vector3().crossVectors(dir, new THREE.Vector3(0, 1, 0)).normalize();
    const q = new THREE.Quaternion().setFromAxisAngle(axis, -amount * 0.35);
    for (const p of pts) {
      p.sub(pivot).applyQuaternion(q).add(pivot);
      p.addScaledVector(dir, -amount * 0.25);
      p.y += amount * 0.05;
    }
  }

  private updateHud(now: number, aim: { x: number; y: number }, spec: WeaponSpec | null): void {
    const s = this.session!;
    const r = this.qr;
    this.reticle.style.transform = `translate(${aim.x}px, ${aim.y}px)`;
    this.reticle.classList.toggle('on-target', !!this.aimedCard);
    this.reticle.classList.toggle('blocked', !!r && now < r.shieldUntil);
    const ch = this.reticle.querySelector('.charge') as SVGCircleElement;
    if (now < this.chargingUntil && spec) {
      const k = 1 - (this.chargingUntil - now) / (spec.charge * 1000);
      ch.setAttribute('stroke-dasharray', `${(k * 119).toFixed(1)} 200`);
    } else {
      const cd = spec ? Math.max(0, this.cooldownUntil - now) / ((spec.cooldown + spec.charge) * 1000) : 0;
      ch.setAttribute('stroke-dasharray', `${(cd * 119).toFixed(1)} 200`);
    }

    const mult = multiplier(s);
    const shields =
      s.mode === 'arcade'
        ? `<span class="pill-item"><span class="shields-row">${[0, 1, 2].map((i) => `<i class="shield-icon${i < s.shields ? '' : ' lost'}"></i>`).join('')}</span></span>`
        : '';
    const html = `<span class="pill-item"><b>${s.score.toLocaleString()}</b> pts</span>
      <span class="pill-item"><b>${s.streak}</b> streak</span>
      ${s.mode === 'arcade' ? `<span class="pill-item mult"><b>x${mult}</b></span>` : ''}${shields}
      <span class="pill-item"><b>${s.completed}/${s.total}</b> cleared</span>`;
    if (this.statsEl.dataset.h !== html) {
      this.statsEl.innerHTML = html;
      this.statsEl.dataset.h = html;
    }
    const hand = this.inputMode === 'hand';
    const wtxt = this.rack.isOpen
      ? hand
        ? performance.now() < this.rackMissUntil
          ? '<b style="--c:#ffd36b">Missed the rack</b> · move your hand right onto a blaster, then close it'
          : '<b style="--c:#2ee8ff">Weapon rack</b> · put your hand on a blaster and close your fist'
        : '<b style="--c:#2ee8ff">Weapon rack</b> · click a blaster or press <kbd>1</kbd>–<kbd>5</kbd>'
      : spec
        ? `<b style="--c:${spec.css}">${spec.name}</b> · ${hand ? 'thumb drop fires · open palm swaps' : 'click fires · <kbd>1</kbd>–<kbd>5</kbd> swap · <kbd>Esc</kbd> pause'}`
        : 'No weapon';
    if (this.weaponHud.dataset.h !== wtxt) {
      this.weaponHud.innerHTML = wtxt;
      this.weaponHud.dataset.h = wtxt;
    }

    // palm-hold meter near the hand
    const showMeter = hand && this.openPalmProgress > 0.05 && !this.rack.isOpen && this.primary >= 0;
    this.palmMeter.style.display = showMeter ? '' : 'none';
    if (showMeter) {
      const rp = this.robo[this.primary].points[9];
      const sp = this.stage.worldToScreen(rp);
      this.palmMeter.style.left = `${sp.x}px`;
      this.palmMeter.style.top = `${sp.y - 70}px`;
      this.palmMeter.querySelector('.pm')!.setAttribute('stroke-dasharray', `${(this.openPalmProgress * 163).toFixed(1)} 200`);
    }

    // lost-hand message
    if (hand) {
      const anyTracked = this.rigs.some((rg) => now - rg.lastSeen <= CONFIG.tracking.lostMessageMs);
      if (anyTracked) this.noHandSince = 0;
      else if (!this.noHandSince) this.noHandSince = now;
      const show = !anyTracked && now - this.noHandSince > 0 && now >= this.mouseActiveUntil;
      if (show !== this.lostShown) {
        this.lostShown = show;
        this.banner.hidden = !show;
        if (show) {
          this.banner.innerHTML = `<b>Show your hand to the camera.</b><small>Keep it 40–80 cm away, lit from the front. The mouse works meanwhile.</small><button class="btn small">Switch to mouse</button>`;
          this.banner.querySelector('button')!.onclick = () => this.switchToMouse();
        }
      }
    } else if (this.lostShown) {
      this.lostShown = false;
      this.banner.hidden = true;
    }
  }

  private updateRackLabels(): void {
    const show = this.rack.visibleAmount > 0.6 && (this.state === 'playing' || this.state === 'paused');
    this.rack.slots.forEach((s, i) => {
      const l = this.rackLabels[i];
      l.style.display = show ? '' : 'none';
      if (!show) return;
      const w = WEAPONS[i];
      const p = this.stage.worldToScreen(s.holder.getWorldPosition(new THREE.Vector3()));
      l.style.left = `${p.x}px`;
      l.style.top = `${p.y + 40}px`;
      const ok = this.unlocked(w.id);
      l.classList.toggle('locked', !ok);
      l.title = ok ? w.blurb : '';
      const html = ok ? `${w.key} · ${esc(w.name)}` : `${w.key} · 🔒 ${w.unlockStreak}-streak`;
      if (l.dataset.h !== html) {
        l.innerHTML = html;
        l.dataset.h = html;
      }
    });
  }

  private drawPreview(c: HTMLCanvasElement): void {
    const v = this.tracker?.video;
    if (!v || v.readyState < 2) return;
    const g = c.getContext('2d')!;
    g.save();
    g.translate(c.width, 0);
    g.scale(-1, 1); // mirrored like a selfie
    g.drawImage(v, 0, 0, c.width, c.height);
    g.restore();
    const now = performance.now();
    this.rigs.forEach((r, i) => {
      if (!r.lastFrame || now - r.lastSeen > 300) return;
      const pts = r.lastFrame.image.map((p) => ({ x: (1 - p.x) * c.width, y: p.y * c.height }));
      g.strokeStyle = i === 0 ? '#2ee8ff' : '#ff5fdc';
      g.lineWidth = c.width / 160;
      g.beginPath();
      for (const [a, b] of BONES) {
        g.moveTo(pts[a].x, pts[a].y);
        g.lineTo(pts[b].x, pts[b].y);
      }
      g.stroke();
      g.fillStyle = '#fff';
      for (const p of pts) {
        g.beginPath();
        g.arc(p.x, p.y, c.width / 140, 0, Math.PI * 2);
        g.fill();
      }
      const gs = r.lastGesture;
      if (gs) {
        g.fillStyle = 'rgba(0,0,0,.6)';
        g.fillRect(0, c.height - 26, c.width, 26);
        g.fillStyle = '#fff';
        g.font = `${Math.round(c.width / 22)}px system-ui`;
        const label = gs.fingerGun ? (gs.thumbUp ? 'finger gun · armed' : 'finger gun · thumb down') : gs.fist ? 'fist' : gs.openPalm ? 'open palm' : 'hand';
        g.fillText(label, 8, c.height - 8);
      }
    });
  }
}
