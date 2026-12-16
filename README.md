# Hamlet Blaster

A webcam shooting gallery for English IV *Hamlet* review. Your real hand, seen by the webcam, drives a 3D robotic hand. Grab a blaster from the rack, make a finger gun, aim at the right answer and drop your thumb to fire. All 80 questions are in `src/data/questions.json`, word for word.

**Privacy:** the camera feed is processed in your browser by MediaPipe and never leaves your computer. There are no uploads, no recording and no accounts. The hand model and its WebAssembly runtime are served from `public/`, so the game makes no network requests once loaded.

| Title | Longest question (id 68) |
| --- | --- |
| ![Title screen](docs/01-title.png) | ![Question 68](docs/q68.png) |
| **Matching (id 39)** | **Passage (id 65)** |
| ![Matching question](docs/q39.png) | ![Passage question](docs/q65.png) |

**Play online:** https://contactordorma-cmyk.github.io/hamlet-blaster/ (Chrome or Edge; allow the camera, or play with the mouse).

## Run it

```bash
npm install
```

```bash
npm run dev
```

Open http://localhost:5173 in Chrome or Edge. The camera only works on `localhost` or `https`.

Other commands:

```bash
npm test          # 30 unit tests: question data, shuffling, session rules, gestures
```

```bash
npm run build     # type-check + production build into dist/
```

```bash
npm run preview   # serve the production build
```

## Modes and filters

| Mode | Rules |
| --- | --- |
| **Study** | No timer. A miss comes back 5–8 questions later and must then be answered right twice. |
| **Arcade** | Per-question timer, combo multiplier (up to x4), 3 shields, boss wave every 20 questions. |
| **Test run** | All selected questions once, no hints or reveals, score at the end. |

Filters: literary terms, characters, plot, matching, and "only what I missed", which uses your saved history. Progress is saved in `localStorage`, so after a refresh the title screen offers **Resume**.

Question types:
- **Choice:** shoot the right answer.
- **Matching:** shoot a prompt to load it, then shoot the character. Correct pairs lock together with a beam. When prompts are long, they are shown one at a time.
- **Passage:** the passage sits in a side panel.

Answers are shuffled unless a question has `lockOrder`. Each new question is shielded for 1.5 s (up to 4.5 s for long questions), so you have time to read before you can shoot.

## Gestures

| Do this | It does |
| --- | --- |
| **Open palm, held 0.6 s** (all fingers out, thumb spread) | Brings up the weapon rack |
| **Hand over a blaster, then close your fist** | Grabs it. It snaps to your hand and stays there. |
| **Finger gun** (index out, other three curled, thumb up) | Aims. The reticle follows your hand, nudged a little toward where the index finger points. |
| **Drop your thumb** onto the side of your index finger | Fires once. Lift the thumb to re-arm. The shot uses where you were aiming ~100 ms *before* the thumb moved, so the trigger motion doesn't pull your aim. |

- Push your hand toward the camera and the robotic hand reaches forward.
- Either hand works. The hand holding the weapon stays in charge.
- If tracking drops, the robotic hand holds its pose for 250 ms, then fades, and the game shows "Show your hand to the camera".
- Light aim assist pulls the reticle toward nearby answers (it can be turned off in Settings). A blast that covers two answers only ever counts the one nearest the reticle.

**Calibration** (about 15 s; runs automatically the first time you play with the camera, and can be redone from the title screen, Settings or the pause menu) has four steps: open hand, finger gun, thumb drop twice, then point at the four corners. It sets your personal finger and thumb thresholds and maps your comfortable reach to the full screen. It is saved in `localStorage` under `hamletBlaster.calibration.v1`.

### Mouse and keyboard (always available)

The whole game is playable without a camera.

| Input | Action |
| --- | --- |
| Move the mouse | Aim |
| Click / Space | Fire |
| `1`–`5` | Pick a weapon |
| `R` | Open or close the rack |
| `Esc` | Pause |

If the camera is denied or missing, or no hand is seen, the game says so and offers mouse mode.

### Weapons

| # | Weapon | Feel |
| --- | --- | --- |
| 1 | Pulse Pistol | Fast, precise |
| 2 | Scatter Blaster | Wide spread, slow |
| 3 | Rail Beam | 0.5 s charge, pierces, x1.5 points |
| 4 | Plasma Launcher | Slow arcing orb, big splash |
| 5 | Ghost Crossbow | Unlocks at a 10-answer streak, x2 points |

## Lighting and setup tips

- Light your **face and hands from the front**: a lamp behind the laptop works well. A bright window behind you is the most common cause of lost tracking.
- Sit about an arm's length from the camera, with your hand at chest height. Your whole hand, wrist included, should be in the frame. The webcam preview (bottom left, can be hidden in Settings) shows the skeleton when tracking works.
- Plain backgrounds help. Long sleeves that cover the wrist can confuse the model.
- Keep your hand side-on to the camera when you aim, like holding a real pistol. A thumb drop seen edge-on from directly in front is harder to read.
- If shots misfire or never fire, run **Calibrate** again in the lighting you'll actually play in.

## Tuning

Every tunable number is in **`src/config.ts`**, each with a comment:

| Area | Settings |
| --- | --- |
| Gesture thresholds | `gestures.*`: finger extend/curl ratios, `thumbUpOn` / `thumbDownOn` hammer thresholds, `minUpMs` re-arm time, `aimLookbackMs`, `openPalmHoldMs`, `grabRadius` |
| Smoothing | `oneEuro.image` and `oneEuro.world`. Lower `minCutoff` means a steadier hand at rest; higher `beta` means less lag on fast moves. |
| Aim | `aim.pointingGain`, `aim.defaultCenter` / `defaultSpan` (uncalibrated mapping), `aim.assistRadius` / `assistStrength` |
| Reach | `depth.baseline`, `depth.gain` |
| Quiz timing | `quiz.*`: shield time, requeue distance, reveal time, arcade timer, boss frequency |
| Readability | `layout.minFont` (never below 20 px at 1280x720), `layout.bottomReserve` |

All gesture thresholds are ratios of your hand size, so they hold at any distance from the camera. After calibrating, your saved per-user thresholds override the finger and thumb defaults. To go back to the defaults, delete the `hamletBlaster.calibration.v1` key in your browser's localStorage (DevTools, Application tab), or simply recalibrate.

## Code map

```
src/data/questions.json     the 80 questions (verbatim)
src/quiz/model.ts           types, shuffling, filters, validation
src/quiz/session.ts         modes, requeue rules, scoring, save/resume
src/quiz/QuizView.ts        answer cards, question/passage panels, auto-fit text layout
src/tracking/HandTracker.ts camera + MediaPipe HandLandmarker (GPU, CPU fallback)
src/tracking/HandRig.ts     One Euro smoothing, 3D placement, interpolation, loss/fade
src/tracking/OneEuro.ts     One Euro filter
src/input/Gestures.ts       gesture recognizer (hysteresis), aim mapping, aim history, target picking
src/input/Calibration.ts    calibration steps and fitting
src/render/*                stage, castle background, robotic hand, weapons, effects, drones
src/game/Game.ts            the game loop that ties it all together
src/audio/*                 Web Audio sound effects (synthesized, no audio files)
tests/*                     unit tests
```

Every push to `main` is tested, built and published to the `gh-pages` branch (which GitHub Pages serves) by `.github/workflows/deploy.yml`.

Debug shortcut: `http://localhost:5173/?q=68,39,65` starts a mouse-mode study run with just those question ids (add `&mode=arcade` or `&mode=test`).
