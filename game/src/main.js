// Ashen Banner — turn-based tactics of the Cinder Vale.
// Six banner-bearers cross three maps against the raiders: a river ford, a
// forest ambush and a warlord's keep. Units act in speed order each round;
// terrain defends, hills extend a bowman's reach, forts mend wounds, and the
// weapon triangle (sword > axe > lance > sword) tilts every duel. Every
// attack is forecast before it is committed — damage, hit chance, crit and
// the counter you would take.
//
// Static files only: canvas art and synthesized sound, no network request.

import { CLASSES, TERRAIN, PARTY, MAPS, TRIANGLE } from './data.js';
import { ensureAudio, toggleMute, sfx } from './audio.js';

const W = 1280;
const H = 720;
const COLS = 12;
const ROWS = 9;
const TILE = 64;
const BX = 24;            // board origin
const BY = 84;
const PANEL_X = 816;

const canvas = document.getElementById('game');
const ctx = canvas.getContext('2d');
const statusEl = document.getElementById('status');
canvas.width = W;
canvas.height = H;

const clamp = (v, lo, hi) => Math.max(lo, Math.min(hi, v));
const lerp = (a, b, t) => a + (b - a) * t;
const key = (x, y) => `${x},${y}`;
const manhattan = (a, b) => Math.abs(a.x - b.x) + Math.abs(a.y - b.y);

const params = new URLSearchParams(location.search);
let rngState = (parseInt(params.get('seed') || '20261214', 10) >>> 0) || 1;
function rand() {
  rngState ^= rngState << 13; rngState >>>= 0;
  rngState ^= rngState >> 17;
  rngState ^= rngState << 5; rngState >>>= 0;
  return rngState / 4294967296;
}
function announce(t) { if (statusEl) statusEl.textContent = t; }

// ---------- state ----------
const G = {
  screen: 'title',        // title | battle | victory | defeat | campaign
  mapIndex: 0,
  grid: [],
  units: [],
  queue: [],              // unit ids still to act this round, in order
  round: 1,
  activeId: null,
  phase: 'move',          // move | action | anim
  reachable: new Map(),
  targets: [],
  pendingTarget: null,
  startPos: null,
  cursor: { x: 5, y: 4 },
  hover: null,
  log: [],
  floaters: [],
  particles: [],
  anims: [],
  buttons: [],
  t: 0,
  partySnapshot: null,
  statsSnapshot: null,
  showDanger: false,
  dangerCache: null,
  stats: { kills: 0, losses: 0, rounds: 0 },
  message: '',
};

let nextId = 1;
function makeUnit(name, clsId, side, x, y, carry = null) {
  const c = CLASSES[clsId];
  const u = {
    id: nextId++, name, cls: clsId, side, x, y,
    px: BX + x * TILE + TILE / 2, py: BY + y * TILE + TILE / 2,
    level: carry?.level ?? 1,
    xp: carry?.xp ?? 0,
    maxHp: carry?.maxHp ?? c.hp,
    atk: carry?.atk ?? c.atk,
    def: carry?.def ?? c.def,
    res: carry?.res ?? c.res,
    spd: carry?.spd ?? c.spd,
    move: c.move, range: c.range, weapon: c.weapon,
    crit: c.crit ?? 5, heal: c.heal ?? 0,
    alive: true, flash: 0, lunge: 0, lungeDir: { x: 1, y: 0 }, fade: 1,
  };
  u.hp = carry ? Math.min(carry.hp, u.maxHp) : u.maxHp;
  return u;
}

function startMap(index, carryParty = null) {
  const map = MAPS[index];
  G.mapIndex = index;
  G.grid = map.grid.map((row) => row.split(''));
  G.units = [];
  PARTY.forEach((p, i) => {
    const [x, y] = map.deploy[i];
    const carry = carryParty ? carryParty[i] : null;
    G.units.push(makeUnit(p.name, p.cls, 'player', x, y, carry));
  });
  for (const [cls, name, x, y] of map.enemies) {
    G.units.push(makeUnit(name, cls, 'enemy', x, y));
  }
  G.round = 1;
  G.queue = [];
  G.log = [];
  G.floaters = [];
  G.anims = [];
  G.pendingTarget = null;
  G.partySnapshot = snapshotParty();
  G.statsSnapshot = { ...G.stats };
  G.dangerCache = null;
  G.screen = 'battle';
  logLine(map.intro);
  logLine(`Objective: ${map.objectiveText}.`);
  announce(`${map.name}. ${map.objectiveText}.`);
  nextTurn();
}

function snapshotParty() {
  return G.units.filter((u) => u.side === 'player').map((u) => ({
    level: u.level, xp: u.xp, maxHp: u.maxHp, hp: u.hp,
    atk: u.atk, def: u.def, res: u.res, spd: u.spd,
  }));
}

function unitAt(x, y) { return G.units.find((u) => u.alive && u.x === x && u.y === y); }
function active() { return G.units.find((u) => u.id === G.activeId); }
function terrainAt(x, y) { return TERRAIN[G.grid[y][x]]; }
function logLine(s) { G.log.push(s); if (G.log.length > 30) G.log.shift(); }

// ---------- movement & range ----------
function computeReachable(unit) {
  const result = new Map();
  const start = key(unit.x, unit.y);
  result.set(start, { cost: 0, path: [{ x: unit.x, y: unit.y }] });
  const frontier = [{ x: unit.x, y: unit.y, cost: 0 }];
  while (frontier.length) {
    frontier.sort((a, b) => a.cost - b.cost);
    const cur = frontier.shift();
    const curEntry = result.get(key(cur.x, cur.y));
    if (cur.cost > curEntry.cost) continue;
    for (const [dx, dy] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) {
      const nx = cur.x + dx; const ny = cur.y + dy;
      if (nx < 0 || ny < 0 || nx >= COLS || ny >= ROWS) continue;
      const terr = terrainAt(nx, ny);
      if (terr.cost >= 99) continue;
      const occupant = unitAt(nx, ny);
      if (occupant && occupant.side !== unit.side) continue; // cannot pass enemies
      const cost = cur.cost + terr.cost;
      if (cost > unit.move) continue;
      const k = key(nx, ny);
      if (!result.has(k) || cost < result.get(k).cost) {
        result.set(k, { cost, path: [...curEntry.path, { x: nx, y: ny }] });
        frontier.push({ x: nx, y: ny, cost });
      }
    }
  }
  // cannot stop on an ally's tile (except own start)
  for (const [k] of [...result]) {
    const [x, y] = k.split(',').map(Number);
    const occ = unitAt(x, y);
    if (occ && occ.id !== unit.id) result.delete(k);
  }
  return result;
}

function rangeAt(unit, x, y) {
  let [lo, hi] = unit.range;
  if ((unit.weapon === 'bow' || unit.weapon === 'tome') && terrainAt(x, y).rangeBonus) hi += 1;
  return [lo, hi];
}
function inRange(unit, fromX, fromY, target) {
  const d = Math.abs(fromX - target.x) + Math.abs(fromY - target.y);
  const [lo, hi] = rangeAt(unit, fromX, fromY);
  return d >= lo && d <= hi;
}
function targetsFrom(unit, x, y) {
  return G.units.filter((u) => {
    if (!u.alive || u.id === unit.id) return false;
    if (!inRange(unit, x, y, u)) return false;
    if (unit.heal > 0 && u.side === unit.side) return u.hp < u.maxHp;
    return u.side !== unit.side;
  });
}

// Every tile an enemy could strike on its next turn: union over foes of
// (reachable tile × weapon range band from that tile). Cached against unit
// positions, which only change when someone actually moves or falls.
function dangerTiles() {
  const sig = G.units.map((u) => (u.alive ? `${u.x},${u.y}` : 'x')).join('|');
  if (G.dangerCache && G.dangerCache.sig === sig) return G.dangerCache.set;
  const set = new Set();
  for (const foe of G.units) {
    if (!foe.alive || foe.side !== 'enemy' || foe.heal > 0) continue;
    for (const [k] of computeReachable(foe)) {
      const [x, y] = k.split(',').map(Number);
      const [lo, hi] = rangeAt(foe, x, y);
      for (let dx = -hi; dx <= hi; dx++) {
        for (let dy = -hi; dy <= hi; dy++) {
          const d = Math.abs(dx) + Math.abs(dy);
          if (d < lo || d > hi) continue;
          const tx = x + dx; const ty = y + dy;
          if (tx < 0 || ty < 0 || tx >= COLS || ty >= ROWS) continue;
          set.add(key(tx, ty));
        }
      }
    }
  }
  G.dangerCache = { sig, set };
  return set;
}

// ---------- combat ----------
function triangleMod(a, d) {
  if (TRIANGLE[a.weapon] === d.weapon) return 1;
  if (TRIANGLE[d.weapon] === a.weapon) return -1;
  return 0;
}
function strikeForecast(a, d) {
  const tri = triangleMod(a, d);
  const terr = terrainAt(d.x, d.y);
  const magic = a.weapon === 'tome';
  const dmg = Math.max(0, a.atk + tri * 2 - (magic ? d.res : d.def + terr.def));
  const hit = clamp(88 + tri * 12 - terr.avoid - Math.max(0, d.spd - a.spd) * 2, 30, 100);
  const crit = clamp(a.crit + Math.max(0, a.spd - d.spd), 0, 60);
  return { dmg, hit, crit, tri };
}
function forecast(a, d) {
  const mine = strikeForecast(a, d);
  const canCounter = d.alive && inRange(d, d.x, d.y, a);
  const counter = canCounter ? strikeForecast(d, a) : null;
  const followUp = a.spd - d.spd >= 4;
  const counterFollow = canCounter && d.spd - a.spd >= 4;
  return { mine, counter, followUp, counterFollow };
}

// ---------- animation queue ----------
// Steps run one at a time; each has a duration, an optional per-frame tick and
// a completion callback. Input is locked while the queue is non-empty.
function queueAnim(dur, tick, done) { G.anims.push({ dur, age: 0, tick, done }); }
function queueWait(dur, done) { queueAnim(dur, null, done); }

function animateMove(unit, path, done) {
  if (path.length <= 1) { done && done(); return; }
  sfx.move();
  let seg = 1;
  const stepDur = 0.13;
  const runSeg = () => {
    if (seg >= path.length) { done && done(); return; }
    const from = { x: unit.px, y: unit.py };
    const to = { x: BX + path[seg].x * TILE + TILE / 2, y: BY + path[seg].y * TILE + TILE / 2 };
    queueAnim(stepDur, (t) => {
      unit.px = lerp(from.x, to.x, t);
      unit.py = lerp(from.y, to.y, t) - Math.sin(t * Math.PI) * 5;
    }, () => { seg += 1; runSeg(); });
  };
  runSeg();
}

function floater(x, y, text, colour = '#fdf6e3', size = 24) {
  G.floaters.push({ x, y, text, colour, size, age: 0 });
}
function burst(x, y, colour, n = 14) {
  for (let i = 0; i < n; i++) {
    const a = rand() * Math.PI * 2;
    const sp = 40 + rand() * 130;
    G.particles.push({ x, y, vx: Math.cos(a) * sp, vy: Math.sin(a) * sp - 50, age: 0, life: 0.45 + rand() * 0.4, colour, r: 2 + rand() * 3 });
  }
}

const WEAPON_SFX = { sword: 'sword', lance: 'lance', axe: 'axe', bow: 'bow', tome: 'tome', staff: 'heal' };

function animateStrike(a, d, done) {
  const ranged = manhattan(a, d) > 1 || a.weapon === 'bow' || a.weapon === 'tome';
  sfx[WEAPON_SFX[a.weapon]]();
  if (ranged) {
    const from = { x: a.px, y: a.py - 18 };
    const to = { x: d.px, y: d.py - 14 };
    const proj = { x: from.x, y: from.y, weapon: a.weapon, colour: CLASSES[a.cls].trim };
    G.projectile = proj;
    queueAnim(0.34, (t) => {
      proj.x = lerp(from.x, to.x, t);
      proj.y = lerp(from.y, to.y, t) - Math.sin(t * Math.PI) * 46;
    }, () => { G.projectile = null; done && done(); });
  } else {
    a.lungeDir = { x: Math.sign(d.px - a.px) || 1, y: Math.sign(d.py - a.py) };
    queueAnim(0.3, (t) => { a.lunge = Math.sin(t * Math.PI) * 22; },
      () => { a.lunge = 0; done && done(); });
  }
}

function applyStrike(a, d) {
  const f = strikeForecast(a, d);
  const roll = rand() * 100;
  if (roll > f.hit) {
    floater(d.px, d.py - 44, 'MISS', '#b8c4d4', 21);
    logLine(`${a.name} attacks ${d.name} — miss!`);
    sfx.miss();
    return { hit: false, killed: false };
  }
  const crit = rand() * 100 < f.crit;
  const dmg = crit ? Math.round(f.dmg * 2.5) : f.dmg;
  d.hp = Math.max(0, d.hp - dmg);
  d.flash = 0.35;
  burst(d.px, d.py - 16, crit ? '#ffcf4d' : '#e86a5e', crit ? 24 : 14);
  floater(d.px, d.py - 48, crit ? `${dmg} CRIT!` : `${dmg}`, crit ? '#ffcf4d' : '#ffffff', crit ? 30 : 25);
  logLine(`${a.name} hits ${d.name} for ${dmg}${crit ? ' (critical!)' : ''}.`);
  if (crit) sfx.crit(); else sfx.hit();
  let killed = false;
  if (d.hp <= 0 && d.alive) {
    d.alive = false;
    killed = true;
    if (d.side === 'enemy') G.stats.kills += 1; else G.stats.losses += 1;
    logLine(`${d.name} falls!`);
    floater(d.px, d.py - 76, 'FALLEN', '#ff9e8a', 22);
    sfx.fall();
    queueAnim(0.55, (t) => { d.fade = 1 - t; }, null);
  }
  return { hit: true, killed, dmg };
}

function gainXp(unit, amount) {
  if (unit.side !== 'player' || !unit.alive) return;
  unit.xp += amount;
  if (unit.xp >= 100) {
    unit.xp -= 100;
    unit.level += 1;
    const gains = [];
    if (rand() < 0.85) { unit.maxHp += 2; unit.hp += 2; gains.push('HP+2'); }
    if (rand() < 0.7) { unit.atk += 1; gains.push('Atk+1'); }
    if (rand() < 0.55) { unit.def += 1; gains.push('Def+1'); }
    if (rand() < 0.5) { unit.spd += 1; gains.push('Spd+1'); }
    if (rand() < 0.4) { unit.res += 1; gains.push('Res+1'); }
    floater(unit.px, unit.py - 84, `LEVEL ${unit.level}!`, '#7ee787', 24);
    logLine(`${unit.name} reaches level ${unit.level} (${gains.join(', ') || 'no gains'}).`);
    burst(unit.px, unit.py - 20, '#7ee787', 20);
    sfx.levelUp();
  }
}

// Full exchange: attacker strikes, defender counters if able, follow-ups by speed.
function resolveCombat(a, d, done) {
  const steps = [];
  const f = forecast(a, d);
  steps.push([a, d]);
  if (f.counter) steps.push([d, a]);
  if (f.followUp) steps.push([a, d]);
  if (f.counterFollow) steps.push([d, a]);
  let xpA = 0;
  const run = (i) => {
    if (i >= steps.length || !a.alive && steps[i][0] === a || checkBattleEnd()) {
      if (a.alive) gainXp(a, xpA);
      done && done();
      return;
    }
    const [atk, def] = steps[i];
    if (!atk.alive || !def.alive) { run(i + 1); return; }
    animateStrike(atk, def, () => {
      const res = applyStrike(atk, def);
      if (atk === a) xpA += res.killed ? 36 : res.hit ? 13 : 4;
      queueWait(0.32, () => run(i + 1));
    });
  };
  run(0);
}

function resolveHeal(a, d, done) {
  sfx.heal();
  queueAnim(0.5, null, () => {
    const amount = Math.min(a.heal, d.maxHp - d.hp);
    d.hp += amount;
    floater(d.px, d.py - 48, `+${amount}`, '#7ee787', 26);
    burst(d.px, d.py - 18, '#a8e8b0', 16);
    logLine(`${a.name} mends ${d.name} for ${amount}.`);
    gainXp(a, 16);
    queueWait(0.3, () => done && done());
  });
}

function checkBattleEnd() {
  if (G.screen !== 'battle') return true;
  const map = MAPS[G.mapIndex];
  const partyAlive = G.units.some((u) => u.side === 'player' && u.alive);
  const enemiesAlive = G.units.filter((u) => u.side === 'enemy' && u.alive);
  const bossDead = !G.units.some((u) => u.cls === 'warlord' && u.alive);
  if (!partyAlive) {
    G.screen = 'defeat';
    sfx.defeat();
    announce('Defeat. The banner falls.');
    return true;
  }
  if ((map.objective === 'rout' && enemiesAlive.length === 0) ||
      (map.objective === 'boss' && bossDead)) {
    G.screen = G.mapIndex >= MAPS.length - 1 ? 'campaign' : 'victory';
    sfx.victory();
    announce('Victory!');
    return true;
  }
  return false;
}

// ---------- turn flow ----------
function buildQueue() {
  G.queue = G.units.filter((u) => u.alive)
    .sort((a, b) => b.spd - a.spd || (a.side === b.side ? a.id - b.id : a.side === 'player' ? -1 : 1))
    .map((u) => u.id);
}

function nextTurn() {
  if (checkBattleEnd()) return;
  G.queue = G.queue.filter((id) => G.units.find((u) => u.id === id)?.alive);
  if (G.queue.length === 0) {
    G.round += 1;
    G.stats.rounds = G.round;
    buildQueue();
    logLine(`— Round ${G.round} —`);
  }
  G.activeId = G.queue.shift();
  const unit = active();
  if (!unit) { nextTurn(); return; }
  G.pendingTarget = null;
  G.startPos = { x: unit.x, y: unit.y };
  G.cursor = { x: unit.x, y: unit.y };
  const terr = terrainAt(unit.x, unit.y);
  if (terr.heal > 0 && unit.hp < unit.maxHp) {
    const amount = Math.min(terr.heal, unit.maxHp - unit.hp);
    unit.hp += amount;
    floater(unit.px, unit.py - 48, `+${amount}`, '#a8e8b0', 20);
    logLine(`${unit.name} recovers ${amount} on the ${terr.name.toLowerCase()}.`);
  }
  announce(`${unit.name}'s turn.`);
  if (unit.side === 'player') {
    G.phase = 'move';
    G.reachable = computeReachable(unit);
    G.targets = [];
    sfx.playerTurn();
  } else {
    G.phase = 'anim';
    G.reachable = new Map();
    G.targets = [];
    queueWait(0.45, () => enemyAct(unit));
  }
}

function endActiveTurn() {
  G.pendingTarget = null;
  queueWait(0.18, nextTurn);
}

// ---------- enemy AI ----------
function enemyAct(unit) {
  if (!unit.alive || checkBattleEnd()) { if (G.screen === 'battle') nextTurn(); return; }
  const reach = computeReachable(unit);
  let best = null;
  for (const [k, entry] of reach) {
    const [x, y] = k.split(',').map(Number);
    const terr = terrainAt(x, y);
    const targets = targetsFrom(unit, x, y).filter((t) => t.side === 'player');
    for (const t of targets) {
      const ghost = { ...unit, x, y };
      const f = forecast(ghost, t);
      let score = f.mine.dmg * (f.mine.hit / 100);
      if (f.mine.dmg >= t.hp) score += 45;
      if (f.followUp) score += f.mine.dmg * 0.7;
      if (f.counter) score -= f.counter.dmg * (f.counter.hit / 100) * 0.75;
      score += terr.def * 2 + terr.avoid * 0.05;
      score -= entry.cost * 0.2;
      if (!best || score > best.score) best = { score, x, y, path: entry.path, target: t };
    }
    if (!targets.length) {
      const nearest = Math.min(...G.units.filter((u) => u.side === 'player' && u.alive)
        .map((p) => Math.abs(p.x - x) + Math.abs(p.y - y)));
      const score = -nearest * 3 + terr.def * 1.5 - entry.cost * 0.1;
      if (!best || score > best.score) best = { score, x, y, path: entry.path, target: null };
    }
  }
  if (!best) { endActiveTurn(); return; }
  unit.x = best.x; unit.y = best.y;
  animateMove(unit, best.path, () => {
    if (best.target && best.target.alive) {
      resolveCombat(unit, best.target, endActiveTurn);
    } else {
      logLine(`${unit.name} advances.`);
      endActiveTurn();
    }
  });
}

// ---------- player actions ----------
function playerMoveTo(x, y) {
  const unit = active();
  const entry = G.reachable.get(key(x, y));
  if (!entry) return;
  unit.x = x; unit.y = y;
  G.phase = 'anim';
  animateMove(unit, entry.path, () => {
    G.phase = 'action';
    G.targets = targetsFrom(unit, unit.x, unit.y);
    G.pendingTarget = G.targets[0] || null;
    if (G.targets.length) announce(`${unit.name} can act. Choose a target or wait.`);
  });
}
function playerWait() {
  const unit = active();
  logLine(`${unit.name} waits.`);
  sfx.select();
  endActiveTurn();
}
function playerUndo() {
  const unit = active();
  unit.x = G.startPos.x; unit.y = G.startPos.y;
  unit.px = BX + unit.x * TILE + TILE / 2;
  unit.py = BY + unit.y * TILE + TILE / 2;
  G.phase = 'move';
  G.reachable = computeReachable(unit);
  G.targets = [];
  G.pendingTarget = null;
  sfx.cancel();
}
function playerConfirmTarget() {
  const unit = active();
  const target = G.pendingTarget;
  if (!target) return;
  G.phase = 'anim';
  const done = () => { if (!checkBattleEnd()) endActiveTurn(); };
  if (unit.heal > 0 && target.side === unit.side) resolveHeal(unit, target, done);
  else resolveCombat(unit, target, done);
}

function tileFromPointer(px, py) {
  const x = Math.floor((px - BX) / TILE);
  const y = Math.floor((py - BY) / TILE);
  if (x < 0 || y < 0 || x >= COLS || y >= ROWS) return null;
  return { x, y };
}

let pointer = { x: 0, y: 0 };
function canvasPos(e) {
  const r = canvas.getBoundingClientRect();
  return { x: (e.clientX - r.left) / r.width * W, y: (e.clientY - r.top) / r.height * H };
}
canvas.addEventListener('pointermove', (e) => {
  pointer = canvasPos(e);
  const tile = tileFromPointer(pointer.x, pointer.y);
  G.hover = tile;
  if (tile) G.cursor = tile;
});
canvas.addEventListener('pointerdown', (e) => {
  ensureAudio();
  pointer = canvasPos(e);
  for (const b of G.buttons) {
    if (pointer.x >= b.x && pointer.x <= b.x + b.w && pointer.y >= b.y && pointer.y <= b.y + b.h) {
      b.action();
      return;
    }
  }
  if (G.screen !== 'battle' || G.anims.length) return;
  const unit = active();
  if (!unit || unit.side !== 'player') return;
  const tile = tileFromPointer(pointer.x, pointer.y);
  if (!tile) return;
  G.cursor = tile;
  if (G.phase === 'move') {
    if (G.reachable.has(key(tile.x, tile.y))) { sfx.select(); playerMoveTo(tile.x, tile.y); }
  } else if (G.phase === 'action') {
    const target = G.targets.find((t) => t.x === tile.x && t.y === tile.y);
    if (target) {
      if (G.pendingTarget === target) playerConfirmTarget();
      else { G.pendingTarget = target; sfx.select(); }
    } else if (tile.x === unit.x && tile.y === unit.y) {
      playerWait();
    }
  }
});

window.addEventListener('keydown', (e) => {
  const k = e.key.toLowerCase();
  if (k.startsWith('arrow') || k === ' ') e.preventDefault();
  ensureAudio();
  if (k === 'm') { toggleMute(); return; }
  if (G.screen === 'title' && (k === 'enter' || k === ' ')) { startMap(0); return; }
  if (G.screen === 'victory' && k === 'enter') { advanceMap(); return; }
  if (G.screen === 'defeat' && k === 'enter') { retryMap(); return; }
  if (G.screen === 'campaign' && k === 'enter') { G.screen = 'title'; return; }
  if (G.screen !== 'battle' || G.anims.length) return;
  if (k === 'x') {
    G.showDanger = !G.showDanger;
    sfx.select();
    announce(G.showDanger ? 'Enemy danger zone shown.' : 'Enemy danger zone hidden.');
    return;
  }
  const unit = active();
  if (!unit || unit.side !== 'player') return;
  const dirs = { arrowleft: [-1, 0], arrowright: [1, 0], arrowup: [0, -1], arrowdown: [0, 1], a: [-1, 0], d: [1, 0], w: [0, -1], s: [0, 1] };
  if (dirs[k]) {
    G.cursor = {
      x: clamp(G.cursor.x + dirs[k][0], 0, COLS - 1),
      y: clamp(G.cursor.y + dirs[k][1], 0, ROWS - 1),
    };
    return;
  }
  if (k === 'enter' || k === ' ') {
    if (G.phase === 'move' && G.reachable.has(key(G.cursor.x, G.cursor.y))) playerMoveTo(G.cursor.x, G.cursor.y);
    else if (G.phase === 'action') {
      const target = G.targets.find((t) => t.x === G.cursor.x && t.y === G.cursor.y);
      if (target) { G.pendingTarget = target; playerConfirmTarget(); }
      else if (G.cursor.x === unit.x && G.cursor.y === unit.y) playerWait();
    }
  }
  if (k === 'tab') {
    e.preventDefault();
    if (G.phase === 'action' && G.targets.length) {
      const i = G.targets.indexOf(G.pendingTarget);
      G.pendingTarget = G.targets[(i + 1) % G.targets.length];
      G.cursor = { x: G.pendingTarget.x, y: G.pendingTarget.y };
      sfx.select();
    }
  }
  if (k === 'e' && (G.phase === 'action' || G.phase === 'move')) playerWait();
  if (k === 'escape' && G.phase === 'action') playerUndo();
});

function advanceMap() {
  const carry = snapshotParty().map((p) => ({ ...p, hp: Math.min(p.maxHp, p.hp + Math.ceil(p.maxHp * 0.5)) }));
  startMap(G.mapIndex + 1, carry);
}
function retryMap() {
  // Restore the tallies too, or kills from the failed attempt would inflate
  // the end-screen numbers on every retry.
  if (G.statsSnapshot) G.stats = { ...G.statsSnapshot };
  startMap(G.mapIndex, G.partySnapshot);
}

// ---------- update ----------
function update(dt) {
  G.t += dt;
  for (const u of G.units) if (u.flash > 0) u.flash -= dt;
  for (const f of G.floaters) { f.age += dt; f.y -= 34 * dt; }
  G.floaters = G.floaters.filter((f) => f.age < 1.25);
  for (const p of G.particles) { p.age += dt; p.x += p.vx * dt; p.y += p.vy * dt; p.vy += 260 * dt; }
  G.particles = G.particles.filter((p) => p.age < p.life);
  if (G.anims.length) {
    const anim = G.anims[0];
    anim.age += dt;
    const t = clamp(anim.age / anim.dur, 0, 1);
    if (anim.tick) anim.tick(t);
    if (anim.age >= anim.dur) {
      G.anims.shift();
      if (anim.done) anim.done();
    }
  }
}

// ---------- drawing ----------
function rr(x, y, w, h, r) { ctx.beginPath(); ctx.roundRect(x, y, w, h, r); }
function panel(x, y, w, h, fill = 'rgba(24,19,16,0.92)') {
  rr(x, y, w, h, 14);
  ctx.fillStyle = fill; ctx.fill();
  ctx.strokeStyle = 'rgba(240,199,94,0.5)'; ctx.lineWidth = 2; ctx.stroke();
}
function text(str, x, y, size = 18, colour = '#f3ead8', align = 'left', weight = 600) {
  ctx.font = `${weight} ${size}px Georgia, 'Times New Roman', serif`;
  ctx.textAlign = align; ctx.textBaseline = 'middle';
  ctx.fillStyle = colour;
  ctx.fillText(str, x, y);
}
function button(x, y, w, h, label, action, opts = {}) {
  const hover = pointer.x >= x && pointer.x <= x + w && pointer.y >= y && pointer.y <= y + h;
  rr(x, y, w, h, 10);
  ctx.fillStyle = opts.disabled ? 'rgba(90,84,76,0.9)' : hover ? '#c98a3a' : '#9c6a2e';
  ctx.fill();
  ctx.strokeStyle = 'rgba(255,230,180,0.75)'; ctx.lineWidth = 1.5; ctx.stroke();
  text(label, x + w / 2, y + h / 2 + 1, opts.size || 17, opts.disabled ? '#b8b0a4' : '#fff6e0', 'center', 700);
  if (!opts.disabled) G.buttons.push({ x, y, w, h, action });
}

const TERRAIN_ART = {
  '.': ['#7d9b5a', '#749354'], 'F': ['#5d7d47', '#557244'], 'H': ['#9b8a5e', '#918055'],
  'W': ['#3d7d9e', '#35708f'], '=': ['#8d683f', '#7d5c36'], 'T': ['#8a8578', '#7d786c'],
  'V': ['#a89468', '#9c885e'], 'M': ['#6e6a66', '#625e5a'], 'R': ['#b09a6e', '#a48e64'],
};

function drawTile(x, y) {
  const ch = G.grid[y][x];
  const px = BX + x * TILE; const py = BY + y * TILE;
  ctx.fillStyle = TERRAIN_ART[ch][(x + y) % 2];
  ctx.fillRect(px, py, TILE, TILE);
  ctx.strokeStyle = 'rgba(30,26,18,0.35)';
  ctx.lineWidth = 1;
  ctx.strokeRect(px + 0.5, py + 0.5, TILE - 1, TILE - 1);
  const cx = px + TILE / 2; const cy = py + TILE / 2;
  const seed = (x * 31 + y * 17) % 7;
  if (ch === 'F') {
    for (const [ox, oy, s] of [[-14, 8, 1], [12, 12, 0.85], [0, -8, 1.1]]) {
      ctx.fillStyle = '#4a3520';
      ctx.fillRect(cx + ox - 2.5, cy + oy + 8 * s, 5, 10 * s);
      ctx.fillStyle = '#2f5c33';
      for (let i = 0; i < 3; i++) {
        const w = (22 - i * 5) * s; const yy = cy + oy + 10 * s - i * 11 * s;
        ctx.beginPath();
        ctx.moveTo(cx + ox - w / 2, yy);
        ctx.lineTo(cx + ox + w / 2, yy);
        ctx.lineTo(cx + ox, yy - 17 * s);
        ctx.closePath(); ctx.fill();
      }
    }
  } else if (ch === 'H') {
    ctx.fillStyle = '#7d6c48';
    ctx.beginPath();
    ctx.moveTo(px + 8, py + 50); ctx.lineTo(cx, py + 14); ctx.lineTo(px + 56, py + 50);
    ctx.closePath(); ctx.fill();
    ctx.fillStyle = '#c9b98a';
    ctx.beginPath();
    ctx.moveTo(cx - 9, py + 27); ctx.lineTo(cx, py + 14); ctx.lineTo(cx + 9, py + 27);
    ctx.lineTo(cx + 3, py + 31); ctx.lineTo(cx - 3, py + 28);
    ctx.closePath(); ctx.fill();
  } else if (ch === 'W') {
    ctx.strokeStyle = 'rgba(220,245,255,0.55)';
    ctx.lineWidth = 2.4;
    for (let i = 0; i < 3; i++) {
      const yy = py + 16 + i * 17;
      const off = Math.sin(G.t * 2 + x * 1.7 + i * 2.1) * 5;
      ctx.beginPath();
      ctx.moveTo(px + 8 + off, yy);
      ctx.quadraticCurveTo(px + 22 + off, yy - 5, px + 36 + off, yy);
      ctx.quadraticCurveTo(px + 48 + off, yy + 5, px + 58 + off, yy);
      ctx.stroke();
    }
  } else if (ch === '=') {
    ctx.fillStyle = '#6d4a26';
    for (let i = 0; i < 4; i++) ctx.fillRect(px + 3, py + 6 + i * 15, TILE - 6, 9);
    ctx.fillStyle = '#54381c';
    ctx.fillRect(px + 2, py, 6, TILE); ctx.fillRect(px + TILE - 8, py, 6, TILE);
  } else if (ch === 'T') {
    ctx.fillStyle = '#9a958a';
    ctx.fillRect(px + 9, py + 20, 46, 36);
    ctx.fillStyle = '#7d786c';
    for (let i = 0; i < 4; i++) ctx.fillRect(px + 9 + i * 13, py + 11, 9, 11);
    ctx.fillStyle = '#4a4238';
    ctx.beginPath(); ctx.arc(cx, py + 56, 10, Math.PI, 0); ctx.fill();
    ctx.fillRect(cx - 10, py + 46, 20, 10);
    ctx.fillStyle = '#c7432f';
    ctx.beginPath();
    ctx.moveTo(cx, py + 4); ctx.lineTo(cx + 17, py + 9); ctx.lineTo(cx, py + 15);
    ctx.closePath(); ctx.fill();
    ctx.strokeStyle = '#4a4238'; ctx.lineWidth = 2.4;
    ctx.beginPath(); ctx.moveTo(cx, py + 3); ctx.lineTo(cx, py + 22); ctx.stroke();
  } else if (ch === 'V') {
    ctx.fillStyle = '#e0d0ae';
    ctx.fillRect(px + 14, py + 30, 36, 26);
    ctx.fillStyle = '#a8543a';
    ctx.beginPath();
    ctx.moveTo(px + 9, py + 31); ctx.lineTo(cx, py + 12); ctx.lineTo(px + 55, py + 31);
    ctx.closePath(); ctx.fill();
    ctx.fillStyle = '#5d4023';
    ctx.fillRect(cx - 6, py + 40, 12, 16);
    ctx.fillStyle = '#ffdf8a';
    ctx.fillRect(px + 19, py + 37, 8, 8); ctx.fillRect(px + 38, py + 37, 8, 8);
  } else if (ch === 'M') {
    ctx.fillStyle = '#55504c';
    ctx.beginPath();
    ctx.moveTo(px + 4, py + 56); ctx.lineTo(px + 22, py + 16); ctx.lineTo(px + 38, py + 40);
    ctx.lineTo(px + 47, py + 22); ctx.lineTo(px + 60, py + 56);
    ctx.closePath(); ctx.fill();
    ctx.fillStyle = '#d8d4cc';
    ctx.beginPath();
    ctx.moveTo(px + 16, py + 28); ctx.lineTo(px + 22, py + 16); ctx.lineTo(px + 28, py + 28);
    ctx.lineTo(px + 22, py + 32);
    ctx.closePath(); ctx.fill();
  } else if (ch === 'R') {
    ctx.fillStyle = 'rgba(90,70,44,0.5)';
    ctx.beginPath(); ctx.ellipse(cx - 12 + seed * 3, cy + 10, 7, 3.4, 0.4, 0, Math.PI * 2); ctx.fill();
    ctx.beginPath(); ctx.ellipse(cx + 14 - seed * 2, cy - 12, 6, 3, -0.3, 0, Math.PI * 2); ctx.fill();
  } else {
    ctx.strokeStyle = 'rgba(52,84,40,0.6)';
    ctx.lineWidth = 2;
    for (let i = 0; i < 3; i++) {
      const gx = px + 14 + ((seed * 13 + i * 19) % 36);
      const gy = py + 44 - i * 9;
      ctx.beginPath();
      ctx.moveTo(gx, gy); ctx.lineTo(gx - 3, gy - 8);
      ctx.moveTo(gx + 4, gy); ctx.lineTo(gx + 6, gy - 9);
      ctx.stroke();
    }
  }
}

function drawHighlights() {
  const unit = active();
  if (!unit || unit.side !== 'player' || G.screen !== 'battle') return;
  if (G.showDanger) {
    for (const k of dangerTiles()) {
      const [x, y] = k.split(',').map(Number);
      ctx.fillStyle = 'rgba(255,60,40,0.22)';
      ctx.fillRect(BX + x * TILE + 1, BY + y * TILE + 1, TILE - 2, TILE - 2);
    }
  }
  if (G.phase === 'move') {
    for (const [k] of G.reachable) {
      const [x, y] = k.split(',').map(Number);
      ctx.fillStyle = 'rgba(80,150,255,0.38)';
      ctx.fillRect(BX + x * TILE + 2, BY + y * TILE + 2, TILE - 4, TILE - 4);
      ctx.strokeStyle = 'rgba(160,205,255,0.8)';
      ctx.lineWidth = 1.6;
      ctx.strokeRect(BX + x * TILE + 2.5, BY + y * TILE + 2.5, TILE - 5, TILE - 5);
    }
    // path preview to hovered/cursor tile
    const entry = G.reachable.get(key(G.cursor.x, G.cursor.y));
    if (entry && entry.path.length > 1) {
      ctx.strokeStyle = 'rgba(255,233,168,0.95)';
      ctx.lineWidth = 4;
      ctx.lineCap = 'round';
      ctx.beginPath();
      entry.path.forEach((p, i) => {
        const cx = BX + p.x * TILE + TILE / 2; const cy = BY + p.y * TILE + TILE / 2;
        if (i === 0) ctx.moveTo(cx, cy); else ctx.lineTo(cx, cy);
      });
      ctx.stroke();
      ctx.fillStyle = '#ffe9a8';
      ctx.beginPath();
      ctx.arc(BX + G.cursor.x * TILE + TILE / 2, BY + G.cursor.y * TILE + TILE / 2, 7, 0, Math.PI * 2);
      ctx.fill();
    }
    // attack-range preview from cursor tile
    if (entry) {
      for (const t of targetsFrom(unit, G.cursor.x, G.cursor.y)) {
        ctx.strokeStyle = t.side === 'enemy' ? 'rgba(255,90,70,0.95)' : 'rgba(110,230,140,0.95)';
        ctx.lineWidth = 3;
        ctx.strokeRect(BX + t.x * TILE + 3, BY + t.y * TILE + 3, TILE - 6, TILE - 6);
      }
    }
  }
  if (G.phase === 'action') {
    for (const t of G.targets) {
      const isPending = t === G.pendingTarget;
      ctx.fillStyle = t.side === 'enemy' ? 'rgba(255,70,50,0.34)' : 'rgba(90,220,130,0.34)';
      ctx.fillRect(BX + t.x * TILE + 2, BY + t.y * TILE + 2, TILE - 4, TILE - 4);
      ctx.strokeStyle = isPending ? '#ffdf5e' : (t.side === 'enemy' ? '#ff6b5e' : '#7ee787');
      ctx.lineWidth = isPending ? 4 : 2.4;
      ctx.strokeRect(BX + t.x * TILE + 3, BY + t.y * TILE + 3, TILE - 6, TILE - 6);
    }
  }
  // cursor
  ctx.strokeStyle = 'rgba(255,246,220,0.95)';
  ctx.lineWidth = 2.6;
  const cx = BX + G.cursor.x * TILE; const cy = BY + G.cursor.y * TILE;
  const L = 15;
  ctx.beginPath();
  for (const [ox, oy, dx, dy] of [[2, 2, 1, 1], [TILE - 2, 2, -1, 1], [2, TILE - 2, 1, -1], [TILE - 2, TILE - 2, -1, -1]]) {
    ctx.moveTo(cx + ox + dx * L, cy + oy);
    ctx.lineTo(cx + ox, cy + oy);
    ctx.lineTo(cx + ox, cy + oy + dy * L);
  }
  ctx.stroke();
}

function drawUnit(u) {
  if (!u.alive && u.fade <= 0) return;
  const c = CLASSES[u.cls];
  const bob = u.alive ? Math.sin(G.t * 3 + u.id * 1.7) * 1.6 : 0;
  const x = u.px + u.lungeDir.x * u.lunge;
  const y = u.py + u.lungeDir.y * u.lunge * 0.4 + bob;
  ctx.save();
  ctx.globalAlpha = u.fade;
  // ground shadow + side ring
  ctx.fillStyle = 'rgba(20,16,10,0.35)';
  ctx.beginPath(); ctx.ellipse(u.px, u.py + 24, 21, 7, 0, 0, Math.PI * 2); ctx.fill();
  const isActive = u.id === G.activeId && G.screen === 'battle';
  ctx.strokeStyle = u.side === 'player' ? '#5ea8ff' : '#ff6b5e';
  ctx.lineWidth = isActive ? 4 : 2.4;
  if (isActive) ctx.setLineDash([7, 5]), ctx.lineDashOffset = -G.t * 26;
  ctx.beginPath(); ctx.ellipse(u.px, u.py + 24, 24, 9, 0, 0, Math.PI * 2); ctx.stroke();
  ctx.setLineDash([]);
  // mount for the cavalier
  if (u.cls === 'cavalier') {
    ctx.fillStyle = '#6d4a30';
    ctx.beginPath(); ctx.ellipse(x, y + 12, 25, 12, 0, 0, Math.PI * 2); ctx.fill();
    ctx.beginPath(); ctx.ellipse(x + 24, y + 2, 9, 7, -0.5, 0, Math.PI * 2); ctx.fill();
    ctx.strokeStyle = '#54381f'; ctx.lineWidth = 4.4; ctx.lineCap = 'round';
    for (const lx of [-16, -7, 12, 20]) {
      ctx.beginPath(); ctx.moveTo(x + lx, y + 18); ctx.lineTo(x + lx + (lx > 0 ? 3 : -3), y + 30); ctx.stroke();
    }
    ctx.strokeStyle = '#3d2a16'; ctx.lineWidth = 4;
    ctx.beginPath(); ctx.moveTo(x - 24, y + 8); ctx.quadraticCurveTo(x - 32, y + 18, x - 29, y + 28); ctx.stroke();
  }
  const bodyY = u.cls === 'cavalier' ? y - 8 : y;
  // cloak / body
  const grad = ctx.createLinearGradient(x, bodyY - 26, x, bodyY + 24);
  grad.addColorStop(0, c.colour);
  grad.addColorStop(1, '#241d18');
  ctx.fillStyle = u.flash > 0 ? '#ffffff' : grad;
  ctx.beginPath();
  ctx.moveTo(x - 15, bodyY + 23);
  ctx.quadraticCurveTo(x - 17, bodyY - 12, x - 8, bodyY - 22);
  ctx.lineTo(x + 8, bodyY - 22);
  ctx.quadraticCurveTo(x + 17, bodyY - 12, x + 15, bodyY + 23);
  ctx.quadraticCurveTo(x, bodyY + 17, x - 15, bodyY + 23);
  ctx.closePath(); ctx.fill();
  ctx.strokeStyle = c.trim; ctx.lineWidth = 2;
  ctx.beginPath(); ctx.moveTo(x - 13, bodyY + 20); ctx.quadraticCurveTo(x, bodyY + 14, x + 13, bodyY + 20); ctx.stroke();
  // belt + glyph
  ctx.fillStyle = c.trim;
  ctx.fillRect(x - 12, bodyY + 2, 24, 4);
  text(c.glyph, x, bodyY - 9, 17, c.trim, 'center', 800);
  // head + headgear by class
  ctx.fillStyle = u.flash > 0 ? '#fff' : '#eec39c';
  ctx.beginPath(); ctx.arc(x, bodyY - 30, 10.5, 0, Math.PI * 2); ctx.fill();
  ctx.fillStyle = '#2a2118';
  ctx.beginPath(); ctx.arc(x + 3.6, bodyY - 30, 1.7, 0, Math.PI * 2); ctx.fill();
  if (u.cls === 'knight' || u.cls === 'spearman') {
    ctx.fillStyle = '#9aa4ae';
    ctx.beginPath(); ctx.arc(x, bodyY - 33, 11.5, Math.PI, 0); ctx.fill();
    ctx.fillRect(x - 11.5, bodyY - 34, 23, 4);
    ctx.fillStyle = u.side === 'player' ? '#5ea8ff' : '#ff6b5e';
    ctx.beginPath(); ctx.ellipse(x - 2, bodyY - 47, 4, 8, 0.5, 0, Math.PI * 2); ctx.fill();
  } else if (u.cls === 'mage' || u.cls === 'acolyte') {
    ctx.fillStyle = c.colour;
    ctx.beginPath();
    ctx.moveTo(x - 14, bodyY - 36); ctx.lineTo(x + 3, bodyY - 58); ctx.lineTo(x + 13, bodyY - 36);
    ctx.closePath(); ctx.fill();
    ctx.beginPath(); ctx.ellipse(x, bodyY - 36, 15, 4.4, 0, 0, Math.PI * 2); ctx.fill();
  } else if (u.cls === 'cleric') {
    ctx.strokeStyle = '#f0c75e'; ctx.lineWidth = 2.6;
    ctx.beginPath(); ctx.ellipse(x, bodyY - 46, 9, 3.6, 0, 0, Math.PI * 2); ctx.stroke();
  } else if (u.cls === 'rogue') {
    ctx.fillStyle = '#2c3644';
    ctx.beginPath(); ctx.arc(x, bodyY - 32, 12, Math.PI * 0.95, Math.PI * 2.05); ctx.fill();
    ctx.fillRect(x - 12, bodyY - 33, 24, 5);
  } else if (u.cls === 'warlord') {
    ctx.fillStyle = '#3a3540';
    ctx.beginPath(); ctx.arc(x, bodyY - 33, 12, Math.PI, 0); ctx.fill();
    ctx.strokeStyle = '#f0c75e'; ctx.lineWidth = 3.4; ctx.lineCap = 'round';
    for (const s of [-1, 1]) {
      ctx.beginPath();
      ctx.moveTo(x + s * 11, bodyY - 38);
      ctx.quadraticCurveTo(x + s * 20, bodyY - 46, x + s * 17, bodyY - 54);
      ctx.stroke();
    }
  } else {
    ctx.fillStyle = c.colour;
    ctx.beginPath(); ctx.arc(x, bodyY - 34, 11, Math.PI, 0); ctx.fill();
  }
  // weapon in hand
  drawWeapon(u, x + 17, bodyY - 6);
  // boss crown marker / level
  if (u.cls === 'warlord') text('♜ BOSS', x, y - 72, 14, '#f0c75e', 'center', 900);
  ctx.restore();
  // HP bar
  if (u.alive) {
    const bw = 46;
    rr(u.px - bw / 2, u.py + 30, bw, 8, 4);
    ctx.fillStyle = 'rgba(16,12,8,0.8)'; ctx.fill();
    const frac = u.hp / u.maxHp;
    rr(u.px - bw / 2 + 1, u.py + 31, Math.max(6, (bw - 2) * frac), 6, 3);
    ctx.fillStyle = frac > 0.5 ? '#6fce62' : frac > 0.25 ? '#f0c75e' : '#ff6b5e';
    ctx.fill();
    text(`${u.hp}`, u.px + bw / 2 + 11, u.py + 34, 13.5, '#ffffff', 'left', 800);
  }
}

function drawWeapon(u, x, y) {
  ctx.save();
  ctx.translate(x, y);
  ctx.lineCap = 'round';
  if (u.weapon === 'sword') {
    ctx.strokeStyle = '#d8e4f2'; ctx.lineWidth = 3.6;
    ctx.beginPath(); ctx.moveTo(0, 8); ctx.lineTo(9, -17); ctx.stroke();
    ctx.strokeStyle = '#c9a86a'; ctx.lineWidth = 3;
    ctx.beginPath(); ctx.moveTo(-4, 3); ctx.lineTo(5, 8); ctx.stroke();
  } else if (u.weapon === 'lance') {
    ctx.strokeStyle = '#8d683f'; ctx.lineWidth = 3.4;
    ctx.beginPath(); ctx.moveTo(-5, 14); ctx.lineTo(11, -24); ctx.stroke();
    ctx.fillStyle = '#d8e4f2';
    ctx.beginPath(); ctx.moveTo(11, -30); ctx.lineTo(15, -20); ctx.lineTo(8, -21); ctx.closePath(); ctx.fill();
    ctx.fillStyle = u.side === 'player' ? '#5ea8ff' : '#ff6b5e';
    ctx.beginPath(); ctx.moveTo(9, -20); ctx.lineTo(20, -16); ctx.lineTo(8, -12); ctx.closePath(); ctx.fill();
  } else if (u.weapon === 'axe') {
    ctx.strokeStyle = '#8d683f'; ctx.lineWidth = 3.6;
    ctx.beginPath(); ctx.moveTo(-3, 12); ctx.lineTo(7, -16); ctx.stroke();
    ctx.fillStyle = '#b8c4d4';
    ctx.beginPath();
    ctx.moveTo(7, -18); ctx.quadraticCurveTo(20, -14, 18, -2);
    ctx.quadraticCurveTo(11, -6, 6, -5);
    ctx.closePath(); ctx.fill();
  } else if (u.weapon === 'bow') {
    ctx.strokeStyle = '#7d5527'; ctx.lineWidth = 3.2;
    ctx.beginPath(); ctx.arc(-4, -4, 19, -1.25, 1.25); ctx.stroke();
    ctx.strokeStyle = 'rgba(243,234,216,0.85)'; ctx.lineWidth = 1.4;
    const top = { x: -4 + Math.cos(-1.25) * 19, y: -4 + Math.sin(-1.25) * 19 };
    const bot = { x: -4 + Math.cos(1.25) * 19, y: -4 + Math.sin(1.25) * 19 };
    ctx.beginPath(); ctx.moveTo(top.x, top.y); ctx.lineTo(bot.x, bot.y); ctx.stroke();
  } else if (u.weapon === 'tome') {
    ctx.fillStyle = '#7d2e3a';
    rr(-3, -8, 15, 19, 2); ctx.fill();
    ctx.fillStyle = '#f3ead8';
    ctx.fillRect(0, -5, 9, 13);
    ctx.fillStyle = '#f0c75e';
    text('✦', 4.5, 1.5, 11, '#c98a3a', 'center', 800);
  } else if (u.weapon === 'staff') {
    ctx.strokeStyle = '#c9a86a'; ctx.lineWidth = 3.4;
    ctx.beginPath(); ctx.moveTo(-2, 14); ctx.lineTo(6, -20); ctx.stroke();
    ctx.fillStyle = '#a8e8b0';
    ctx.beginPath(); ctx.arc(7, -24, 6, 0, Math.PI * 2); ctx.fill();
    ctx.strokeStyle = 'rgba(168,232,176,0.7)'; ctx.lineWidth = 2;
    ctx.beginPath(); ctx.arc(7, -24, 10 + Math.sin(G.t * 4) * 2, 0, Math.PI * 2); ctx.stroke();
  }
  ctx.restore();
}

function drawBoard() {
  // backdrop + frame
  ctx.fillStyle = '#241c14';
  ctx.fillRect(0, 0, W, H);
  ctx.fillStyle = '#171310';
  ctx.fillRect(BX - 10, BY - 10, COLS * TILE + 20, ROWS * TILE + 20);
  ctx.strokeStyle = 'rgba(240,199,94,0.55)';
  ctx.lineWidth = 2.4;
  ctx.strokeRect(BX - 10, BY - 10, COLS * TILE + 20, ROWS * TILE + 20);
  for (let y = 0; y < ROWS; y++) for (let x = 0; x < COLS; x++) drawTile(x, y);
  drawHighlights();
  const sorted = [...G.units].sort((a, b) => a.py - b.py);
  for (const u of sorted) drawUnit(u);
  if (G.projectile) {
    const p = G.projectile;
    if (p.weapon === 'bow') {
      ctx.strokeStyle = '#f3ead8'; ctx.lineWidth = 3; ctx.lineCap = 'round';
      ctx.beginPath(); ctx.moveTo(p.x - 11, p.y + 4); ctx.lineTo(p.x + 11, p.y - 4); ctx.stroke();
      ctx.fillStyle = '#ff6b5e';
      ctx.beginPath(); ctx.moveTo(p.x - 11, p.y + 4); ctx.lineTo(p.x - 17, p.y); ctx.lineTo(p.x - 15, p.y + 9); ctx.closePath(); ctx.fill();
    } else {
      const glow = ctx.createRadialGradient(p.x, p.y, 1, p.x, p.y, 22);
      glow.addColorStop(0, '#ffe9a8');
      glow.addColorStop(0.4, '#ff8a5e');
      glow.addColorStop(1, 'rgba(255,110,70,0)');
      ctx.fillStyle = glow;
      ctx.beginPath(); ctx.arc(p.x, p.y, 22, 0, Math.PI * 2); ctx.fill();
    }
  }
  for (const p of G.particles) {
    ctx.globalAlpha = clamp(1 - p.age / p.life, 0, 1);
    ctx.fillStyle = p.colour;
    ctx.beginPath(); ctx.arc(p.x, p.y, p.r, 0, Math.PI * 2); ctx.fill();
  }
  ctx.globalAlpha = 1;
  for (const f of G.floaters) {
    ctx.globalAlpha = clamp(1.25 - f.age, 0, 1);
    ctx.font = `900 ${f.size}px Georgia, serif`;
    ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
    ctx.lineWidth = 5; ctx.strokeStyle = 'rgba(20,14,8,0.9)';
    ctx.strokeText(f.text, f.x, f.y);
    ctx.fillStyle = f.colour;
    ctx.fillText(f.text, f.x, f.y);
  }
  ctx.globalAlpha = 1;
}

function unitCard(u, x, y, w) {
  const c = CLASSES[u.cls];
  rr(x, y, w, 118, 12);
  ctx.fillStyle = u.side === 'player' ? 'rgba(38,58,88,0.95)' : 'rgba(88,40,34,0.95)';
  ctx.fill();
  ctx.strokeStyle = c.trim; ctx.lineWidth = 1.8; ctx.stroke();
  // mini portrait
  ctx.fillStyle = c.colour;
  ctx.beginPath(); ctx.arc(x + 36, y + 40, 24, 0, Math.PI * 2); ctx.fill();
  ctx.strokeStyle = c.trim; ctx.stroke();
  text(c.glyph, x + 36, y + 41, 26, c.trim, 'center', 800);
  text(u.name, x + 70, y + 26, 21, '#fdf6e3', 'left', 800);
  text(`${c.name} · Lv ${u.level}${u.side === 'player' ? ` · XP ${u.xp}` : ''} · ${u.weapon}`, x + 70, y + 50, 15.5, 'rgba(243,234,216,0.9)');
  // hp bar
  rr(x + 70, y + 62, w - 88, 13, 6);
  ctx.fillStyle = 'rgba(0,0,0,0.55)'; ctx.fill();
  const frac = clamp(u.hp / u.maxHp, 0, 1);
  rr(x + 71, y + 63, Math.max(8, (w - 90) * frac), 11, 5);
  ctx.fillStyle = frac > 0.5 ? '#6fce62' : frac > 0.25 ? '#f0c75e' : '#ff6b5e';
  ctx.fill();
  text(`HP ${u.hp}/${u.maxHp}`, x + 70, y + 90, 15.5, '#fdf6e3', 'left', 700);
  text(`Atk ${u.atk}  Def ${u.def}  Res ${u.res}  Spd ${u.spd}  Move ${u.move}  Rng ${u.range[0]}-${u.range[1]}`,
    x + 16, y + 108 - 2, 14.5, 'rgba(243,234,216,0.92)');
}

function drawPanel() {
  const map = MAPS[G.mapIndex];
  const x = PANEL_X; const w = W - PANEL_X - 18;
  panel(x, 74, w, 588);
  text(map.name, x + w / 2, 100, 21, '#ffe9a8', 'center', 900);
  text(`Round ${G.round} · ${map.objectiveText}`, x + w / 2, 126, 15.5, '#f3ead8', 'center');
  const foes = G.units.filter((u) => u.side === 'enemy' && u.alive).length;
  const party = G.units.filter((u) => u.side === 'player' && u.alive).length;
  text(`Banner ${party} standing · Foes ${foes} remaining`, x + w / 2, 148, 14.5, 'rgba(243,234,216,0.85)', 'center');

  // turn order queue
  text('TURN ORDER', x + 18, 178, 14, '#f0c75e', 'left', 900);
  const order = [G.activeId, ...G.queue].filter((id) => id != null)
    .map((id) => G.units.find((u) => u.id === id)).filter((u) => u && u.alive).slice(0, 9);
  order.forEach((u, i) => {
    const cx = x + 30 + i * 47; const cy = 208;
    const c = CLASSES[u.cls];
    ctx.fillStyle = c.colour;
    ctx.beginPath(); ctx.arc(cx, cy, i === 0 ? 21 : 17, 0, Math.PI * 2); ctx.fill();
    ctx.strokeStyle = i === 0 ? '#ffdf5e' : (u.side === 'player' ? '#5ea8ff' : '#ff6b5e');
    ctx.lineWidth = i === 0 ? 3.6 : 2.2;
    ctx.stroke();
    text(c.glyph, cx, cy + 1, i === 0 ? 21 : 17, c.trim, 'center', 800);
    if (i === 0) text('NOW', cx, cy + 32, 11.5, '#ffdf5e', 'center', 900);
    else text(u.name.split(' ').pop().slice(0, 6), cx, cy + 30, 10.5, 'rgba(243,234,216,0.85)', 'center');
    if (i < order.length - 1) text('›', cx + 23.5, cy, 17, 'rgba(243,234,216,0.6)', 'center');
  });

  const unit = active();
  let y = 256;
  if (unit) {
    unitCard(unit, x + 16, y, w - 32);
    y += 130;
  }
  // forecast / context box
  const hoverUnit = G.hover ? unitAt(G.hover.x, G.hover.y) : null;
  if (unit && unit.side === 'player' && G.phase === 'action' && G.pendingTarget) {
    const t = G.pendingTarget;
    if (unit.heal > 0 && t.side === unit.side) {
      panel(x + 16, y, w - 32, 104, 'rgba(34,64,42,0.95)');
      text(`Mend ${t.name}`, x + w / 2, y + 26, 19, '#a8e8b0', 'center', 800);
      text(`Restores up to ${unit.heal} HP (${t.hp} → ${Math.min(t.maxHp, t.hp + unit.heal)})`,
        x + w / 2, y + 54, 16, '#f3ead8', 'center');
      button(x + 36, y + 70, 150, 30, 'Confirm heal', () => playerConfirmTarget(), { size: 15 });
      button(x + w - 186, y + 70, 150, 30, 'Wait instead', () => playerWait(), { size: 15 });
    } else {
      const f = forecast(unit, t);
      panel(x + 16, y, w - 32, 142, 'rgba(64,36,30,0.95)');
      text(`${unit.name} → ${t.name}`, x + w / 2, y + 22, 18.5, '#ffe9a8', 'center', 800);
      const triText = f.mine.tri > 0 ? 'triangle advantage!' : f.mine.tri < 0 ? 'triangle disadvantage' : 'even weapons';
      const lethal = f.mine.dmg * (f.followUp ? 2 : 1) >= t.hp;
      const fatalCounter = f.counter && f.counter.dmg * (f.counterFollow ? 2 : 1) >= unit.hp;
      text(`Damage ${f.mine.dmg}${f.followUp ? ' ×2' : ''} · Hit ${f.mine.hit}% · Crit ${f.mine.crit}%${lethal ? ' · LETHAL!' : ''}`,
        x + w / 2, y + 48, 16.5, lethal ? '#ffdf5e' : '#fdf6e3', 'center', 700);
      text(f.counter
        ? `Counter: ${f.counter.dmg}${f.counterFollow ? ' ×2' : ''} dmg · ${f.counter.hit}% hit${fatalCounter ? ' · COULD KILL YOU!' : ''}`
        : 'No counter — out of their reach',
        x + w / 2, y + 72, 15.5, fatalCounter ? '#ff8a7a' : f.counter ? '#ffb0a0' : '#a8e8b0', 'center');
      text(triText, x + w / 2, y + 94, 14, 'rgba(243,234,216,0.85)', 'center');
      button(x + 36, y + 106, 150, 30, '⚔ Attack!', () => playerConfirmTarget(), { size: 15 });
      button(x + w - 186, y + 106, 150, 30, 'Wait instead', () => playerWait(), { size: 15 });
    }
    y += 154;
  } else if (unit && unit.side === 'player' && G.phase === 'move') {
    panel(x + 16, y, w - 32, 76, 'rgba(34,48,70,0.95)');
    text(`${unit.name} to move`, x + w / 2, y + 24, 18, '#a8cdf5', 'center', 800);
    text('Blue: move range · X: enemy danger zone', x + w / 2, y + 48, 14.5, '#f3ead8', 'center');
    text('Hover shows path + strikes · E: wait here', x + w / 2, y + 66, 14.5, '#f3ead8', 'center');
    y += 88;
  } else if (hoverUnit && hoverUnit !== unit) {
    unitCard(hoverUnit, x + 16, y, w - 32);
    y += 130;
  } else if (unit && unit.side === 'enemy') {
    panel(x + 16, y, w - 32, 60, 'rgba(70,34,30,0.95)');
    text(`Enemy turn — ${unit.name} acts…`, x + w / 2, y + 30, 17, '#ffb0a0', 'center', 800);
    y += 72;
  }
  if (unit && unit.side === 'player' && G.phase === 'action' && !G.pendingTarget) {
    button(x + 36, y, 170, 38, 'Wait (E)', () => playerWait(), { size: 16 });
    button(x + w - 206, y, 170, 38, 'Undo move (Esc)', () => playerUndo(), { size: 15 });
    y += 50;
  } else if (unit && unit.side === 'player' && G.phase === 'action') {
    button(x + w - 186, y - 4, 150, 30, 'Undo move', () => playerUndo(), { size: 14 });
    y += 36;
  }
  // terrain of cursor tile
  if (G.hover) {
    const terr = terrainAt(G.hover.x, G.hover.y);
    text(`${terr.name}${terr.def ? ` · Def+${terr.def}` : ''}${terr.avoid ? ` · Avoid+${terr.avoid}` : ''}${terr.heal ? ` · heals ${terr.heal}` : ''}${terr.rangeBonus ? ' · bow/tome range+1' : ''}`,
      x + w / 2, 548, 14.5, 'rgba(243,234,216,0.9)', 'center');
  }
  // battle log
  text('BATTLE LOG', x + 18, 572, 13, '#f0c75e', 'left', 900);
  G.log.slice(-4).forEach((line, i) => {
    text(line.length > 52 ? `${line.slice(0, 52)}…` : line, x + 18, 592 + i * 17, 13.5, 'rgba(243,234,216,0.88)');
  });
}

function drawTopBar() {
  panel(14, 10, 1252, 54, 'rgba(24,19,16,0.94)');
  text('⚑ ASHEN BANNER', 34, 38, 24, '#ffe9a8', 'left', 900);
  text('sword > axe > lance > sword · forest/hill/fort defend · forts & villages heal',
    330, 38, 15.5, 'rgba(243,234,216,0.9)');
  button(1050, 20, 96, 34, 'Restart', () => retryMap(), { size: 15 });
  button(1156, 20, 96, 34, 'Mute (M)', () => toggleMute(), { size: 15 });
}

function drawTitle() {
  ctx.fillStyle = 'rgba(14,10,8,0.58)';
  ctx.fillRect(0, 0, W, H);
  text('⚑ ASHEN BANNER ⚑', W / 2, 104, 68, '#ffe9a8', 'center', 900);
  text('tactics of the Cinder Vale — three maps, six banner-bearers, one warlord', W / 2, 152, 21, '#f3ead8', 'center');
  panel(300, 186, 680, 288);
  const lines = [
    ['Turn order', 'units act by speed, fastest first — watch the queue'],
    ['Move', 'click a blue tile; the path and strikes preview live'],
    ['Attack', 'click a red foe, read the forecast, click again'],
    ['Terrain', 'forest & fort defend, hills extend bows, forts heal'],
    ['Triangle', 'sword > axe > lance > sword — pick your duels'],
    ['Cleric', 'Sister Lio mends wounds instead of dealing them'],
  ];
  lines.forEach(([a, b], i) => {
    text(a, 348, 226 + i * 38, 19, '#f0c75e', 'left', 800);
    text(b, 486, 226 + i * 38, 18.5, '#f3ead8');
  });
  text('Ser Branna · Tomas · Wren · Old Fenwick · Sister Lio · Pell', W / 2, 512, 18, '#a8cdf5', 'center', 700);
  button(500, 540, 280, 56, '▶  Raise the banner', () => { ensureAudio(); startMap(0); }, { size: 22 });
  text('mouse or arrows + Enter · Tab cycles targets · X danger zone · E wait · Esc undo · M mute', W / 2, 632, 16, 'rgba(243,234,216,0.9)', 'center');
}

function drawEndScreen() {
  ctx.fillStyle = 'rgba(14,10,8,0.6)';
  ctx.fillRect(0, 0, W, H);
  panel(360, 150, 560, 420);
  const map = MAPS[G.mapIndex];
  if (G.screen === 'victory') {
    text('⚑ VICTORY ⚑', W / 2, 212, 46, '#ffe9a8', 'center', 900);
    text(`${map.name} is yours. The banner flies again.`, W / 2, 256, 18, '#f3ead8', 'center');
  } else if (G.screen === 'campaign') {
    text('👑 THE VALE IS FREE', W / 2, 212, 42, '#ffe9a8', 'center', 900);
    text('Brakka has fallen. Banners rise over every village', W / 2, 256, 18, '#f3ead8', 'center');
    text('from the Cinder Ford to Bannerfall Keep.', W / 2, 282, 18, '#f3ead8', 'center');
  } else {
    text('✝ DEFEAT', W / 2, 212, 46, '#ffb0a0', 'center', 900);
    text('The banner falls in the ash… but songs remember.', W / 2, 256, 18, '#f3ead8', 'center');
  }
  const standing = G.units.filter((u) => u.side === 'player' && u.alive);
  const rows = [
    ['Rounds fought', `${G.round}`],
    ['Foes defeated', `${G.stats.kills}`],
    ['Banner-bearers standing', `${standing.length} / ${PARTY.length}`],
    ['Highest level', `${Math.max(1, ...G.units.filter((u) => u.side === 'player').map((u) => u.level))}`],
  ];
  rows.forEach(([a, b], i) => {
    text(a, 450, 330 + i * 40, 20, '#f3ead8');
    text(b, 830, 330 + i * 40, 20, '#ffdf5e', 'right', 800);
  });
  if (G.screen === 'victory') {
    text(`Next: ${MAPS[G.mapIndex + 1].name} — the party rests and recovers half its wounds.`,
      W / 2, 506, 15.5, 'rgba(243,234,216,0.9)', 'center');
    button(500, 528, 280, 50, `▶  ${MAPS[G.mapIndex + 1].name.split('—')[1].trim()}`, () => advanceMap(), { size: 19 });
  } else if (G.screen === 'campaign') {
    button(500, 528, 280, 50, '↻  New campaign', () => { G.stats = { kills: 0, losses: 0, rounds: 0 }; startMap(0); }, { size: 19 });
  } else {
    button(500, 528, 280, 50, '↻  Retry this map', () => retryMap(), { size: 19 });
  }
}

function render() {
  G.buttons = [];
  drawBoard();
  drawTopBar();
  if (G.screen === 'battle') drawPanel();
  if (G.screen === 'title') drawTitle();
  if (['victory', 'defeat', 'campaign'].includes(G.screen)) { drawPanel(); drawEndScreen(); }
  const scale = Math.min(innerWidth / W, innerHeight / H);
  canvas.style.width = `${W * scale}px`;
  canvas.style.height = `${H * scale}px`;
  canvas.style.left = `${(innerWidth - W * scale) / 2}px`;
  canvas.style.top = `${(innerHeight - H * scale) / 2}px`;
}

// ---------- screenshot scenes (?shot=title|play|combat|victory) ----------
// Each scene stages a real mid-battle state through the same structures the
// rules use, so the frame is what playing actually looks like.
function loadBackdrop() {
  const map = MAPS[0];
  G.grid = map.grid.map((row) => row.split(''));
  G.units = [];
  PARTY.forEach((p, i) => G.units.push(makeUnit(p.name, p.cls, 'player', map.deploy[i][0], map.deploy[i][1])));
  for (const [cls, name, x, y] of map.enemies) G.units.push(makeUnit(name, cls, 'enemy', x, y));
  buildQueue();
  G.activeId = G.queue[0];
}

function stageShot(name) {
  loadBackdrop();
  if (name === 'title') { G.screen = 'title'; G.t = 8; return; }
  // Mid-battle on map 1: the party has crossed to the ford and Wren the
  // archer is about to loose at a raider, forecast open.
  G.screen = 'battle';
  G.round = 3;
  const place = (unitName, x, y, hp) => {
    const u = G.units.find((v) => v.name === unitName);
    u.x = x; u.y = y;
    u.px = BX + x * TILE + TILE / 2;
    u.py = BY + y * TILE + TILE / 2;
    if (hp) u.hp = hp;
    return u;
  };
  place('Ser Branna', 6, 3, 26);
  place('Tomas', 5, 5, 27);
  const wren = place('Wren', 5, 2, 21);
  place('Old Fenwick', 4, 4, 17);
  place('Sister Lio', 4, 6, 20);
  place('Pell', 6, 5, 19);
  const raiders = G.units.filter((u) => u.side === 'enemy');
  const spots = [[8, 3, 28], [9, 4, 18], [8, 2, 14], [9, 6, 22], [10, 4, 18], [8, 5, 26]];
  raiders.forEach((u, i) => { u.x = spots[i][0]; u.y = spots[i][1]; u.hp = spots[i][2]; u.px = BX + u.x * TILE + TILE / 2; u.py = BY + u.y * TILE + TILE / 2; });
  wren.level = 2; wren.xp = 45;
  G.queue = G.units.filter((u) => u.alive && u.id !== wren.id)
    .sort((a, b) => b.spd - a.spd).map((u) => u.id);
  G.activeId = wren.id;
  G.startPos = { x: wren.x, y: wren.y };
  G.cursor = { x: 8, y: 2 };
  G.hover = { x: 8, y: 2 };
  G.log = [
    'Ser Branna hits Raider for 8.',
    'Pell hits Raider for 11 (critical!).',
    'Sister Lio mends Pell for 12.',
    "Wren's turn.",
  ];
  if (name === 'play') {
    G.phase = 'action';
    G.targets = targetsFrom(wren, wren.x, wren.y);
    G.pendingTarget = G.targets.find((t) => t.x === 8 && t.y === 2) || G.targets[0];
  } else if (name === 'move') {
    G.phase = 'move';
    G.reachable = computeReachable(wren);
    G.cursor = { x: 6, y: 2 };
    G.hover = { x: 6, y: 2 };
  } else if (name === 'victory') {
    G.screen = 'victory';
    G.phase = 'action';
    G.stats.kills = 6;
    raiders.forEach((u) => { u.alive = false; u.fade = 0; });
  }
}

window.__game = G;
window.__test = { startMap, active, computeReachable, targetsFrom, forecast };
const shot = params.get('shot');
if (shot) stageShot(shot);
else loadBackdrop();

let lastTs = performance.now();
function frame(ts) {
  const dt = clamp((ts - lastTs) / 1000, 0, 0.05);
  lastTs = ts;
  if (!shot) update(dt);
  else G.t += dt;
  render();
  requestAnimationFrame(frame);
}
requestAnimationFrame(frame);
