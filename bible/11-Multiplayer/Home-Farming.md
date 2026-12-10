# Working farms at player homes

## Tending a garden

In **Decorate**, choose one to four soil spots and select **Place garden**. Each spot costs 200 gold. Aim, nudge, rotate or snap the preview, then confirm to build. **Move** lets you reposition or rotate a garden for free. Adding spots costs 200 gold each. All mounds have a fixed scale.

You can build as many gardens as fit on clear soil within the building’s original yard. Leave about 34 cm between a mound’s edge and a wall or a neighbouring garden. This matches the spacing within a four-spot garden. Keep doorways and paving clear. Acquired fields and pastures do not provide extra building space for gardens. Player-built gardens add nothing to the yard boundary or the house price.

Shrinking a garden preserves its extra plants and timers until you expand it again. **Remove garden** asks for confirmation and clears that garden’s plants and timers. Shrinking and removal return no gold. Older gardens default to four spots. Built-in plants keep their mature appearance when a home is purchased. Their first harvest becomes available after their initial growth interval.

Interact with a soil spot or choose **Replace plant** on an existing crop to open its planting container. Choose one of the plantable items in your backpack or carried Materials Bag, or drag it onto the spot. Confirm to consume one unit and close the container. Cancel leaves the item in your possession. Apples, oranges, mushrooms, nectar and both groups of plant ingredients can be planted. Nectar grows as yellow flowers in six real days. A planted item cannot be taken back. Replacing it discards the previous crop and starts a full growth cycle for that spot. The confirmation shows how long the new crop will take.

Walk up to a ripe plant, aim at it, and use the normal gathering interaction. Pick common plants and food by hand. Higher-tier herbs use the same Herbalism rank, sickle and steady-hand action as wild herbs. Baskets cannot search planted crops. Nearby ripe plants use the herbalism marker. Looking at a growing plant shows its remaining time.

Growth takes **2 real days for tier 1**, **4 for tier 2**, and **6 for tier 3**. Apples, oranges, and mushrooms are tier 1. Herbs use the material’s own tier. The same interval applies after planting and after each harvest.

Each plant yields one unit into the character's Stores, or two if the character has the Gardener Herbalism perk at harvest. This applies to every crop tier, including food and built-in fields. If the Stores lack room for the whole harvest, the plant stays ripe. Each plant regrows independently. Picking hides that plant and removes its collision and cover until it regrows. A dirt mound marks the spot until the plant returns and can be used for replanting. Replanting changes the artwork of the selected spot. Each successful pick earns 10% of the corresponding wild herb-picking XP regardless of yield, including clean-pick and Firmament modifiers. The character keeps fractional tenths between picks. For example, two common plants worth 15 wild XP each award 3 Herbalism XP in total.

Each account can harvest 500 crops and 500 livestock per UTC day across all its homes and characters. Both allowances reset at midnight UTC. Each successful pick or skin counts once, including harvests with bonus materials.

## Livestock

Aim at an animal in your own yard with a usable Skinning Knife in your pack. Complete the usual Hunting trace. One successful harvest uses one point of knife condition and earns one tenth of a tier-one wild skinning award, with fractional XP kept between harvests. The animal disappears for two real days and returns to its spot. The Butcher Hunting perk increases the Meat in each harvest from one to two.

| Livestock | Materials per harvest |
| --- | --- |
| Cattle | One Rawhide and one Meat |
| Pig | One Rawhide, one Meat and one Tooth |
| Sheep | One Rawhide and one Meat |
| Chicken | One Meat and one Egg |

Each outdoor livestock spawn belongs to the nearest eligible home within reach and with a clear line from the building footprint. The home and animal can stand on different blocks. Roads, open water, other buildings, fences and town walls can separate an animal from a house. The yard extends across the accessible pasture between the house and its animals. Animals that serve as town NPCs are excluded from the pasture and its price.

In Northmoor's Vanpath, Beautiful Villages places 73 sheep behind the two houses on `RESIAS04.RMB`. Building record 0 owns 38 sheep and record 1 owns 35. The two pigs beyond the pasture fence are outside both properties.

Owners can select a species in **Decorate**, adjust its preview and confirm the purchase for 200 gold. Moving a purchased animal is free and preserves its respawn time. A forced arena relocation refunds the purchase price of each placed animal. Rawhide uses the former Boar Hide item and works in its existing recipes. Purchased animals have the same yields and respawn interval as existing ones.

## Identifying land and crops

| Classic or pack block | Property and crop records |
| --- | --- |
| `FARMAA00.RMB` | The purchasable farmhouse is building record 6. The earlier house-shaped records lack a usable interior. |
| `FARMAA01.RMB` through `FARMAA09.RMB` | The purchasable house is record 0. Each archive 301 crop model is an individually plantable spot. |
| `FARMBA00.RMB` through `FARMBA09.RMB` | The town packs use the same main-house record convention. The survey checks the interior and online sale eligibility. |
| `FARMAA10.RMB` through `FARMAA13.RMB`, and the corresponding `FARMBA` blocks | The town packs place crop prefabs 53211 through 53214 in these blocks. Each crop prefab belongs to the eligible home or mill closest to its centre, measured against the ground covered by its building models. A house wins a tie with a windmill. Its plants can be replaced individually. |

Field and livestock ownership normally reaches 25.6 metres in cities and 76.8 metres elsewhere. A farm, orchard, grange or plantation with just one building with a usable interior can reach 204.8 metres. The survey measures from the nearest point on the building footprint to a field’s centre or an animal’s position. Fields and animals beyond reach stay off private deeds and add no purchase premium. For example, Grimvale’s small outer houses no longer own distant root bulb fields. Beautiful Villages’ single-building Rlictta Grange keeps its three outlying fields.

The classic Bay contains 1,841 such locations, including 237 named orchards and 250 named plantations. These names share farm block families. Lhugin Orchard uses `FARMAA00`. The F'isun Plantation uses `FARMAA04`. Town packs can move the house and add fields. With Beautiful Villages enabled, Charken Manor’s farmhouse has 427 soil spots and its windmill has 17. Garin Manor has two 198-plant fields in the same block. The nearer farmhouse and manor-block home each own one. A mill needs a purchasable building record to own a field. Dermir Manor has a field of 484 plants in the enhanced layout. Picking the entire ripe field takes 484 gathering actions and yields 484 units, or 968 with Gardener. Provincial locations use their original template grids with the block replacements from their active town packs.

A property's base yard comes from its building frame in `src/scenes/homeYards.js`. Surveyed fields add rectangles relative to that frame. The gaps between separate fields stay outside the lot unless another part of the lot covers them. The survey compares crop rows and field prefabs with eligible buildings across the whole town, including homes on neighbouring residential blocks. Each patch has one owner, even where two fields share a block. Field boundaries include gathering reach, so owners can tend a row from its edge or from a painted path through the field. Buildings still exclude their footprints. Furniture placement retains its road and neighbor restrictions.

At Dermir Manor in Totambu, Beautiful Villages places eight field prefabs around the houses. The farmhouse owns the nearest 484-plant field and 44 plants beside the house. Three homes on the manor block own another 850 plants. The distant fields remain part of the settlement. Each owner can tend only their own plots.

Built-in crops begin growing when the home is purchased. After every harvest, each regrows with its original Daggerfall or town-pack artwork until the owner replants that spot. A planted herb uses the same sprite and size as its wild Herbalism counterpart. Nectar uses the wild yellow flower. Apples, oranges and mushrooms use their existing crop sprites.

Field spots suppressed by solid objects give no interaction prompt and add no value. Each harvestable built-in soil spot adds 500 gold and each built-in livestock spawn adds 200 gold to its owning property's base price, up to a total of 500,000 gold. The Shust Farmstead has a base price of 83,900 gold, 68 soil spots and five cattle in the classic layout, bringing its purchase price to 118,900 gold. Explicit listings take precedence. Resale refunds use the price actually paid.

## Gathering and lake fishing

The settlement gathering rules check whether the player's feet are on their personal lot. The decorator's approach distance, a public home, a rented room and guild decorating rights do not confer that permission. A lakeside owner may cast from the bank when the cast lands over water within reach and height. The tool, time of day, encumbrance and enemy checks still apply. Leaving the yard for a settlement street ends an active cast. The client evaluates physical boundaries as it does for existing gathering activities. The account service checks who owns the planted bed and commits the inventory debit and spot change together. Harvesting updates the regrowth deadline and credits the yield in one transaction.

## Build and release plan

1. Set `ARENA2_PATH` to the classic game data directory. After a classic or town-pack layout change, run `node tools/farmSurvey.mjs` to regenerate ownership, harvestables, and the price directory, then `node tools/gardenSurvey.mjs` to regenerate placement parcels. When furniture models or flat dimensions change, also run `node tools/gardenFurnitureSurvey.mjs`. Commit the updated catalogs together with the layout or asset change.
2. Apply account database migrations `0237_home_farms.sql`, `0238_crop_picking.sql`, `0239_livestock_respawn.sql`, `0240_daily_farm_harvests.sql` and `0241_existing_farm_decor.sql` in a staging environment before starting the matching account service and browser client. Existing beds keep their default crop. Saved planting and harvest deadlines apply until the next harvest or replacement. Each new planting overrides one spot. Existing furniture on an older, larger deed remains available to move or remove.
3. Exercise a compact garden, a multi-block farm, and a lakeside yard with two accounts. Verify harvest timing, simultaneous harvests, public crop art after reloading, a full store, selling the home, and a cast from each side of the property boundary. Check both classic and enhanced layouts.
4. Review the yield and price premium against the staging economy before promoting the matching service and client.
