// The same inventory slot is checked on the player's screen and in the checkpoint the realm debits.
import { hasBag } from './bagLaw.js';
import { PLANT_GROUPS } from './professionLaw.js';
import { canPlant } from './farmLaw.js';
import { FT, FORAGING_GROUP, fruitTemplate } from '../systems/foraging/foragingLaw.js';
import { tradeableRecord, recordCount } from './realm/realmTradeLaw.js';
import { isLocked } from '../systems/item/itemLock.js';

const foods = new Map([[FT.Mushroom, 'food:mushroom']]);
for (const fruit of ['Apple', 'Orange'])
  for (const cc of [true, false]) foods.set(fruitTemplate(fruit, cc), 'food:' + fruit.toLowerCase());

export function plantingMaterial(item) {
  if (
    !tradeableRecord(item) ||
    !Number.isSafeInteger(item.templateIndex) ||
    isLocked(item) ||
    item.enchantments?.length ||
    item.customEnchantments?.length ||
    (item.foodStage ?? 0) > 0 ||
    (item.stackCount != null && (!Number.isSafeInteger(item.stackCount) || item.stackCount < 1))
  )
    return null;
  if (item.group === 'MiscellaneousIngredients1' && item.templateIndex === 63) return 'reagent:nectar';
  if (item.group === FORAGING_GROUP) return foods.get(item.templateIndex) ?? null;
  const group = Object.keys(PLANT_GROUPS).find((key) => PLANT_GROUPS[key] === item.group);
  const key = group && group + ':' + item.templateIndex;
  return canPlant(key) ? key : null;
}

export function plantingItems(pack) {
  const choices = [];
  for (const source of ['items', 'bagItems']) {
    if (source === 'bagItems' && !hasBag(pack?.items)) continue;
    for (const [index, item] of (pack?.[source] ?? []).entries()) {
      const material = plantingMaterial(item);
      if (material) choices.push({ source, index, item, material, qty: recordCount(item) });
    }
  }
  return choices;
}

// Returns an undo for the local reservation if the realm declines it.
export function takePlantingItem(pack, { source, index, material }) {
  if (!['items', 'bagItems'].includes(source) || !Number.isSafeInteger(index) || index < 0 || !canPlant(material))
    return null;
  if (source === 'bagItems' && !hasBag(pack?.items)) return null;
  const list = pack?.[source],
    item = list?.[index];
  if (!item || plantingMaterial(item) !== material) return null;
  if (recordCount(item) > 1) {
    item.stackCount--;
    return () => {
      item.stackCount++;
    };
  }
  list.splice(index, 1);
  return () => list.splice(index, 0, item);
}

// Reserve the same carried tool in the live inventory and in the realm checkpoint.
export function farmTool(pack, templateIndex) {
  return pack?.items?.find(
    (item) =>
      item?.group === FORAGING_GROUP &&
      item.templateIndex === templateIndex &&
      Number.isSafeInteger(item.currentCondition) &&
      item.currentCondition > 0,
  );
}
export function wearFarmTool(pack, templateIndex) {
  const tool = farmTool(pack, templateIndex);
  if (!tool) return null;
  const index = pack.items.indexOf(tool);
  if (--tool.currentCondition === 0) pack.items.splice(index, 1);
  return () => {
    if (tool.currentCondition++ === 0) pack.items.splice(index, 0, tool);
  };
}
