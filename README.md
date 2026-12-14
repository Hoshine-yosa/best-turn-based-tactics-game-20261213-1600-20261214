# Cinder Oath — turn-based tactics

[![make.fun](https://make.fun/badge/best-turn-based-tactics-game-20261213-1600.svg)](https://make.fun/bounty/best-turn-based-tactics-game-20261213-1600)
[![rank](https://make.fun/badge/best-turn-based-tactics-game-20261213-1600/Hoshine-yosa/best-turn-based-tactics-game-20261213-1600-20261214/rank.svg)](https://make.fun/bounty/best-turn-based-tactics-game-20261213-1600/leaderboard)
[![reward](https://make.fun/badge/best-turn-based-tactics-game-20261213-1600/Hoshine-yosa/best-turn-based-tactics-game-20261213-1600-20261214/reward.svg)](https://make.fun/bounty/best-turn-based-tactics-game-20261213-1600)

Six oathbound heroes — duelist, lancer, bruiser, archer, mage and cleric — fight
across three maps against a raider warband and its warlord. Click a hero: blue
tiles are where they can walk, red foes are who they can strike this turn. Every
attack shows a forecast first — damage, hit chance, crit chance, the counterattack,
and whether the blow is lethal — before you commit.

## Rules that matter

- **Weapon triangle:** sword beats axe, axe beats lance, lance beats sword
  (±1 damage, ±15 hit). Bows strike from exactly two tiles; tomes from one or two;
  the cleric's staff mends an adjacent ally instead of attacking.
- **Terrain:** forest and hill cost 2 movement but grant avoid and defence;
  a hill extends bow and tome range by one tile; shrines heal 6 HP at the start
  of your turn; rivers and walls are impassable except at bridges.
- **Speed:** a unit 4+ speed faster than its foe strikes twice.
- **Enemy AI:** foes pick the tile and target with the best expected damage,
  secure kills when they can, prefer cover, and fear a lethal counterattack.

## Play

Static files under `game/`, no build step, no network requests, no assets: every
tree, river, token and sound is drawn or synthesized in code (Canvas 2D +
WebAudio). Open `game/index.html` in desktop Chrome, or serve `game/` with any
static server. Mouse or keyboard (arrows + Enter, E end turn, W wait, M mute,
R restart). Add `?seed=1234` for a reproducible battle.

## Layout

- `game/src/data.js` — terrain, classes, weapons, heroes and the three maps
- `game/src/audio.js` — WebAudio synth sound effects
- `game/src/main.js` — engine, renderer, input, enemy AI
- `main.ts` — hand-in program: copies `game/` + `screenshots/` to `/output`
  and writes `dossier.json`
