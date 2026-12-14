import { useEffect, useMemo, useRef } from 'react';
import * as THREE from 'three';
import { useFrame } from '@react-three/fiber';
import { NAME_TAG_Y_OFFSET, nameTagOpacityAt } from '../../constants';

// Canvas-sprite name tag — replaces drei <Text>/troika, which fetched
// unicode-font-resolver data from jsdelivr at runtime (external fetch,
// breaks the self-contained IPFS/offline story — same class as BUG-4).
// Drawn locally on a 2D canvas, zero network requests.
export function PlayerNameTag({ name, visible }: { name: string; visible: boolean }) {
  const matRef = useRef<THREE.SpriteMaterial>(null);
  const spriteRef = useRef<THREE.Sprite>(null);
  // Stamp of the last visibility flip (performance clock). The tag used
  // to toggle via `visible={!isMoving}` and snapped on/off in one frame
  // as the tank started/stopped — a hard pop above the hull, same snap
  // class as the DOM notice (#29953569) / kill-feed (#29953571) snap-offs,
  // but in 3D. Now opacity eases over NAME_TAG_FADE_SECONDS from the flip
  // stamp (nameTagOpacityAt, unit-tested in constants.test.ts); at rest
  // (age >= fade) the value is pinned at the end opacity so a parked /
  // driving tank renders exactly as before.
  const changedAtRef = useRef<number | null>(null);
  const prevVisibleRef = useRef(visible);
  if (prevVisibleRef.current !== visible) {
    prevVisibleRef.current = visible;
    changedAtRef.current = performance.now() / 1000;
  }
  useFrame(() => {
    const mat = matRef.current;
    const sprite = spriteRef.current;
    if (!mat || !sprite) return;
    const changedAt = changedAtRef.current;
    const opacity = changedAt === null ? (visible ? 1 : 0) : nameTagOpacityAt(changedAt, performance.now() / 1000, visible);
    mat.opacity = opacity;
    // Fully faded OUT tags must not render (or sort alpha) at all; a
    // freshly-hidden tag stays rendered for its fade-out window.
    sprite.visible = opacity > 0;
  });
  const texture = useMemo(() => {
    const c = document.createElement('canvas');
    c.width = 512;
    c.height = 128;
    const ctx = c.getContext('2d')!;
    ctx.clearRect(0, 0, c.width, c.height);
    ctx.font = '700 56px system-ui, sans-serif';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    // soft white halo so dark text reads on the bright arena floor
    ctx.lineWidth = 10;
    ctx.strokeStyle = 'rgba(255,255,255,0.85)';
    ctx.strokeText(name, c.width / 2, c.height / 2);
    ctx.fillStyle = '#10151d';
    ctx.fillText(name, c.width / 2, c.height / 2);
    const tex = new THREE.CanvasTexture(c);
    tex.anisotropy = 4;
    tex.colorSpace = THREE.SRGBColorSpace;
    return tex;
  }, [name]);

  // CanvasTexture is manual (not R3F-managed): dispose on unmount/re-name
  // or every remote join/leave leaks a GPU texture for the session
  // (same class as Effects.tsx materials, #29953566).
  useEffect(() => () => { texture.dispose(); }, [texture]);

  // No `visible`/`opacity` JSX props on the sprite below: R3F would
  // re-apply them on the flipping render and kill the fade-out window
  // for a frame. The useFrame loop above owns both.
  return (
    <sprite ref={spriteRef} position={[0, NAME_TAG_Y_OFFSET, 0]} scale={[2.4, 0.6, 1]}>
      <spriteMaterial ref={matRef} map={texture} transparent depthWrite={false} />
    </sprite>
  );
}
