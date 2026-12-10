// The same ground bounds as the decorator's footprintOf(), available when a garden is built offline on the account service.
import { readFileSync, readdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { Arch3dFile } from '../src/formats/arch3dFile.js';
import { TextureFile } from '../src/formats/textureFile.js';
import { localAabb } from '../src/render/frustum.js';
import { dfMeshToModel } from '../src/world/meshReader.js';
import { billboardSize } from '../src/world/rmbFlats.js';
const arena = process.env.ARENA2_PATH;
const bytes = (name) => new Uint8Array(readFileSync(join(arena, name)));
const arch = new Arch3dFile(),
  models = {},
  flats = {};
arch.load(bytes('ARCH3D.BSA'));
const round = (n) => Math.round(n * 1000) / 1000;
for (let i = 0; i < arch.count; i++) {
  const m = dfMeshToModel(arch.getMesh(i), () => ({ width: 64, height: 64 }));
  if (!m?.positions?.length) continue;
  const b = localAabb(m.positions);
  models[arch.getRecordId(i)] = [b[0], b[2], b[3], b[5]].map(round);
}
for (const name of readdirSync(arena)
  .filter((n) => /^TEXTURE\.\d{3}$/.test(n))
  .sort()) {
  const texture = new TextureFile();
  texture.load(bytes(name), name);
  flats[Number(name.slice(-3))] = Array.from({ length: texture.recordCount }, (_, i) =>
    round(billboardSize(texture, i).w / 2),
  );
}
writeFileSync('src/net/gardenFurniture.json', JSON.stringify({ models, flats }) + '\n');
