import survey from './farmDirectory.json' with { type: 'json' };

// Generated country locations inherit the exterior of a named Bay template.
let provincialTemplates;
const indexes = new Map();
function townIndex(key, groups) {
  if (!indexes.has(key)) {
    const index = new Map();
    for (const [properties, towns] of groups) {
      const homes = new Map(properties);
      for (const town of towns) index.set(town, homes);
    }
    indexes.set(key, index);
  }
  return indexes.get(key);
}
export function farmTownIndex(map, layout = null) {
  if (layout != null && typeof layout !== 'string') return null;
  const name =
    layout
      ?.split('+')
      .map((v) => v.split('@')[0])
      .sort()
      .join('+') || 'classic';
  if (!Object.hasOwn(survey.layouts, name)) return null;
  const groups = survey.layouts[name];
  const index = townIndex(name, typeof groups === 'string' ? survey.layouts[groups] : groups);
  if (index.has(map)) return index.get(map);
  if (!provincialTemplates) {
    provincialTemplates = new Map();
    for (const [template, towns] of Object.entries(survey.provinces))
      for (const town of towns) provincialTemplates.set(town, Number(template));
  }
  const template = provincialTemplates.get(map);
  return template === undefined
    ? null
    : (townIndex('province:' + name, survey.provincialLayouts[name]).get(template) ?? null);
}
export const farmLayouts = Object.keys(survey.layouts);
export function farmValuation(map, key, layout) {
  const id = farmTownIndex(map, layout)?.get(key);
  if (id === undefined) return null;
  const [base, price] = survey.prices[id];
  return { base, price };
}
