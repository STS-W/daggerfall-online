# Working farms at player homes

## Tending a garden

Stand on open ground inside your own online home's yard. Open **Decorate → Garden**, pick a bed, and choose a material from your character's profession Stores. Planting spends one unit. The garden accepts the existing northern and southern plant ingredients, apples, oranges and mushrooms. Plant an empty bed where you are standing. Each house has room for up to four small gardens. Roads, buildings, other beds and neighboring lots can rule out a site.

Walk up to a ripe plant, aim at it, and use the normal gathering interaction. Pick common plants and food by hand. Higher-tier herbs use the same Herbalism rank, sickle and steady-hand action as wild herbs. Baskets cannot search planted crops. Nearby ripe plants use the herbalism marker. Looking at a growing plant shows its remaining time.

Each plant yields one unit into the character's Stores and regrows independently in 72 real hours. Other plants in the bed stay ripe. A full store leaves the plant available. Replanting a bed resets all its plants and swaps their world art. Each successful pick earns 10% of the corresponding wild herb-picking XP, including clean-pick and Firmament modifiers. The character keeps fractional tenths between picks. For example, two common plants worth 15 wild XP each award 3 Herbalism XP in total.

## Identifying land and crops

| Classic or pack block | Property and crop records |
| --- | --- |
| `FARMAA00.RMB` | The purchasable farmhouse is building record 6. The earlier house-shaped records lack a usable interior. |
| `FARMAA01.RMB` through `FARMAA09.RMB` | The purchasable house is record 0. Each distinct archive 301 crop picture in its block makes one replaceable bed. |
| `FARMBA00.RMB` through `FARMBA09.RMB` | The town packs use the same main-house record convention. The survey checks the interior and online sale eligibility. |
| `FARMAA10.RMB` through `FARMAA13.RMB`, and the corresponding `FARMBA` blocks | The town packs place crop prefabs 53211 through 53214 in these blocks. Each occupied field block forms a replaceable bed belonging to the nearest farmhouse in that layout. Ties go to the smaller building key. |

The classic Bay contains 1,841 such locations, including 237 named orchards and 250 named plantations. These names share farm block families. Lhugin Orchard uses `FARMAA00`. The F'isun Plantation uses `FARMAA04`. Town packs can move the house and add fields. For example, Beautiful Villages places Rlictta Grange in `FARMBA07` and attaches three field blocks. Caarcun Manor has a field of 484 plants in the enhanced layout. Picking the entire ripe field takes 484 gathering actions and yields 484 units. The provincial countryside inherits 34,130 farm locations from classic Bay templates.

A property's base yard comes from its building frame in `src/scenes/homeYards.js`. Surveyed fields add rectangles relative to that frame. The gaps between separate fields stay outside the lot unless another part of the lot covers them. Roads, neighboring houses and their yard margins still apply. Ordinary homes keep their existing lot. The general furniture coordinate limit of 256 metres still applies to a decoration. Agricultural beds can extend farther.

Built-in beds retain Daggerfall's authored pictures and begin growing from the purchase time. The starting harvest maps those pictures to existing ingredients. Replanting switches the affected billboards to the chosen material's world art. The purchase premium is 2,000 gold per distinct built-in bed, including each satellite field. Older purchases retain their recorded price. Explicit listings retain their price.

## Gathering and lake fishing

The settlement gathering rules check whether the player's feet are on their personal lot. The decorator's approach distance, a public home, a rented room and guild decorating rights do not confer that permission. A lakeside owner may cast from the bank when the cast lands over water within reach and height. The tool, time of day, encumbrance and enemy checks still apply. Leaving the yard for a settlement street ends an active cast. The client evaluates physical boundaries as it does for existing gathering activities. The account service checks who owns the planted bed and updates its timer and inventory together.

## Build and release plan

1. Regenerate the property catalog after changing classic or pack layouts. From the repository root, run `ARENA2_PATH=/path/to/arena2 node tools/farmSurvey.mjs`. The generator reads MAPS.BSA, BLOCKS.BSA, ARCH3D.BSA and the two vendored town packs. The output contains property metadata.
2. Apply account database migrations `0237_home_farms.sql` and `0238_crop_picking.sql` in a staging environment before starting the matching account service and browser client. Existing beds keep their material and growth deadline. Each model begins its own regrowth cycle on its first individual pick.
3. Exercise a compact garden, a multi-block farm, and a lakeside yard with two accounts. Verify harvest timing, simultaneous harvests, public crop art after reloading, a full store, selling the home, and a cast from each side of the property boundary. Check both classic and enhanced layouts.
4. Review the yield and price premium against the staging economy before promoting the matching service and client.
