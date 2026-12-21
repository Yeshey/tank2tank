import { useEffect, useMemo, useRef } from 'react';
import * as THREE from 'three';
import { useFrame } from '@react-three/fiber';
import {
  NAME_TAG_CANVAS_HEIGHT,
  NAME_TAG_CANVAS_WIDTH,
  NAME_TAG_FONT_PX,
  NAME_TAG_FONT_WEIGHT,
  NAME_TAG_HALO_COLOR,
  NAME_TAG_HALO_LINE_WIDTH_PX,
  NAME_TAG_FADE_SECONDS,
  NAME_TAG_HEIGHT,
  NAME_TAG_MAX_OPACITY,
  NAME_TAG_MOVING_OPACITY,
  NAME_TAG_TEXT_COLOR,
  NAME_TAG_WIDTH,
  NAME_TAG_Y_OFFSET,
  fitNameTagFontPx,
  nameTagOpacityAt,
  nameTagSpriteOpacity,
  nowSeconds,
} from '../../constants';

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
  // Settled = final opacity already applied; useFrame then exits
  // immediately (zero clock/opacity calls per frame on parked/dimmed
  // tags — every remote carries one, so this is pure idle churn).
  const settledRef = useRef(false);
  if (prevVisibleRef.current !== visible) {
    prevVisibleRef.current = visible;
    changedAtRef.current = nowSeconds();
    settledRef.current = false;
  }
  useFrame(() => {
    if (settledRef.current) return;
    const mat = matRef.current;
    const sprite = spriteRef.current;
    if (!mat || !sprite) return;
    const changedAt = changedAtRef.current;
    const opacity = changedAt === null ? (visible ? 1 : 0) : nameTagOpacityAt(changedAt, nowSeconds(), visible);
    // Moving (visible=false) settles at NAME_TAG_MOVING_OPACITY rather
    // than vanishing (#29953614): the reference tanks carry no labels,
    // but in multiplayer a dim ghost keeps a moving peer identifiable
    // without shouting. `sprite.visible` stays opacity>0 — a tag mid
    // fade-out still renders through its window, now ending dim.
    mat.opacity = nameTagSpriteOpacity(opacity, NAME_TAG_MOVING_OPACITY) * NAME_TAG_MAX_OPACITY;
    sprite.visible = opacity > 0 || !visible;
    // Settle once the fade window has fully elapsed (or there was
    // never a flip): final opacity/visibility above is the rest
    // state, so later frames can skip the clock entirely.
    if (changedAt === null || nowSeconds() - changedAt >= NAME_TAG_FADE_SECONDS) {
      settledRef.current = true;
    }
  });
  const texture = useMemo(() => {
    const c = document.createElement('canvas');
    c.width = NAME_TAG_CANVAS_WIDTH;
    c.height = NAME_TAG_CANVAS_HEIGHT;
    const ctx = c.getContext('2d')!;
    ctx.clearRect(0, 0, c.width, c.height);
    // Shrink-to-fit: measure at the base size, then re-set the font
    // smaller when a long peer name would overflow the canvas (the old
    // fixed 56px let long names spill past the 2.4u sprite edges).
    ctx.font = `${NAME_TAG_FONT_WEIGHT} ${NAME_TAG_FONT_PX}px system-ui, sans-serif`;
    const measured = ctx.measureText(name).width;
    const fontPx = fitNameTagFontPx(measured, c.width);
    if (fontPx !== NAME_TAG_FONT_PX) ctx.font = `${NAME_TAG_FONT_WEIGHT} ${fontPx}px system-ui, sans-serif`;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    // soft white halo so slate text reads on the bright arena floor
    // (thinner + fainter than the old 10px/0.85 halo — QA P3 quieter tags;
    // #29953614 softened further: 5px / 0.45 alpha)
    ctx.lineWidth = NAME_TAG_HALO_LINE_WIDTH_PX;
    ctx.strokeStyle = NAME_TAG_HALO_COLOR;
    ctx.strokeText(name, c.width / 2, c.height / 2);
    ctx.fillStyle = NAME_TAG_TEXT_COLOR;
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
    <sprite ref={spriteRef} position={[0, NAME_TAG_Y_OFFSET, 0]} scale={[NAME_TAG_WIDTH, NAME_TAG_HEIGHT, 1]}>
      <spriteMaterial ref={matRef} map={texture} transparent depthWrite={false} />
    </sprite>
  );
}
