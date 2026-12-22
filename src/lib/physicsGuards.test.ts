import { describe, expect, it } from 'vitest';
import {
  ALIVE_MAX_Y,
  ALIVE_MIN_Y,
  isAliveBodyOutOfPlane,
  isFiniteVec3,
  isValidStreamPos,
  sanitizedCameraCenter,
} from './physicsGuards';

describe('isAliveBodyOutOfPlane', () => {
  it('exports the alive plane bounds', () => {
    expect(ALIVE_MIN_Y).toBe(-0.5);
    expect(ALIVE_MAX_Y).toBe(2.0);
  });

  it('normal Dynamic tank at ground height is in-plane', () => {
    expect(isAliveBodyOutOfPlane(0.5, 0)).toBe(false);
    expect(isAliveBodyOutOfPlane(0.5, 0, 3, -2)).toBe(false);
    expect(isAliveBodyOutOfPlane(0, 0, 0, 0)).toBe(false);
    // bounds are inclusive: exactly at min/max is still in-plane
    expect(isAliveBodyOutOfPlane(ALIVE_MIN_Y, 0)).toBe(false);
    expect(isAliveBodyOutOfPlane(ALIVE_MAX_Y, 0)).toBe(false);
  });

  it('non-Dynamic bodyType (Kinematic=2, Fixed=1) is out-of-plane', () => {
    expect(isAliveBodyOutOfPlane(0.5, 2)).toBe(true);
    expect(isAliveBodyOutOfPlane(0.5, 1)).toBe(true);
    expect(isAliveBodyOutOfPlane(-100, 2)).toBe(true);
  });

  it('parked/dead Y and popped-above-walls Y are out-of-plane', () => {
    expect(isAliveBodyOutOfPlane(-100, 0)).toBe(true); // DEAD_TANK_PARK_Y
    expect(isAliveBodyOutOfPlane(-0.51, 0)).toBe(true);
    expect(isAliveBodyOutOfPlane(3.0, 0)).toBe(true);
    expect(isAliveBodyOutOfPlane(2.01, 0)).toBe(true);
  });

  it('NaN/Infinity in any checked coordinate is out-of-plane', () => {
    expect(isAliveBodyOutOfPlane(Number.NaN, 0)).toBe(true);
    expect(isAliveBodyOutOfPlane(Infinity, 0)).toBe(true);
    expect(isAliveBodyOutOfPlane(-Infinity, 0)).toBe(true);
    expect(isAliveBodyOutOfPlane(0.5, 0, Number.NaN)).toBe(true);
    expect(isAliveBodyOutOfPlane(0.5, 0, undefined, Number.NaN)).toBe(true);
    expect(isAliveBodyOutOfPlane(0.5, 0, 1, Infinity)).toBe(true);
    // omitted x/z are not checked against finiteness
    expect(isAliveBodyOutOfPlane(0.5, 0, undefined, undefined)).toBe(false);
  });
});

describe('sanitizedCameraCenter', () => {
  it('prefers the Rapier body position over a stale group position', () => {
    const rb = { x: 10, y: 0.55, z: -4 };
    const stale = { x: 0, y: 0.55, z: 0 };
    expect(sanitizedCameraCenter(rb, stale)).toEqual(rb);
  });

  it('falls back to groupPos when rbPos is parked, null, or non-finite', () => {
    const group = { x: 7, y: 0.55, z: 2 };
    expect(sanitizedCameraCenter({ x: 0, y: -100, z: 0 }, group)).toEqual(group);
    expect(sanitizedCameraCenter(null, group)).toEqual(group);
    expect(sanitizedCameraCenter(undefined, group)).toEqual(group);
    expect(sanitizedCameraCenter({ x: Number.NaN, y: 0.5, z: 0 }, group)).toEqual(group);
    expect(sanitizedCameraCenter({ x: 1, y: Number.NaN, z: 0 }, group)).toEqual(group);
  });

  it('returns null when both are parked, missing, or NaN', () => {
    expect(sanitizedCameraCenter({ x: 0, y: -100, z: 0 }, { x: 0, y: -100, z: 0 })).toBeNull();
    expect(sanitizedCameraCenter(null, null)).toBeNull();
    expect(sanitizedCameraCenter(undefined, undefined)).toBeNull();
    expect(sanitizedCameraCenter(null, undefined)).toBeNull();
    expect(sanitizedCameraCenter({ x: Number.NaN, y: 0.5, z: 0 }, { x: Infinity, y: 0.5, z: 0 })).toBeNull();
    expect(sanitizedCameraCenter({ x: 0, y: -100, z: 0 }, null)).toBeNull();
  });

  it('accepts y exactly at the -10 parked threshold', () => {
    expect(sanitizedCameraCenter({ x: 1, y: -10, z: 2 }, null)).toEqual({ x: 1, y: -10, z: 2 });
    expect(sanitizedCameraCenter({ x: 1, y: -10.01, z: 2 }, { x: 3, y: 0.5, z: 4 })).toEqual({ x: 3, y: 0.5, z: 4 });
  });

  it('returns a fresh object, not an alias of the input', () => {
    const rb = { x: 1, y: 0.5, z: 2 };
    const out = sanitizedCameraCenter(rb, null);
    expect(out).toEqual(rb);
    expect(out).not.toBe(rb);
  });
});

describe('isFiniteVec3', () => {
  it('true only when x, y and z are all finite', () => {
    expect(isFiniteVec3({ x: 0, y: 0, z: 0 })).toBe(true);
    expect(isFiniteVec3({ x: -3.5, y: 0.55, z: 12 })).toBe(true);
    expect(isFiniteVec3({ x: Number.NaN, y: 0, z: 0 })).toBe(false);
    expect(isFiniteVec3({ x: 0, y: Number.NaN, z: 0 })).toBe(false);
    expect(isFiniteVec3({ x: 0, y: 0, z: Infinity })).toBe(false);
    expect(isFiniteVec3({ x: -Infinity, y: 0, z: 0 })).toBe(false);
  });
});

describe('isValidStreamPos', () => {
  it('accepts finite, unparked positions', () => {
    expect(isValidStreamPos(0, 0.55, 0)).toBe(true);
    expect(isValidStreamPos(-40, 0, 25)).toBe(true);
    expect(isValidStreamPos(0, -10, 0)).toBe(true);
  });

  it('rejects parked and non-finite positions', () => {
    expect(isValidStreamPos(0, -100, 0)).toBe(false); // DEAD_TANK_PARK_Y
    expect(isValidStreamPos(0, -10.01, 0)).toBe(false);
    expect(isValidStreamPos(Number.NaN, 0.5, 0)).toBe(false);
    expect(isValidStreamPos(0, Number.NaN, 0)).toBe(false);
    expect(isValidStreamPos(0, 0.5, Number.NaN)).toBe(false);
    expect(isValidStreamPos(Infinity, 0.5, 0)).toBe(false);
    expect(isValidStreamPos(0, Infinity, 0)).toBe(false);
  });
});
