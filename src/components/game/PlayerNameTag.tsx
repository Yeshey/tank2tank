import { useMemo } from 'react';
import * as THREE from 'three';
import { NAME_TAG_Y_OFFSET } from '../../constants';

// Canvas-sprite name tag — replaces drei <Text>/troika, which fetched
// unicode-font-resolver data from jsdelivr at runtime (external fetch,
// breaks the self-contained IPFS/offline story — same class as BUG-4).
// Drawn locally on a 2D canvas, zero network requests.
export function PlayerNameTag({ name, visible }: { name: string; visible: boolean }) {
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

  return (
    <sprite position={[0, NAME_TAG_Y_OFFSET, 0]} scale={[2.4, 0.6, 1]} visible={visible}>
      <spriteMaterial map={texture} transparent depthWrite={false} />
    </sprite>
  );
}
