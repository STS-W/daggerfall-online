import { MeshBuilder } from '../world/detStandIns.js';
import { SOIL_RADIUS } from '../net/farmLaw.js';

// The temperate ground tileset's bare earth, even on a winter street.
export const SOIL_TEXTURE = [302, 1];
export function gardenMound() {
  const builder = new MeshBuilder(),
    rim = [],
    inner = [];
  for (let i = 0; i < 10; i++) {
    const a = (i * Math.PI) / 5,
      r = SOIL_RADIUS * (i % 2 ? 0.91 : 1);
    rim.push([r * Math.cos(a), 0.015, r * Math.sin(a)]);
    inner.push([0.6 * r * Math.cos(a), 0.12, 0.6 * r * Math.sin(a)]);
  }
  const uv = ([x, , z]) => [x + 0.5, z + 0.5];
  const top = [0, 0.17, 0];
  for (let i = 0; i < rim.length; i++) {
    const j = (i + 1) % rim.length,
      face = [rim[i], rim[j], inner[j], inner[i]];
    builder.quad(SOIL_TEXTURE, face[0], face[1], face[2], face[3], [0, 1, 0], face.map(uv));
    builder.tri(SOIL_TEXTURE, inner[i], inner[j], top, [0, 1, 0], uv(inner[i]), uv(inner[j]), uv(top));
  }
  return builder.build();
}
export function gardenAimPoint(cam, collider) {
  const { pos, yaw, pitch } = cam;
  const dir = [Math.sin(yaw) * Math.cos(pitch), Math.sin(pitch), Math.cos(yaw) * Math.cos(pitch)];
  const hit = collider?.surfaceHit(pos, dir, 8);
  if (!hit || hit.normal?.[1] < 0.7 || !Number.isFinite(hit.dist)) return null;
  return pos.map((v, i) => v + hit.dist * dir[i]);
}
