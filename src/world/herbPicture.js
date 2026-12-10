import { templateByIndex } from '../systems/item/itemTemplates.js';

export const HERB_FLAT_ARCHIVE = 254;
export const PATCH_SCALE = 1.6;

// A single standing herb, used both by a wild patch and by a planted soil spot.
export function herbPicture(templateIndex) {
  const record = templateByIndex(templateIndex)?.worldTextureRecord;
  return Number.isInteger(record) ? [HERB_FLAT_ARCHIVE, record] : null;
}
