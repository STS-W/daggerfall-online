// Provinces reuse a small set of town grids. Keep each deed lookup local to its 1024-id page.
// Block geometry is expanded only around the home being edited, including neighbouring block seams.
import { gzipSync } from 'node:zlib';

export function packGardenSurvey({ blocks, grids, variants, layouts, country, templates, specialGrids }) {
  const packs = Object.keys(layouts),
    provinceGrids = [],
    groups = new Map(),
    pages = {};
  const residential = grids.map((grid) =>
    grid.slice(1).some((name) =>
      packs.some((p) => {
        const b = blocks[variants[p][name] ?? variants.classic[name]];
        return b?.imperial || (b?.homes && Object.keys(b.homes).length > 0);
      }),
    ),
  );
  for (const [map, template] of Object.entries(templates)) {
    const row = packs.map((p) => country[p][template] ?? layouts[p][template] ?? layouts.classic[template]);
    if (!row.some((g) => residential[g])) continue;
    const signature = row.join(',');
    if (!groups.has(signature)) groups.set(signature, provinceGrids.push(row) - 1);
    const group = groups.get(signature);
    if (group >= 36 ** 3) throw Error('Provincial grid index exceeds three digits');
    const page = Number(map) >>> 10;
    pages[page] =
      (pages[page] ?? '') + (Number(map) & 1023).toString(36).padStart(2, '0') + group.toString(36).padStart(3, '0');
  }
  return {
    packs,
    blocks: blocks.map((b) => b.imperial ?? gzipSync(JSON.stringify(b)).toString('base64')),
    grids,
    variants,
    layouts,
    specialGrids,
    provinceGrids,
    pages,
  };
}
