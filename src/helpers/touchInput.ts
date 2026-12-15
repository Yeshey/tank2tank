// Shared mutable touch-stick state: the DOM thumbsticks
// (src/components/ui/TouchControls.tsx) write here, the R3F hooks
// (useTankControls / useTurretAiming) read it every frame. A module
// singleton ref (not React state) so 60fps stick wiggles never re-render
// the scene; the stick visuals keep their own local React state.
//
// Multi-touch: each stick tracks ONE pointerId (setPointerCapture on its
// own element), so left thumb driving and right thumb aiming/firing are
// fully independent simultaneous touches — the core mobile requirement.

interface TouchStickState {
  /** deflection in unit space: x right, y DOWN (DOM), magnitude <= 1,
   *  already dead-zoned (see touchStickVector) */
  x: number;
  y: number;
  active: boolean;
}

interface TouchInputState {
  drive: TouchStickState;
  aim: TouchStickState;
  /** FIRE button held (aim-stick rim push never fires — 2026-12-14) */
  firing: boolean;
  /** Touch aim has been used this life/session (see decideTurretAim in
   *  constants.ts): after the first touch-aim the turret HOLDS its
   *  heading on stick release instead of falling through to the stale
   *  mouse raycast, until a real mouse pointer moves
   *  (`mouseMovedSinceTouch`). Set by useTurretAiming while the aim
   *  stick is deflected; cleared by resetTouchInput on death/blur/
   *  rotate (the same boundaries that clear the sticks). */
  aimTouched?: boolean;
  /** A real mouse pointer (pointerType 'mouse') moved since the last
   *  touch-aim — hybrid devices reclaim mouse aim with it. Set by the
   *  pointermove listener in useTurretAiming; cleared whenever the
   *  aim stick is deflected again. */
  mouseMovedSinceTouch?: boolean;
}

export const touchInput: TouchInputState = {
  drive: { x: 0, y: 0, active: false },
  aim: { x: 0, y: 0, active: false },
  firing: false,
  aimTouched: false,
  mouseMovedSinceTouch: false,
};

// Test-only diagnostic surface (same class as `window.__tank2tankSunRig`):
// lets E2E assert a stick/FIRE actually released on blur without
// inferring it from tank travel (a wall-wedged tank travels ~0 either way).
if (typeof window !== 'undefined') {
  (window as unknown as { __tank2tankTouchInput?: TouchInputState }).__tank2tankTouchInput = touchInput;
}

/** Life epoch for touch-input invalidation (BUG-QAE230-1): bumped by
 *  `invalidateTouchInputEpoch()` whenever the local tank dies or
 *  respawns. A stick deflection written by a callback whose epoch is
 *  stale (the finger was down across the death gate, its release is
 *  never re-delivered, and a post-respawn move re-asserts the old
 *  deflection through the surviving pointer capture) is dropped — the
 *  stick stays centred until the finger lifts and touches again, the
 *  same safe direction as the keyboard latch clear. `useTankControls`
 *  stamps each frame's read with the epoch it saw; a read that finds
 *  the epoch advanced since the last frame treats the stick as
 *  centred for that frame (and the writer clears it), so even a
 *  callback that races the death flip cannot drive the fresh tank. */
export let touchInputEpoch = 0;

/** Advance the touch epoch and centre every stick (death/respawn). */
export function invalidateTouchInputEpoch(): void {
  touchInputEpoch += 1;
  resetTouchInput();
}

/** Test/pause reset: every stick centred, no fire. */
export function resetTouchInput(): void {
  touchInput.drive.x = 0;
  touchInput.drive.y = 0;
  touchInput.drive.active = false;
  touchInput.aim.x = 0;
  touchInput.aim.y = 0;
  touchInput.aim.active = false;
  touchInput.firing = false;
  // Aim latch follows the same boundaries: after death/blur/rotate the
  // next life re-decides from scratch (a mouse user must not be stuck
  // in 'hold' because a finger touched the screen last life).
  touchInput.aimTouched = false;
  touchInput.mouseMovedSinceTouch = false;
}
