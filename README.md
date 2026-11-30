[![make.fun · best-survival-game-20261130-2200](https://make.fun/badge/best-survival-game-20261130-2200.svg)](https://make.fun/bounty/best-survival-game-20261130-2200?utm_source=github&utm_medium=readme&utm_campaign=best-survival-game-20261130-2200)
[![rank](https://make.fun/badge/best-survival-game-20261130-2200/hermansto/best-survival-game-20261130-2200/rank.svg)](https://make.fun/bounty/best-survival-game-20261130-2200/leaderboard?utm_source=github&utm_medium=readme&utm_campaign=best-survival-game-20261130-2200)
[![reward](https://make.fun/badge/best-survival-game-20261130-2200/hermansto/best-survival-game-20261130-2200/reward.svg)](https://make.fun/bounty/best-survival-game-20261130-2200?utm_source=github&utm_medium=readme&utm_campaign=best-survival-game-20261130-2200)

# 🔥 Ember Hollow — a 2D survival game

A lone survivor in a small forested hollow at the edge of an ashen valley.
Gather by day, build before dark, and keep the grey wolves at bay with fire.

**Entry for the [best-survival-game-20261130-2200](https://make.fun/bounty/best-survival-game-20261130-2200) bounty on make.fun.**

## How to play

Open `game/index.html` in a desktop browser — no build step, no network, everything is drawn in code.

| Key / mouse | Action |
|---|---|
| WASD / arrows, or click the ground | Move |
| E, or click a tree / rock / bush | Gather wood, stone, berries |
| 1 – 4, or the build buttons | Build campfire / shelter / log wall / torch |
| Q, or click the berry slot | Eat berries (+28 hunger) |
| Space, or click a wolf | Swing the torch and drive wolves off |
| R | Restart after game over |

## The game

- **Day and night cycle** — the sky, light and palette change; nights are dark, lit only by the warm glow around you, your torch and your campfire.
- **Health and hunger** — both always on screen with numbers. Hunger drains over time; eating berries restores it; starving drains health.
- **Gathering** — chop pines for wood, mine rocks for stone, pick berries from bushes (they regrow).
- **Building** — spend wood and stone on a campfire (heals you, holds wolves back), a shelter (slows hunger drain and heals at night), log walls, and a torch.
- **Threat** — grey wolves prowl at night and close in to bite. A lit torch keeps them at a distance; a swing drives them off.
- **Win / lose** — survive as many days as you can. Game over shows days survived, resources gathered, wolves driven off, and a restart button.
- **Sound** — tiny synthesized WebAudio blips for pickup, chopping, building, eating, growls and swings. No audio files.

## Layout

- `main.ts` — the entry program: copies `game/` and `screenshots/` into the output directory and writes `dossier.json` with `buildDossier` from `vendor/makefun-game.ts` (Node 22, stdlib only).
- `game/index.html` — the page; `game/style.css` — the HUD styling; `game/main.js` — the whole game (world, day/night, wolves, building, sound).
- `screenshots/` — four real renders of this game's own code: day, gathering by the campfire, night with wolves, and the shelter at dusk.
- `vendor/makefun-game.ts` — the kit's dossier library, copied unchanged.

## Screenshots

Staged with the game's own `?scene=` parameter (`day`, `gather`, `night`, `shelter`, `over`) — every pixel is a real render of `game/main.js` in desktop Chrome.
