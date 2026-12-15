// Module-level caster-activity flags for the on-demand sun shadow
// map (#29953683 Lane 1, TOP MISSION B tail). SceneSetup's gate polls
// these each frame (allocation-free reads) instead of three re-rendering
// the 2048px shadow map every frame (shadowMap.autoUpdate=false).
//
// RemoteTanks owns `remote`: raised while any remote peer's sampled
// pose changed this frame (moving, turning, or juice-active). Shells
// owns its flag in Shells.tsx (shellShadowActive) — shells keep their
// shadow-relevant signal beside the component that steps them.

let active = false;

/** Raise while any remote caster is in motion this frame. */
export function setRemoteShadowActive(v: boolean): void {
  active = v;
}

/** Polled by SceneSetup's shadow gate. */
export function remoteShadowActive(): boolean {
  return active;
}
