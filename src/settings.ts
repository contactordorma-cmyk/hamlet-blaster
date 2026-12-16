import { defaultThresholds, type GestureThresholds } from './config';
import type { Affine } from './input/Gestures';

export interface Settings {
  reducedMotion: boolean;
  volume: number; // 0..1
  readAloud: boolean;
  showPreview: boolean;
  aimAssist: boolean;
}

export interface Calibration {
  version: 1;
  thresholds: GestureThresholds;
  affine: Affine | null;
  depthBaseline: number | null;
  createdAt: number;
}

const SETTINGS_KEY = 'hamletBlaster.settings.v1';
const CAL_KEY = 'hamletBlaster.calibration.v1';

function ls(): Storage | null {
  try {
    return typeof localStorage === 'undefined' ? null : localStorage;
  } catch {
    return null;
  }
}

export function loadSettings(): Settings {
  const prefersReduced =
    typeof matchMedia !== 'undefined' && matchMedia('(prefers-reduced-motion: reduce)').matches;
  const def: Settings = { reducedMotion: prefersReduced, volume: 0.7, readAloud: false, showPreview: true, aimAssist: true };
  try {
    return { ...def, ...(JSON.parse(ls()?.getItem(SETTINGS_KEY) ?? '{}') as Partial<Settings>) };
  } catch {
    return def;
  }
}

export function saveSettings(s: Settings): void {
  ls()?.setItem(SETTINGS_KEY, JSON.stringify(s));
}

export function loadCalibration(): Calibration | null {
  try {
    const c = JSON.parse(ls()?.getItem(CAL_KEY) ?? 'null') as Calibration | null;
    if (!c || c.version !== 1) return null;
    const d = defaultThresholds();
    c.thresholds = { ...d, ...c.thresholds };
    return c;
  } catch {
    return null;
  }
}

export function saveCalibration(c: Calibration): void {
  ls()?.setItem(CAL_KEY, JSON.stringify(c));
}

export function clearCalibration(): void {
  ls()?.removeItem(CAL_KEY);
}
