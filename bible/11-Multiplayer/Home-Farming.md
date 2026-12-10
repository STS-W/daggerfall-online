# Working farms at player homes

## Tending a garden

At an ordinary house, stand on clear ground inside your own yard and choose **Decorate → Place garden here**. This prepares four individual soil spots. Each home has room for four gardens. At a farmhouse, the built-in plants are already usable.

Interact with a soil spot or choose **Replace plant** on an existing crop to open its planting container. Choose one of the plantable items in your backpack or carried Materials Bag, or drag it onto the spot. Confirm to consume one unit and close the container. Cancel leaves the item in your possession. Apples, oranges, mushrooms and both groups of plant ingredients can be planted. A planted item cannot be taken back. Replacing it discards the previous crop and starts a full growth cycle for that spot. The confirmation shows how long the new crop will take.

Walk up to a ripe plant, aim at it, and use the normal gathering interaction. Pick common plants and food by hand. Higher-tier herbs use the same Herbalism rank, sickle and steady-hand action as wild herbs. Baskets cannot search planted crops. Nearby ripe plants use the herbalism marker. Looking at a growing plant shows its remaining time.

Growth takes **2 real days for tier 1**, **4 for tier 2**, and **6 for tier 3**. Apples, oranges, and mushrooms are tier 1. Herbs use the material’s own tier. The same interval applies after planting and after each harvest.

Each plant yields one unit into the character's Stores, or two if the character has the Gardener Herbalism perk at harvest. This applies to every crop tier, including food and built-in fields. If the Stores lack room for the whole harvest, the plant stays ripe. Each plant regrows independently. Picking leaves the crop in the soil for the next harvest. Replanting changes the artwork of the selected spot. Each successful pick earns 10% of the corresponding wild herb-picking XP regardless of yield, including clean-pick and Firmament modifiers. The character keeps fractional tenths between picks. For example, two common plants worth 15 wild XP each award 3 Herbalism XP in total.

## Identifying land and crops

| Classic or pack block | Property and crop records |
| --- | --- |
| `FARMAA00.RMB` | The purchasable farmhouse is building record 6. The earlier house-shaped records lack a usable interior. |
| `FARMAA01.RMB` through `FARMAA09.RMB` | The purchasable house is record 0. Each archive 301 crop model is an individually plantable spot. |
| `FARMBA00.RMB` through `FARMBA09.RMB` | The town packs use the same main-house record convention. The survey checks the interior and online sale eligibility. |
| `FARMAA10.RMB` through `FARMAA13.RMB`, and the corresponding `FARMBA` blocks | The town packs place crop prefabs 53211 through 53214 in these blocks. Each occupied field block belongs to the nearest farmhouse in that layout. Its plants can be replaced individually. Ties go to the smaller building key. |

The classic Bay contains 1,841 such locations, including 237 named orchards and 250 named plantations. These names share farm block families. Lhugin Orchard uses `FARMAA00`. The F'isun Plantation uses `FARMAA04`. Town packs can move the house and add fields. For example, Beautiful Villages places Rlictta Grange in `FARMBA07` and attaches three field blocks. Caarcun Manor has a field of 484 plants in the enhanced layout. Picking the entire ripe field takes 484 gathering actions and yields 484 units, or 968 with Gardener. The provincial countryside inherits 34,130 farm locations from classic Bay templates.

A property's base yard comes from its building frame in `src/scenes/homeYards.js`. Surveyed fields add rectangles relative to that frame. The gaps between separate fields stay outside the lot unless another part of the lot covers them. Roads, neighboring houses and their yard margins still apply. Ordinary homes keep their existing lot. The general furniture coordinate limit of 256 metres still applies to a decoration. Agricultural beds can extend farther.

Built-in beds retain Daggerfall's authored pictures and begin growing from the purchase time. The starting harvest maps those pictures to existing ingredients. Replanting switches the selected billboard to the new material’s world art.

Each harvestable soil spot sold with a farmhouse adds 500 gold to the house's base price, up to a total of 500,000 gold. The count includes plants at the house and in its outlying fields. For example, The Shust Farmstead has a base price of 83,900 gold and 68 spots in the classic layout, bringing its purchase price to 117,900 gold. Explicit listings take precedence. Resale refunds use the price actually paid.

## Gathering and lake fishing

The settlement gathering rules check whether the player's feet are on their personal lot. The decorator's approach distance, a public home, a rented room and guild decorating rights do not confer that permission. A lakeside owner may cast from the bank when the cast lands over water within reach and height. The tool, time of day, encumbrance and enemy checks still apply. Leaving the yard for a settlement street ends an active cast. The client evaluates physical boundaries as it does for existing gathering activities. The account service checks who owns the planted bed and commits the inventory debit and spot change together. Harvesting updates the regrowth deadline and credits the yield in one transaction.

## Build and release plan

1. Regenerate the property catalog after changing classic or pack layouts. From the repository root, run `ARENA2_PATH=/path/to/arena2 node tools/farmSurvey.mjs`. The generator reads MAPS.BSA, BLOCKS.BSA, ARCH3D.BSA and the two vendored town packs. The output contains property metadata.
2. Apply account database migrations `0237_home_farms.sql` and `0238_crop_picking.sql` in a staging environment before starting the matching account service and browser client. Existing beds keep their default crop. Saved planting and harvest deadlines apply until the next harvest or replacement. Each new planting overrides one spot.
3. Exercise a compact garden, a multi-block farm, and a lakeside yard with two accounts. Verify harvest timing, simultaneous harvests, public crop art after reloading, a full store, selling the home, and a cast from each side of the property boundary. Check both classic and enhanced layouts.
4. Review the yield and price premium against the staging economy before promoting the matching service and client.
