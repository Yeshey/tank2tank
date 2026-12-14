// Shared mutable touch-stick state: the DOM thumbsticks
// (src/components/ui/TouchControls.tsx) write here, the R3F hooks
// (useTankControls / useTurretAiming) read it every frame. A module
// singleton ref (not React state) so 60fps stick wiggles never re-render
// the scene; the stick visuals keep their own local React state.
//
// Multi-touch: each stick tracks ONE pointerId (setPointerCapture on its
// own element), so left thumb driving and right thumb aiming/firing are
// fully independent simultaneous touches — the core mobile requirement.

export interface TouchStickState {
  /** deflection in unit space: x right, y DOWN (DOM), magnitude <= 1,
   *  already dead-zoned (see touchStickVector) */
  x: number;
  y: number;
  active: boolean;
}

export interface TouchInputState {
  drive: TouchStickState;
  aim: TouchStickState;
  /** FIRE button held (aim-stick rim push never fires — 2026-12-14) */
  firing: boolean;
}

export const touchInput: TouchInputState = {
  drive: { x: 0, y: 0, active: false },
  aim: { x: 0, y: 0, active: false },
  firing: false,
};

// Test-only diagnostic surface (same class as `window.__tank2tankSunRig`):
// lets E2E assert a stick/FIRE actually released on blur without
// inferring it from tank travel (a wall-wedged tank travels ~0 either way).
if (typeof window !== 'undefined') {
  (window as unknown as { __tank2tankTouchInput?: TouchInputState }).__tank2tankTouchInput = touchInput;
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
}
