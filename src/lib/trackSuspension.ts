import { WHEEL_ZS } from '../constants';

export const WHEELS_PER_SIDE = 5;
export const WHEEL_COUNT = 2 * WHEELS_PER_SIDE;

export interface SuspensionState {
  wheelOffsets: number[];
  wheelVels: number[];
  hullPitch: number;
  pitchVel: number;
  hullRoll: number;
  rollVel: number;
  bob: number;
  bobVel: number;
  squat: number;
  airY: number;
  airVy: number;
}

export function createSuspensionState(): SuspensionState {
  return {
    wheelOffsets: new Array<number>(WHEEL_COUNT).fill(0),
    wheelVels: new Array<number>(WHEEL_COUNT).fill(0),
    hullPitch: 0, pitchVel: 0, hullRoll: 0, rollVel: 0,
    bob: 0, bobVel: 0, squat: 0, airY: 0, airVy: 0,
  };
}

export function resetSuspensionState(s: SuspensionState): void {
  s.wheelOffsets.fill(0);
  s.wheelVels.fill(0);
  s.hullPitch = s.pitchVel = s.hullRoll = s.rollVel = 0;
  s.bob = s.bobVel = s.squat = s.airY = s.airVy = 0;
}

const finite = (n: number) => Number.isFinite(n) ? n : 0;
const clamp = (n: number, lo: number, hi: number) => Math.max(lo, Math.min(hi, n));
// Mesh -Z faces forward, so indices 0 and 5 are the leading wheels.
const forwardAt = (i: number) => WHEEL_ZS[i % WHEELS_PER_SIDE] / WHEEL_ZS[0];
const sideAt = (i: number) => i < WHEELS_PER_SIDE ? -1 : 1;

/** Direction points toward the obstacle (right+, forward+). Strength is
 * normalized, with 1 representing a full-speed slam. */
export function applyWheelImpact(
  s: SuspensionState, localDirX: number, localDirZ: number, strength: number,
): void {
  const peak = Math.max(Math.abs(localDirX), Math.abs(localDirZ));
  const kick = clamp(finite(strength), 0, 1);
  if (!Number.isFinite(peak) || !peak || !kick) return;
  // Project onto the perimeter. A head-on hit loads both tracks equally.
  const x = localDirX / peak, z = localDirZ / peak;
  for (let i = 0; i < WHEEL_COUNT; i++) {
    const across = 1 - 0.45 * (Math.abs(x) - sideAt(i) * x);
    const along = 1 / (1 + 4 * (forwardAt(i) - z) ** 2);
    s.wheelVels[i] = Math.min(6, s.wheelVels[i] + 5.2 * kick * across * along);
  }
  s.pitchVel = clamp(s.pitchVel + 3.8 * z * kick, -5, 5);
  s.rollVel = clamp(s.rollVel + 3.2 * x * kick, -4, 4);
  s.bobVel = Math.min(2, s.bobVel + 1.4 * kick);
  if (kick >= 0.65 && z > 0.5 && s.airY === 0) {
    s.airVy = Math.max(s.airVy, (3.5 + 4 * (kick - 0.65) / 0.35) * z);
  }
}

interface SuspensionInput {
  forwardAccel: number;
  lateralAccel: number;
  speed: number;
  angVel: number;
  shieldCharge: number;
  scale: number;
}

/** Mutates and returns the same state, including both wheel buffers. */
export function stepSuspension(s: SuspensionState, p: SuspensionInput, dt: number): SuspensionState {
  if (!Number.isFinite(dt) || dt <= 0) return s;
  const scale = p.scale > 0 && Number.isFinite(p.scale) ? p.scale : 1;
  const fore = clamp(finite(p.forwardAccel) / (30 * scale), -1, 1);
  const lateral = finite(p.lateralAccel) + 0.4 * finite(p.speed) * finite(p.angVel);
  const side = clamp(lateral / (24 * scale), -1, 1);
  const squat = -0.075 * clamp(finite(p.shieldCharge), 0, 1);
  // Bound catch-up after a suspended tab and keep semi-implicit springs stable.
  const elapsed = Math.min(dt, 0.25);
  const steps = Math.ceil(elapsed * 120);
  const h = elapsed / steps;
  for (let j = 0; j < steps; j++) {
    let thump = 0;
    if (s.airY > 0 || s.airVy > 0) {
      s.airY += (s.airVy - 13 * h) * h;
      s.airVy -= 26 * h;
      if (s.airY <= 0) {
        thump = Math.min(4, -s.airVy * 0.5);
        s.airY = s.airVy = 0;
        s.bobVel -= thump * 0.65;
      }
    }
    const grounded = s.airY === 0;
    const floor = Math.max(-0.14, -s.airY / scale);
    for (let i = 0; i < WHEEL_COUNT; i++) {
      // Acceleration loads the rear and the outside of a turn. Unloaded
      // wheels can extend below rest only while clear of the ground.
      const load = -0.055 * fore * forwardAt(i) - 0.05 * side * sideAt(i);
      const target = grounded ? Math.max(0, load) : -0.035;
      const y = s.wheelOffsets[i];
      const v = s.wheelVels[i] + thump;
      const nextV = v + (440 * (target - y) - 19 * v) * h;
      const nextY = y + nextV * h;
      s.wheelOffsets[i] = clamp(nextY, floor, 0.18);
      s.wheelVels[i] = nextY < floor || nextY > 0.18 ? 0 : nextV;
    }

    const pitch = grounded ? 0.065 * fore : 0;
    const roll = grounded ? 0.08 * side : 0;
    s.pitchVel += (155 * (pitch - s.hullPitch) - 14 * s.pitchVel) * h;
    s.rollVel += (175 * (roll - s.hullRoll) - 15 * s.rollVel) * h;
    s.bobVel += (-220 * s.bob - 16 * s.bobVel) * h;
    s.hullPitch = clamp(s.hullPitch + s.pitchVel * h, -0.26, 0.26);
    s.hullRoll = clamp(s.hullRoll + s.rollVel * h, -0.22, 0.22);
    s.bob = clamp(s.bob + s.bobVel * h, -0.12, 0.12);
  }
  s.squat += (squat - s.squat) * (1 - Math.exp(-10 * elapsed));
  return s;
}
