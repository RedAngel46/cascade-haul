# Cascade Haul assets

Original work unless a row names a source. No brand badges, no art from other games.

## Truck

`models/tractor.glb`, built by `models/build_tractor.py`.

A long-nose conventional of our own: high sleeper with a flat roof and a rounded rear corner, swept front fenders, a chrome bumper, and a rectangular grille with horizontal bars and a surround. No badge. Origin on the ground under the middle of the drive axles, +Z forward. Axle empties are unchanged (front axle at z 5.6, drive axles 1.3 m apart).

Maps packed in the file, drawn for this truck (not photographs). Poly Haven's rubber sets are floor tiles, so they are not on the tyres.

| Map | Material | What it is |
|---|---|---|
| tyre colour, tyre normal | rubber | Rib tread and sipes |
| paint roughness, paint flake | paint | Orange peel and a fine flake under the clear coat |
| chrome roughness | chrome | Light streaking on bare metal |

The current game replaces materials named paint, chrome, rim, glass and dark with its own finishes. The tyre maps stay. The paint and chrome maps are in the file for the new lighting pass.

About 42,000 triangles, about 2.1 MB.

Blender check renders use the Poly Haven CC0 sky `kloofendal_48d_partly_cloudy_puresky` (1k). That HDR is not packed into the glTF.

## Free trucks to choose from

Downloaded so Maria can pick. None of these is in the game yet. The first four are [CC BY 4.0](https://creativecommons.org/licenses/by/4.0/). If one is used, credit the maker.

| Truck | File | Maker | Notes |
|---|---|---|---|
| Long-nose day cab | `models/source/semi-1980/day-cab.glb` | [Brian Trepanier](https://sketchfab.com/CMBC), [Semi Truck 1980](https://sketchfab.com/3d-models/semi-truck-1980-5f6db10ac12645b8938a4b76942d9133) | Prepared from `semi-1980.glb`. 2.6 m wide, about 6 m from the front axle to the middle of the drive axles, origin on the ground there, nose toward +Z. Wheels are separate parts: `SteerL`, `SteerR`, `SpinFL`, `SpinFR`, `SpinAL`, `SpinAR`, `SpinBL`, `SpinBR`, with clean rims, hubs, lug nuts and tread tyres in place of the scan. The grille, bumper and lamps are new clean pieces. The body keeps its photo texture, `Material_0`. Not in the game yet. |
| High-roof sleeper | `models/source/neo-semi/neo-semi.glb` | [Neo](https://sketchfab.com/neo4), [Semi Truck](https://sketchfab.com/3d-models/semi-truck-65d325c2fc9443d88c61dc01976b8291) | About 66,000 triangles, 3.8 MB. Long nose, tall sleeper, short ribbed trailer. About 10 m long and 2.9 m tall. No readable badge. |
| Yellow conventional | `models/source/yellow-semi/yellow-semi.glb` | [Chenzoss](https://sketchfab.com/Chenzoss), [Yellow semi-truck with trailer](https://sketchfab.com/3d-models/yellow-semi-truck-with-trailer-ee0a8763bd8941f1bc546b43332d4001) | About 120,000 triangles, 12.6 MB. Modern cab, tall sleeper, box trailer. The file is about 1.9 m long, so it needs scaling. A red badge sits on the grille and would have to come off. |
| Flat-front | `models/source/roy-truck/roy-truck.glb` | [ROY](https://sketchfab.com/roy.3dartist), [Truck](https://sketchfab.com/3d-models/truck-eda924f23ba04cd5b1e5160abf2320fa) | About 36,000 triangles, 1.3 MB. Flat-front cab and a box trailer, about 16 m long. No textures. No readable badge. |

Two other downloads were not kept: a logistics semi whose mesh did not hold together, and a rough cabover scan.

## Trucks from the modern-cab search

Downloaded for a closer look. None of these is in the game yet. The prepared aero sleeper and the prepared red truck have the badges, names and decals taken off. On the other files, that lettering is still on the mesh.

The [CC BY 4.0](https://creativecommons.org/licenses/by/4.0/) cab files can stay in the project if the maker is credited. The prepared red truck and tanker can too. The 98 MB source download stays on this computer. The four [Sketchfab Free Standard](https://sketchfab.com/licenses) files are on this computer only: that licence does not allow putting the model file itself in the public project.

| Truck | File | Maker | Licence | Notes |
|---|---|---|---|---|
| White long-nose, ready for the game | `models/source/kenworth-w900-1974/w900.glb` | [niev (Nieve5677)](https://sketchfab.com/niev), [Kenworth W900 Truck 1974](https://sketchfab.com/3d-models/kenworth-w900-truck-1974-577be7bc83084e9abdacd6db1578766b) | CC BY 4.0 | Prepared from `kenworth-w900-1974.glb`. About 195,000 triangles, 5.6 MB. The trailer, plates, hood lettering and the nose badge are off. Left-hand drive, no logos. Under `Interior`: a flat dash with three round gauges, `Display` above the wheel, centre `Screen`, seats, pillars, door panels and a light headliner. `SteeringWheel` is a thick round rim on the driver's side, and it pivots at the rim. Wheels are separate: `SteerL`, `SteerR`, `SpinFL`, `SpinFR`, `SpinAL`, `SpinAR`, `SpinBL`, `SpinBR`. Materials are `paint`, `chrome`, `rim`, `glass`, `rubber`, `dark`. Origin on the ground under the middle of the drive axles, nose toward +Z. The front axle is 5.22 m ahead of that point, and the drive axles are 1.19 m apart. The 92 MB source stays on this computer. Not live yet. |
| Aero sleeper, ready for the game | `models/source/vnl-2025/aero-sleeper.glb` | [liebherr996litronic](https://sketchfab.com/liebherr996litronic), [Volvo VNL 2025](https://sketchfab.com/3d-models/volvo-vnl-2025-70f96b5a3eaa429c8a1097abb1cfd3e9) | CC BY 4.0 | Prepared from `vnl-2025.glb`. About 213,000 triangles, 22 MB. Badges, names and decals removed. Left-hand drive, no logos. Under `Interior`: a lower, rounded wraparound dash (`DashTop`, low hooded `Binnacle`, centre `Screen`), switches, knobs and vents, a thicker `SteeringWheel` whose top shows from the driver's seat, pillars, visors, door cards, seats and a parted sleeper curtain. The dash closes off the tan cowl. Wheels are separate: `SteerL`, `SteerR`, `SpinFL`, `SpinFR`, `SpinAL`, `SpinAR`, `SpinBL`, `SpinBR`. Origin on the ground under the middle of the drive axles, nose toward +Z. The front axle is 6.2 m ahead of that point, and the drive axles are 1.36 m apart. This cab is not live yet. |
| Aero sleeper, sloped hood | `models/source/vnl-2025/vnl-2025.glb` | [liebherr996litronic](https://sketchfab.com/liebherr996litronic), [Volvo VNL 2025](https://sketchfab.com/3d-models/volvo-vnl-2025-70f96b5a3eaa429c8a1097abb1cfd3e9) | CC BY 4.0 | Source download. About 909,000 triangles, 51 MB. Badge and decals still on this copy. |
| Aero sleeper, tall cab | `models/source/cascadia-2020/cascadia-2020.glb` | [liebherr996litronic](https://sketchfab.com/liebherr996litronic), [Freightliner Cascadia 2020](https://sketchfab.com/3d-models/freightliner-cascadia-2020-2dd8eb87823c4eacabfb9d145eff5450) | CC BY 4.0 | About 462,000 triangles, 31 MB. Separate wheels. Name still across the grille. |
| Green long-nose | `models/source/kenworth-t800/kenworth-t800.glb` | [liebherr996litronic](https://sketchfab.com/liebherr996litronic), [Kenworth T 800](https://sketchfab.com/3d-models/kenworth-t-800-5216fffb7dee428c8c61b7b0e19d1a4d) | CC BY 4.0 | About 435,000 triangles, 28 MB. Separate wheels. Name still on the mudflaps. |
| Red aero truck, ready for the game | `models/source/peterbilt-579/truck.glb` | [niev (Nieve5677)](https://sketchfab.com/niev), [Peterbilt 579 Semi Truck Tanker](https://sketchfab.com/3d-models/peterbilt-579-semi-truck-tanker-bf3befd2f7aa4ff39e48a73689594237) | CC BY 4.0 | Prepared from `peterbilt-579.glb`. About 192,000 triangles, 9 MB. Logo, plate, sign and the hood ornament removed. The cab has `Interior`, `SteeringWheel` and `Gauges` on the driver's side. The roof has a dark lining, the dash sits just below the windshield, and the wheel and gauges show above it. Wheels are separate: `SteerL`, `SteerR`, `SpinFL`, `SpinFR`, `SpinAL`, `SpinAR`, `SpinBL`, `SpinBR`. Origin on the ground under the middle of the drive axles, nose toward +Z. The front axle is 4.75 m ahead of that point, and the drive axles are 1.10 m apart. This cab is not live yet. |
| Red tanker, ready for the game | `models/source/peterbilt-579/tanker.glb` | [niev (Nieve5677)](https://sketchfab.com/niev), [Peterbilt 579 Semi Truck Tanker](https://sketchfab.com/3d-models/peterbilt-579-semi-truck-tanker-bf3befd2f7aa4ff39e48a73689594237) | CC BY 4.0 | Prepared from the same file. About 106,000 triangles, 4 MB. Origin on the ground at the front of the tank, extending toward -Z. The middle of the axles is 8.9 m behind that point. Wheels are `SpinAL`, `SpinAR`, `SpinBL`, `SpinBR`. Not in the game yet. |
| Red aero truck and tanker, source | `models/source/peterbilt-579/peterbilt-579.glb` | [niev (Nieve5677)](https://sketchfab.com/niev), [Peterbilt 579 Semi Truck Tanker](https://sketchfab.com/3d-models/peterbilt-579-semi-truck-tanker-bf3befd2f7aa4ff39e48a73689594237) | CC BY 4.0 | Source download. About 3,085,000 triangles, 98 MB. Stays on this computer. |
| Red long-nose sleeper | `models/source/kenworth-w900l/kenworth-w900l.glb` | [Korolv](https://sketchfab.com/Korolv), [Kenworth W900L](https://sketchfab.com/3d-models/kenworth-w900l-736a6b0dbc9b4763925376fe5096eafd) | Free Standard | About 95,000 triangles, 11 MB. File stays on this computer. Wheels are separate. A second copy of the cab sits off to the side in the file. |
| Blue long-nose | `models/source/western-star-4900/western-star-4900.glb` | [Korolv](https://sketchfab.com/Korolv), [Western Star 4900](https://sketchfab.com/3d-models/western-star-4900-ffb6ac796fb94d83b7687761bebf13d3) | Free Standard | About 70,000 triangles, 11 MB. File stays on this computer. The download also contains a huge broken copy far from the truck. |
| White long-nose | `models/source/peterbilt-379/peterbilt-379.glb` | [Korolv](https://sketchfab.com/Korolv), [Peterbilt 379](https://sketchfab.com/3d-models/peterbilt-379-f44d379d1c87471c9de1fd04149c3c3b) | Free Standard | About 60,000 triangles, 7 MB. File stays on this computer. Stray points in the file sit well outside the truck. |
| Red long-nose, set-forward axle | `models/source/ct680/ct680.glb` | [geyges](https://sketchfab.com/geyges), [Caterpillar CT680](https://sketchfab.com/3d-models/caterpillar-ct680-67cba8df57094b34ab83d4c67680f926) | Free Standard | About 134,000 triangles, 51 MB. File stays on this computer. Separate wheels. Name still on the grille. |
| Wheels on their own | `models/source/truck-wheels/truck-wheels.glb` | [hgowl22](https://sketchfab.com/hgowl22), [Truck Wheels](https://sketchfab.com/3d-models/truck-wheels-43876b554e364239baff169fbb40548c) | CC BY 4.0 | About 6,000 triangles, 6 MB. Three wheels, tread and a rim. Tyre lettering is still on the sidewall. |

| US state outlines for the home-base map | `data/us-map.json` | [us-atlas](https://github.com/topojson/us-atlas) by Mike Bostock, from US Census Bureau boundaries | ISC licence |
