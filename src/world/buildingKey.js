// @ts-check
// BuildingDirectory.MakeBuildingKey, verbatim (key 0 maps to the
// 1<<24 sentinel so block 0,0 record 0 stays distinct from "none").
export const BUILDING_KEY_0 = 1 << 24;
export function makeBuildingKey(layoutX, layoutY, recordIndex) {
  const key = (layoutX << 16) + (layoutY << 8) + recordIndex;
  return key === 0 ? BUILDING_KEY_0 : key;
}
