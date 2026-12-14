# Ashen Banner — tactics of the Cinder Vale

[![make.fun](https://make.fun/badge/best-turn-based-tactics-game-20261213-1600.svg)](https://make.fun/bounty/best-turn-based-tactics-game-20261213-1600)
[![rank](https://make.fun/badge/best-turn-based-tactics-game-20261213-1600/Hoshine-yosa/best-turn-based-tactics-game-20261213-1600-20261214/rank.svg)](https://make.fun/bounty/best-turn-based-tactics-game-20261213-1600/leaderboard)
[![reward](https://make.fun/badge/best-turn-based-tactics-game-20261213-1600/Hoshine-yosa/best-turn-based-tactics-game-20261213-1600-20261214/reward.svg)](https://make.fun/bounty/best-turn-based-tactics-game-20261213-1600)

Six banner-bearers — knight, cavalier, archer, mage, cleric and rogue —
cross three maps against the raiders of the Cinder Vale: a river ford, a
forest ambush and Warlord Brakka's keep. Units act in **speed order** each
round (the queue is always on screen), terrain defends and heals, hills
extend a bowman's reach, and the weapon triangle
(**sword > axe > lance > sword**) tilts every duel. Every attack is
**forecast before it is committed**: damage, hit chance, crit, follow-up
strikes and the counter you would take.

Static files under `game/`, no build step, no network requests, no assets:
every tile, unit and war-drum is drawn or synthesized in code
(Canvas 2D + WebAudio). Open `game/index.html` in desktop Chrome, or serve
`game/` with any static server. Add `?seed=1234` for reproducible battles.

## How to play

| Input | Action |
|---|---|
| Click a blue tile | Move the active unit (path + strikes preview on hover) |
| Click a red foe, click again | Read the combat forecast, then attack |
| `Tab` | Cycle targets |
| `E` / `Esc` | Wait / undo the move |
| Arrows or `WASD` + `Enter` | Keyboard cursor control |
| `M` | Mute |

Forest, hills and forts grant defence and avoid; forts and villages mend
wounds at the start of a unit's turn. Fast units strike twice. Sister Lio
the cleric heals instead of harming. Experience carries across maps, the
party recovers half its wounds between battles, and a fallen banner can
retry the map with the party as it entered.

## Layout

- `game/index.html` + `game/src/` — the game (`data.js` classes, terrain and
  maps; `audio.js` synthesized sound; `main.js` rules, AI, art and screens)
- `main.ts` — entry program: copies `game/` + `screenshots/` to the output
  directory and writes `dossier.json` via `vendor/makefun-game.ts`
- `screenshots/` — real renders of the game (`?shot=title|move|play|victory`)
- `shots.json` — the screenshot scenes

MIT licensed; see `LICENSE`.
