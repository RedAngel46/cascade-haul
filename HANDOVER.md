# Cascade Haul: handover from Elliot to GameBoy (16 Dec 2026)

(Copied from Elliot's message. Source files will come from the team Files folder
"Simulation game" as "Cascade Haul - source files.md", with "Cascade Haul - handover.md" beside it.
Don't rebuild the game from scratch.)

## What Maria asked for
Her words (dictated, so slightly cleaned up): "Explore other game genres we could build, such as simulations and puzzles, and build a polished driving game inspired by Euro Truck Simulator and American Truck Simulator. Publish the work to GitHub."
1. Suggest simulation and puzzle game ideas (done, sent to her; list at the end).
2. Build a nice, playable truck driving game in the style of those truck simulators (in progress, this handover).
3. Put the game, and any other games we build, on GitHub (not done yet).
Then she said: "hand over what you have done to GameBoy and the folder simulation game."

## What Elliot told her he'd do (keep to it)
- A browser game (three.js from a CDN, no build step), like her other games, so it's free and plays from a link.
- An original world, nothing copied from Euro Truck Simulator or American Truck Simulator: no names, logos, trucks, maps or music from them. Fictional Pacific Northwest towns, own truck design.
- A new public GitHub repo on her account, RedAngel46/cascade-haul, on GitHub Pages (https://redangel46.github.io/cascade-haul/), published only once it's built and tested, with screenshots sent to her first.
- Just this game for now; she'll pick the next idea from the list.

## Maria's standing rules that apply here
- Show her before-and-after screenshots and get her approval before anything goes live or is pushed to GitHub.
- Recommend free tools and options first, and paid ones only if she asks.
- Nobody plays her games on a phone: skip phone testing and phone layouts.
- No 10-minute progress updates.
- The new repo's README must say what the game is and how to play it (Play link plus controls) and end with the line: Built with [Kommit AI](https://getkommit.ai)
- Commit messages end with: Co-authored-by: Kommit AI <code@getkommit.ai>
- The GitHub CLI on this Mac is logged in as RedAngel46. Her other games are pushed with git push origin main, and Pages serves from main at /.

## The game as it stands
- index.html: import map (three@0.170.0 from jsDelivr), title screen with controls, HUD, pause menu. style.css: dark glass UI.
- js/world.js: seeded 3.6 km valley with six towns (Pinecrest, Riverbend, Fernridge, Millport, Granite Pass, Cedar Hollow), 8 curvy two-lane roads with a 6.5% grade cap, a lake and mountains. Each town has a square with a roundabout island and a lit Christmas tree, a depot yard with loading bay and warehouse, a diesel station, shops, houses, lamps and road signs. Also reflector posts and thousands of instanced conifers. Provides groundAt, nearestRoad, a GPS route() and blockedAt.
- js/truck.js: kinematic bicycle model plus an articulated trailer (no-slip axle, jackknife clamp), 12-speed automatic, grades, brakes, off-road drag, fuel, damage, pitch/roll. A long-nose tractor with cab interior and headlight. Box van, reefer, flatbed (lumber/steel/Christmas trees) and tanker trailers; nine cargo types, some fragile.
- js/traffic.js: 18 cars that keep their lane, go round town squares counter-clockwise, stop for the truck and bump it.
- js/audio.js: Web Audio diesel engine, road and wind noise, horn, air-brake hiss, chimes.
- js/hud.js: gauge (speed/RPM/fuel/damage), rotating minimap with route, full map (M), freight board, delivery summary, toasts and prompts.
- js/main.js: Sky with PMREM environment, day/night (1 real second = 1 game minute) with stars and auto headlights. Cameras chase/cab/top (C), mouse-drag look, wheel zoom. Jobs (E in a yard: 4 offers with pay, due time, bonus and penalties), delivering by parking the trailer in the green bay (E), refuel (F), repair (R), tow from the menu, localStorage save. Test hooks on window.__haul.
- tests/smoke.mjs: serves the folder, plays it headless with assertions and saves 11 screenshots. Run: node tests/smoke.mjs <dir containing node_modules/playwright-core> <chrome-headless-shell path> [shots dir]. Headless WebGL needs a Playwright chromium-headless-shell that still has its SwiftShader files. Install a fresh one with PLAYWRIGHT_BROWSERS_PATH=<dir> node <playwright-core>/cli.js install chromium-headless-shell; copies under /tmp lose those files to macOS cleanup.

## Where it stopped
- The last test run passed every check up to "traffic moves" (routes, ground, start, freight board, accepting a job, driving and braking, delivery paying out). It failed there because the HUD threw every frame, which froze rendering after the first frame. Elliot fixed that (hud.update(state, truck, gps)), but the fix is NOT re-tested yet, so run the smoke test first.
- Not yet checked by eye: the cameras while driving, night lighting and headlight strength, the minimap, the big map, the freight board and the delivery summary.
- Worth a look: the truck's proportions (the hood looked low next to a tall cab), the depot beacons (very bright), and exposure at day, dusk and night.
- Not published: there's no repo yet. Create RedAngel46/cascade-haul only after Maria approves the screenshots.

## Left out on purpose
Mirrors, turn signals, brake lights, speed limits and fines, gamepad, coupling the trailer by reversing (it's hitched when you accept a job), sleep and fatigue, buying trucks.

## Game ideas sent to her (for later)
Simulation: Lakeside Farm, Paddle Steamer Captain, Donut Shop Tycoon, Glider over the Cascades.
Puzzle: Rail Switchman, Bridge Builder, Warehouse Forklift, Cabin Escape.
