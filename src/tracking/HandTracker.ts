import { FilesetResolver, HandLandmarker } from '@mediapipe/tasks-vision';
import type { P3 } from '../input/Gestures';

export type CameraErrorKind = 'denied' | 'no-camera' | 'insecure' | 'in-use' | 'model' | 'unknown';

export class CameraError extends Error {
  constructor(public kind: CameraErrorKind, message: string) {
    super(message);
  }
}

export interface TrackedHand {
  /** MediaPipe's handedness label (it assumes a mirrored image, so it is swapped for raw webcam input). */
  label: string;
  score: number;
  image: P3[];
  world: P3[];
}

const BASE = import.meta.env.BASE_URL;

/**
 * Webcam + MediaPipe HandLandmarker. Video never leaves the device:
 * frames go straight from the <video> element into the local WASM model.
 */
export class HandTracker {
  readonly video: HTMLVideoElement;
  private landmarker: HandLandmarker | null = null;
  private stream: MediaStream | null = null;
  private running = false;
  private lastVideoTime = -1;
  delegate: 'GPU' | 'CPU' = 'GPU';
  fps = 0;
  private fpsT = 0;
  private fpsN = 0;
  onFrame: (t: number, hands: TrackedHand[]) => void = () => {};

  constructor() {
    this.video = document.createElement('video');
    this.video.playsInline = true;
    this.video.muted = true;
    this.video.autoplay = true;
  }

  get aspect(): number {
    return this.video.videoWidth && this.video.videoHeight ? this.video.videoWidth / this.video.videoHeight : 4 / 3;
  }

  get active(): boolean {
    return this.running;
  }

  async start(onStatus: (s: string) => void = () => {}): Promise<void> {
    if (!window.isSecureContext) {
      throw new CameraError('insecure', 'The camera only works on localhost or HTTPS. Open the game at http://localhost:5173.');
    }
    if (!navigator.mediaDevices?.getUserMedia) {
      throw new CameraError('no-camera', 'This browser does not give pages access to a camera.');
    }
    onStatus('Asking for camera access…');
    try {
      this.stream = await navigator.mediaDevices.getUserMedia({
        video: { width: { ideal: 640 }, height: { ideal: 480 }, frameRate: { ideal: 30 }, facingMode: 'user' },
        audio: false,
      });
    } catch (e) {
      const name = (e as DOMException)?.name ?? '';
      if (name === 'NotAllowedError' || name === 'SecurityError' || name === 'PermissionDeniedError')
        throw new CameraError('denied', 'Camera access was denied.');
      if (name === 'NotFoundError' || name === 'OverconstrainedError' || name === 'DevicesNotFoundError')
        throw new CameraError('no-camera', 'No camera was found.');
      if (name === 'NotReadableError' || name === 'TrackStartError' || name === 'AbortError')
        throw new CameraError('in-use', 'The camera is busy (another app may be using it).');
      throw new CameraError('unknown', `The camera could not start (${name || String(e)}).`);
    }
    this.video.srcObject = this.stream;
    await this.video.play().catch(() => {});
    await new Promise<void>((res) => {
      if (this.video.readyState >= 2) res();
      else this.video.addEventListener('loadeddata', () => res(), { once: true });
    });

    onStatus('Loading the hand tracker (runs on your device)…');
    try {
      const fileset = await FilesetResolver.forVisionTasks(`${BASE}mediapipe/wasm`);
      const make = (delegate: 'GPU' | 'CPU') =>
        HandLandmarker.createFromOptions(fileset, {
          baseOptions: { modelAssetPath: `${BASE}models/hand_landmarker.task`, delegate },
          runningMode: 'VIDEO',
          numHands: 2,
          minHandDetectionConfidence: 0.5,
          minHandPresenceConfidence: 0.5,
          minTrackingConfidence: 0.5,
        });
      try {
        this.landmarker = await make('GPU');
        this.delegate = 'GPU';
      } catch (gpuErr) {
        console.warn('[tracker] GPU delegate failed, falling back to CPU', gpuErr);
        this.landmarker = await make('CPU');
        this.delegate = 'CPU';
      }
    } catch (e) {
      this.stop();
      throw new CameraError('model', `The hand tracking model could not load: ${String(e)}`);
    }
    this.running = true;
    this.loop();
  }

  private loop = (): void => {
    if (!this.running || !this.landmarker) return;
    const v = this.video;
    if (v.readyState >= 2 && v.currentTime !== this.lastVideoTime) {
      this.lastVideoTime = v.currentTime;
      const t = performance.now();
      let hands: TrackedHand[] = [];
      try {
        const res = this.landmarker.detectForVideo(v, t);
        const handed = (res as unknown as { handedness?: { categoryName: string; score: number }[][]; handednesses?: { categoryName: string; score: number }[][] });
        const hlist = handed.handedness ?? handed.handednesses ?? [];
        hands = res.landmarks.map((lm, i) => ({
          label: hlist[i]?.[0]?.categoryName ?? (i === 0 ? 'Right' : 'Left'),
          score: hlist[i]?.[0]?.score ?? 1,
          image: lm.map((p) => ({ x: p.x, y: p.y, z: p.z })),
          world: (res.worldLandmarks[i] ?? []).map((p) => ({ x: p.x, y: p.y, z: p.z })),
        }));
      } catch (e) {
        console.warn('[tracker] detect failed', e);
      }
      this.fpsN++;
      if (t - this.fpsT > 1000) {
        this.fps = (this.fpsN * 1000) / (t - this.fpsT);
        this.fpsT = t;
        this.fpsN = 0;
      }
      this.onFrame(t, hands);
    }
    const rvfc = (v as HTMLVideoElement & { requestVideoFrameCallback?: (cb: () => void) => number }).requestVideoFrameCallback;
    if (rvfc) rvfc.call(v, this.loop);
    else requestAnimationFrame(this.loop);
  };

  stop(): void {
    this.running = false;
    this.stream?.getTracks().forEach((t) => t.stop());
    this.stream = null;
    this.video.srcObject = null;
    this.landmarker?.close();
    this.landmarker = null;
  }
}
