// Cinder Oath — a turn-based tactics game for six oathbound heroes.
// Engine, renderer and input in one module; data.js holds the world, audio.js the sound.
// Rules in brief: click a hero, blue tiles are where they can walk, red tiles are who
// they can strike after walking. Weapon triangle: sword > axe > lance > sword.
// Forest and hill grant avoid and defence; a shrine heals. Rout every foe to advance.

import { TERRAIN, TRIANGLE, WEAPONS, CLASSES, HEROES, MAPS } from './data.js';
import { sfx, unlockAudio, toggleMute } from './audio.js';

const COLS = 14;
const ROWS = 10;
const TILE = 56;
const BOARD_W = COLS * TILE;          // 784
const BOARD_H = ROWS * TILE;          // 560
const PANEL_W = 296;
const VIEW_W = BOARD_W + PANEL_W;     // 1080
const VIEW_H = BOARD_H + 64;          // 624, top strip carries the turn order

const canvas = document.getElementById('game');
const ctx = canvas.getContext('2d');
const statusEl = document.getElementById('status');

// ---- deterministic RNG (seeded so ?seed= replays the same battle) ----
const params = new URLSearchParams(location.search);
let rngState = (parseInt(params.get('seed') || '20261214', 10) >>> 0) || 1;
function rand() {
  rngState ^= rngState << 13; rngState >>>= 0;
  rngState ^= rngState >> 17;
  rngState ^= rngState << 5; rngState >>>= 0;
  return rngState / 4294967296;
}
const roll100 = () => Math.floor(rand() * 100);

// ---- game state ----
const G = {
  screen: 'title',        // title | intro | battle | victory | defeat | ending
  mapIndex: 0,
  grid: [],
  units: [],
  round: 1,
  phase: 'player',        // player | enemy | anim
  selected: null,         // unit being ordered
  reach: new Map(),       // "x,y" -> movement cost left, for the selected unit
  paths: new Map(),       // "x,y" -> previous "x,y" for path drawing
  hover: null,            // {x, y} tile under the cursor
  forecast: null,         // {attacker, defender, from} while choosing a target
  log: [],
  floaters: [],           // damage numbers rising off the board
  anim: null,             // {kind, ...} running animation
  queue: [],              // pending enemy actions
  kills: 0,
  losses: 0,
  banner: null,           // {text, until} big centre announcement
  cursor: { x: 1, y: 4 }, // keyboard cursor tile
  muted: false,
  shotMode: params.get('shot') || '',
};

const key = (x, y) => x + ',' + y;
const inBoard = (x, y) => x >= 0 && y >= 0 && x < COLS && y < ROWS;
const tileAt = (x, y) => TERRAIN[G.grid[y][x]];
const unitAt = (x, y) => G.units.find(u => u.hp > 0 && u.x === x && u.y === y) || null;
const dist = (a, b) => Math.abs(a.x - b.x) + Math.abs(a.y - b.y);
const heroesAlive = () => G.units.filter(u => u.side === 'hero' && u.hp > 0);
const foesAlive = () => G.units.filter(u => u.side === 'foe' && u.hp > 0);

function logLine(text) {
  G.log.unshift(text);
  if (G.log.length > 7) G.log.pop();
  statusEl.textContent = text;
}

function makeUnit(spec, side, x, y) {
  const cls = CLASSES[spec.cls];
  return {
    id: spec.id || spec.cls + '-' + x + '-' + y,
    name: spec.name || cls.name,
    cls: spec.cls, side, x, y,
    hp: cls.hp, maxHp: cls.hp,
    atk: cls.atk, def: cls.def, res: cls.res, spd: cls.spd, skl: cls.skl, mov: cls.mov,
    weapon: WEAPONS[cls.weapon],
    acted: false, moved: false,
    px: x * TILE, py: y * TILE,       // pixel position for slide animation
    flash: 0, shake: 0,
  };
}

function loadMap(index) {
  const map = MAPS[index];
  G.mapIndex = index;
  G.grid = map.rows.map(r => r.split(''));
  G.units = [];
  HEROES.forEach((h, i) => {
    const [x, y] = map.heroes[i];
    G.units.push(makeUnit(h, 'hero', x, y));
  });
  map.foes.forEach(f => G.units.push(makeUnit(f, 'foe', f.at[0], f.at[1])));
  G.round = 1;
  G.phase = 'player';
  G.selected = null;
  G.forecast = null;
  G.floaters = [];
  G.anim = null;
  G.queue = [];
  G.log = [];
  logLine(map.name + ' — your move. Click a hero.');
  showBanner('ROUND 1 — YOUR TURN');
}

function showBanner(text) {
  G.banner = { text, until: performance.now() + 1400 };
}

// ---- movement: Dijkstra over terrain costs; foes block, allies can be passed ----
function computeReach(unit) {
  const reach = new Map();
  const paths = new Map();
  const start = key(unit.x, unit.y);
  reach.set(start, unit.mov);
  const frontier = [{ x: unit.x, y: unit.y, left: unit.mov }];
  while (frontier.length) {
    frontier.sort((a, b) => b.left - a.left);
    const cur = frontier.shift();
    if (cur.left < (reach.get(key(cur.x, cur.y)) ?? -1)) continue;
    for (const [dx, dy] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) {
      const nx = cur.x + dx, ny = cur.y + dy;
      if (!inBoard(nx, ny)) continue;
      const cost = tileAt(nx, ny).cost;
      if (cost > unit.mov) continue;
      const occupant = unitAt(nx, ny);
      if (occupant && occupant.side !== unit.side) continue;   // cannot pass a foe
      const left = cur.left - cost;
      if (left < 0) continue;
      const k = key(nx, ny);
      if (left > (reach.get(k) ?? -1)) {
        reach.set(k, left);
        paths.set(k, key(cur.x, cur.y));
        frontier.push({ x: nx, y: ny, left });
      }
    }
  }
  // Tiles occupied by anyone else are pass-through only, never a stopping tile.
  for (const k of [...reach.keys()]) {
    const [x, y] = k.split(',').map(Number);
    const occupant = unitAt(x, y);
    if (occupant && occupant !== unit) reach.delete(k);
  }
  return { reach, paths };
}

function pathTo(paths, x, y) {
  const path = [];
  let k = key(x, y);
  while (k) {
    const [px, py] = k.split(',').map(Number);
    path.unshift({ x: px, y: py });
    k = paths.get(k);
  }
  return path;
}

// Weapon range from a tile, hill grants +1 max range to bows and tomes.
function rangeBand(unit, x, y) {
  const [lo, hi] = unit.weapon.range;
  const hillBonus = G.grid[y][x] === 'H' && (unit.weapon.kind === 'bow' || unit.weapon.kind === 'tome') ? 1 : 0;
  return [lo, hi + hillBonus];
}

function canStrikeFrom(unit, x, y, target) {
  const [lo, hi] = rangeBand(unit, x, y);
  const d = Math.abs(x - target.x) + Math.abs(y - target.y);
  return d >= lo && d <= hi;
}

// Every foe the selected unit could hit from some reachable tile.
function strikeTargets(unit, reach) {
  const targets = new Map();   // foe -> best tile to strike from
  for (const foe of foesAlive()) {
    for (const k of reach.keys()) {
      const [x, y] = k.split(',').map(Number);
      if (canStrikeFrom(unit, x, y, foe)) { targets.set(foe, { x, y }); break; }
    }
  }
  return targets;
}

function healTargets(unit, reach) {
  if (unit.weapon.kind !== 'staff') return new Map();
  const targets = new Map();
  for (const ally of heroesAlive()) {
    if (ally.hp >= ally.maxHp) continue;
    for (const k of reach.keys()) {
      const [x, y] = k.split(',').map(Number);
      if (Math.abs(x - ally.x) + Math.abs(y - ally.y) === 1) { targets.set(ally, { x, y }); break; }
    }
  }
  return targets;
}

// ---- combat maths, shared by the forecast panel and the real resolution ----
function triangleBonus(att, def) {
  if (TRIANGLE[att.weapon.kind] === def.weapon.kind) return 1;
  if (TRIANGLE[def.weapon.kind] === att.weapon.kind) return -1;
  return 0;
}

function strikeStats(att, def) {
  const tri = triangleBonus(att, def);
  const magic = att.weapon.kind === 'tome';
  const guard = (magic ? def.res : def.def) + tileAt(def.x, def.y).def;
  const dmg = Math.max(0, att.atk + att.weapon.might + tri - guard);
  const hit = Math.max(5, Math.min(100,
    att.weapon.hit + att.skl * 2 + tri * 15 - (def.spd * 2 + tileAt(def.x, def.y).avoid)));
  const crit = Math.max(0, Math.min(60, att.weapon.crit + Math.floor(att.skl / 2) - def.spd));
  const strikes = att.spd >= def.spd + 4 ? 2 : 1;   // follow-up attack
  return { dmg, hit, crit, strikes, tri };
}

function forecast(att, def, fromX, fromY) {
  const a = strikeStats(att, def);
  const counter = def.weapon.kind !== 'staff' && canStrikeFrom(def, def.x, def.y, { x: fromX, y: fromY })
    ? strikeStats(def, att) : null;
  return { a, counter };
}

// ---- turn flow ----
function selectUnit(unit) {
  G.selected = unit;
  const { reach, paths } = computeReach(unit);
  G.reach = reach;
  G.paths = paths;
  G.forecast = null;
  sfx.select();
}

function deselect() {
  G.selected = null;
  G.reach = new Map();
  G.paths = new Map();
  G.forecast = null;
}

function endUnitTurn(unit) {
  unit.acted = true;
  if (G.selected === unit) deselect();
  checkBattleEnd();
  if (G.screen !== 'battle') return;
  if (G.phase === 'player' && heroesAlive().every(u => u.acted)) startEnemyPhase();
}

function startEnemyPhase() {
  G.phase = 'enemy';
  deselect();
  showBanner('ENEMY TURN');
  sfx.enemyTurn();
  logLine('Enemy turn — hold the line.');
  G.queue = foesAlive()
    .sort((a, b) => b.spd - a.spd)
    .map(u => ({ unit: u }));
  G.anim = { kind: 'wait', until: performance.now() + 650 };
}

function startPlayerPhase() {
  G.round++;
  G.phase = 'player';
  for (const u of G.units) { u.acted = false; u.moved = false; }
  // Shrine healing at the start of the heroes' turn.
  for (const h of heroesAlive()) {
    if (G.grid[h.y][h.x] === '*' && h.hp < h.maxHp) {
      h.hp = Math.min(h.maxHp, h.hp + 6);
      addFloater(h, '+6', '#8fe388');
      logLine(h.name + ' rests at the shrine (+6 HP).');
    }
  }
  showBanner('ROUND ' + G.round + ' — YOUR TURN');
  sfx.turn();
  logLine('Round ' + G.round + ' — your move.');
}

function checkBattleEnd() {
  if (G.screen !== 'battle') return;
  if (foesAlive().length === 0) {
    G.screen = G.mapIndex >= MAPS.length - 1 ? 'ending' : 'victory';
    sfx.victory();
    logLine('Victory on ' + MAPS[G.mapIndex].name + '!');
  } else if (heroesAlive().length === 0) {
    G.screen = 'defeat';
    sfx.defeat();
    logLine('The oath is broken…');
  }
}

function addFloater(unit, text, color) {
  G.floaters.push({ x: unit.x * TILE + TILE / 2, y: unit.y * TILE + 6, text, color, born: performance.now() });
}

// Slide a unit along a tile path, then run `done`.
function animateMove(unit, path, done) {
  if (path.length <= 1) { done(); return; }
  sfx.move();
  G.anim = { kind: 'move', unit, path, step: 1, t: 0, done };
  unit.moved = true;
}

function placeUnit(unit, x, y) {
  unit.x = x; unit.y = y;
  unit.px = x * TILE; unit.py = y * TILE;
}

// Resolve one strike; returns true if the defender died.
function resolveStrike(att, def) {
  const st = strikeStats(att, def);
  att.shake = 6;
  sfx.swing();
  if (roll100() >= st.hit) {
    addFloater(def, 'MISS', '#cfd6e4');
    logLine(att.name + ' swings at ' + def.name + ' — missed! (' + st.hit + '% to hit)');
    sfx.miss();
    return false;
  }
  const crit = roll100() < st.crit;
  const dmg = crit ? st.dmg * 3 : st.dmg;
  def.hp -= dmg;
  def.flash = 10;
  addFloater(def, (crit ? 'CRIT ' : '') + '-' + dmg, crit ? '#ffd34d' : '#ff8a7a');
  logLine(att.name + ' hits ' + def.name + ' for ' + dmg + (crit ? ' — critical!' : '.'));
  if (crit) sfx.crit(); else sfx.hit();
  if (def.hp <= 0) {
    def.hp = 0;
    addFloater(def, 'FALLEN', '#ffffff');
    logLine(def.name + ' has fallen.');
    sfx.death();
    if (def.side === 'foe') G.kills++; else G.losses++;
    return true;
  }
  return false;
}

// Full combat: attacker, counter, follow-ups — sequenced with small pauses.
function animateCombat(att, def, done) {
  const seq = [];
  const aStats = strikeStats(att, def);
  seq.push({ att, def });
  const counter = def.weapon.kind !== 'staff' && canStrikeFrom(def, def.x, def.y, att);
  if (counter) seq.push({ att: def, def: att });
  if (aStats.strikes === 2) seq.push({ att, def });
  if (counter && strikeStats(def, att).strikes === 2) seq.push({ att: def, def: att });
  G.anim = { kind: 'combat', seq, index: 0, nextAt: performance.now() + 260, done };
}

function animateHeal(healer, ally, done) {
  const amount = Math.min(ally.maxHp - ally.hp, healer.weapon.heal + Math.floor(healer.atk / 2));
  ally.hp += amount;
  addFloater(ally, '+' + amount, '#8fe388');
  logLine(healer.name + ' mends ' + ally.name + ' (+' + amount + ' HP).');
  sfx.heal();
  G.anim = { kind: 'wait', until: performance.now() + 520, done };
}

// ---- enemy AI: pick the tile+target with the best expected outcome ----
function planEnemy(unit) {
  const { reach, paths } = computeReach(unit);
  let best = null;
  for (const hero of heroesAlive()) {
    for (const k of reach.keys()) {
      const [x, y] = k.split(',').map(Number);
      if (!canStrikeFrom(unit, x, y, hero)) continue;
      const st = strikeStats(unit, hero);
      let score = st.dmg * st.strikes * (st.hit / 100);
      if (st.dmg * st.strikes >= hero.hp) score += 40;              // secure a kill
      score += tileAt(x, y).avoid / 10 + tileAt(x, y).def;          // prefer cover
      const counter = hero.weapon.kind !== 'staff' && canStrikeFrom(hero, hero.x, hero.y, { x, y });
      if (counter) {
        const cs = strikeStats(hero, unit);
        score -= cs.dmg * cs.strikes * (cs.hit / 100) * 0.8;        // fear the counter
        if (cs.dmg * cs.strikes >= unit.hp) score -= 25;
      }
      if (!best || score > best.score) best = { score, x, y, target: hero, paths };
    }
  }
  if (best) return best;
  // Nobody in reach: advance toward the nearest hero, ending on the best cover.
  let bestTile = { x: unit.x, y: unit.y };
  let bestScore = -Infinity;
  for (const k of reach.keys()) {
    const [x, y] = k.split(',').map(Number);
    const nearest = Math.min(...heroesAlive().map(h => Math.abs(x - h.x) + Math.abs(y - h.y)));
    const score = -nearest * 3 + tileAt(x, y).avoid / 8 + tileAt(x, y).def;
    if (score > bestScore) { bestScore = score; bestTile = { x, y }; }
  }
  return { x: bestTile.x, y: bestTile.y, target: null, paths };
}

function runEnemyQueue() {
  if (G.screen !== 'battle') { G.queue = []; return; }
  const next = G.queue.shift();
  if (!next) { startPlayerPhase(); return; }
  const unit = next.unit;
  if (unit.hp <= 0) { runEnemyQueue(); return; }
  const plan = planEnemy(unit);
  const path = pathTo(plan.paths, plan.x, plan.y);
  animateMove(unit, path, () => {
    placeUnit(unit, plan.x, plan.y);
    if (plan.target && plan.target.hp > 0) {
      animateCombat(unit, plan.target, () => {
        unit.acted = true;
        checkBattleEnd();
        runEnemyQueue();
      });
    } else {
      unit.acted = true;
      logLine(unit.name + ' advances.');
      G.anim = { kind: 'wait', until: performance.now() + 240, done: runEnemyQueue };
    }
  });
}

// ---- rendering ----
function fitCanvas() {
  const scale = Math.min(window.innerWidth / VIEW_W, window.innerHeight / VIEW_H);
  canvas.width = VIEW_W;
  canvas.height = VIEW_H;
  canvas.style.width = Math.floor(VIEW_W * scale) + 'px';
  canvas.style.height = Math.floor(VIEW_H * scale) + 'px';
}
window.addEventListener('resize', fitCanvas);
fitCanvas();

function rr(x, y, w, h, r) {
  ctx.beginPath();
  ctx.moveTo(x + r, y);
  ctx.arcTo(x + w, y, x + w, y + h, r);
  ctx.arcTo(x + w, y + h, x, y + h, r);
  ctx.arcTo(x, y + h, x, y, r);
  ctx.arcTo(x, y, x + w, y, r);
  ctx.closePath();
}

function drawTerrain(now) {
  for (let y = 0; y < ROWS; y++) {
    for (let x = 0; x < COLS; x++) {
      const code = G.grid[y][x];
      const t = TERRAIN[code];
      const px = x * TILE, py = 64 + y * TILE;
      ctx.fillStyle = (x + y) % 2 === 0 ? t.color : t.dark;
      ctx.fillRect(px, py, TILE, TILE);
      ctx.strokeStyle = 'rgba(0,0,0,0.14)';
      ctx.strokeRect(px + 0.5, py + 0.5, TILE - 1, TILE - 1);
      const cx = px + TILE / 2, cy = py + TILE / 2;
      if (code === 'F') {                       // pine trees
        ctx.fillStyle = '#2f5a2a';
        for (const [ox, oy, s] of [[-13, 8, 15], [11, 10, 18], [0, -6, 20]]) {
          ctx.beginPath();
          ctx.moveTo(cx + ox, cy + oy - s);
          ctx.lineTo(cx + ox - s * 0.55, cy + oy + s * 0.6);
          ctx.lineTo(cx + ox + s * 0.55, cy + oy + s * 0.6);
          ctx.closePath(); ctx.fill();
        }
      } else if (code === 'H') {                // hill peak
        ctx.fillStyle = 'rgba(90,72,40,0.55)';
        ctx.beginPath();
        ctx.moveTo(cx - 17, cy + 13); ctx.lineTo(cx, cy - 15); ctx.lineTo(cx + 17, cy + 13);
        ctx.closePath(); ctx.fill();
        ctx.fillStyle = 'rgba(255,250,235,0.8)';
        ctx.beginPath();
        ctx.moveTo(cx - 5, cy - 7); ctx.lineTo(cx, cy - 15); ctx.lineTo(cx + 5, cy - 7);
        ctx.closePath(); ctx.fill();
      } else if (code === '~') {                // river shimmer
        ctx.strokeStyle = 'rgba(190,225,255,0.55)';
        ctx.lineWidth = 2;
        for (let i = 0; i < 2; i++) {
          const wy = py + 16 + i * 22 + Math.sin(now / 600 + x + i * 2) * 2;
          ctx.beginPath();
          ctx.moveTo(px + 6, wy);
          ctx.quadraticCurveTo(px + TILE / 2, wy - 5, px + TILE - 6, wy);
          ctx.stroke();
        }
        ctx.lineWidth = 1;
      } else if (code === 'B') {                // bridge planks
        ctx.fillStyle = '#7d5f38';
        for (let i = 0; i < 4; i++) ctx.fillRect(px + 3, py + 5 + i * 13, TILE - 6, 8);
      } else if (code === '*') {                // shrine flame
        ctx.fillStyle = '#8a7a45';
        ctx.fillRect(cx - 12, cy + 8, 24, 8);
        const flick = Math.sin(now / 130 + x) * 2;
        ctx.fillStyle = '#ff9d3c';
        ctx.beginPath();
        ctx.moveTo(cx - 7, cy + 8);
        ctx.quadraticCurveTo(cx - 8, cy - 6, cx + flick, cy - 17);
        ctx.quadraticCurveTo(cx + 8, cy - 6, cx + 7, cy + 8);
        ctx.closePath(); ctx.fill();
        ctx.fillStyle = '#ffd34d';
        ctx.beginPath(); ctx.arc(cx, cy + 1, 4.5, 0, Math.PI * 2); ctx.fill();
      } else if (code === '#') {                // wall bricks
        ctx.fillStyle = 'rgba(0,0,0,0.25)';
        ctx.fillRect(px, py + 17, TILE, 3);
        ctx.fillRect(px, py + 35, TILE, 3);
        ctx.fillRect(px + 17, py, 3, 18);
        ctx.fillRect(px + 37, py + 18, 3, 18);
        ctx.fillRect(px + 17, py + 36, 3, 20);
      }
    }
  }
}

function drawOverlays() {
  if (G.phase !== 'player' || !G.selected || G.anim) return;
  const unit = G.selected;
  // Blue movement range.
  for (const k of G.reach.keys()) {
    const [x, y] = k.split(',').map(Number);
    ctx.fillStyle = 'rgba(60,130,255,0.52)';
    ctx.fillRect(x * TILE + 1, 64 + y * TILE + 1, TILE - 2, TILE - 2);
  }
  // Red strike tiles on foes reachable this turn; green on healable allies.
  for (const foe of strikeTargets(unit, G.reach).keys()) {
    ctx.fillStyle = 'rgba(255,70,60,0.45)';
    ctx.fillRect(foe.x * TILE + 1, 64 + foe.y * TILE + 1, TILE - 2, TILE - 2);
    ctx.strokeStyle = '#ff5040'; ctx.lineWidth = 2;
    ctx.strokeRect(foe.x * TILE + 2, 64 + foe.y * TILE + 2, TILE - 4, TILE - 4);
    ctx.lineWidth = 1;
  }
  for (const ally of healTargets(unit, G.reach).keys()) {
    ctx.fillStyle = 'rgba(90,220,120,0.45)';
    ctx.fillRect(ally.x * TILE + 1, 64 + ally.y * TILE + 1, TILE - 2, TILE - 2);
  }
  // Path preview to the hovered tile.
  if (G.hover && G.reach.has(key(G.hover.x, G.hover.y))) {
    const path = pathTo(G.paths, G.hover.x, G.hover.y);
    ctx.strokeStyle = 'rgba(255,255,255,0.9)';
    ctx.lineWidth = 3;
    ctx.beginPath();
    path.forEach((p, i) => {
      const cx = p.x * TILE + TILE / 2, cy = 64 + p.y * TILE + TILE / 2;
      if (i === 0) ctx.moveTo(cx, cy); else ctx.lineTo(cx, cy);
    });
    ctx.stroke();
    ctx.lineWidth = 1;
  }
}

const CLASS_COLORS = {
  duelist: '#3f7fd6', lancer: '#2e9e8f', bruiser: '#d97b2f', archer: '#5da244',
  mage: '#8b5cc7', cleric: '#e3c84f', raider: '#b0403a', pikeman: '#96504a',
  marauder: '#8a3a34', slinger: '#a85a4a', hexer: '#7a3a5e', warlord: '#5e1f1f',
};

function drawUnit(u, now) {
  if (u.hp <= 0) return;
  const cx = u.px + TILE / 2 + (u.shake > 0 ? Math.sin(now / 18) * 2.5 : 0);
  const cy = 64 + u.py + TILE / 2;
  const done = u.side === 'hero' && u.acted && G.phase === 'player';
  // shadow + token
  ctx.fillStyle = 'rgba(0,0,0,0.3)';
  ctx.beginPath(); ctx.ellipse(cx, cy + 17, 17, 6, 0, 0, Math.PI * 2); ctx.fill();
  ctx.fillStyle = done ? '#6b7280' : CLASS_COLORS[u.cls];
  ctx.strokeStyle = u.side === 'hero' ? '#eaf2ff' : '#2b0f0f';
  ctx.lineWidth = 2.5;
  ctx.beginPath(); ctx.arc(cx, cy - 2, 19, 0, Math.PI * 2); ctx.fill(); ctx.stroke();
  ctx.lineWidth = 1;
  if (u.flash > 0) {
    ctx.fillStyle = 'rgba(255,255,255,' + Math.min(0.85, u.flash / 12) + ')';
    ctx.beginPath(); ctx.arc(cx, cy - 2, 19, 0, Math.PI * 2); ctx.fill();
  }
  // class glyph + name initial
  ctx.fillStyle = '#ffffff';
  ctx.font = 'bold 17px Georgia, serif';
  ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
  ctx.fillText(CLASSES[u.cls].glyph, cx, cy - 3);
  // HP bar
  const frac = u.hp / u.maxHp;
  ctx.fillStyle = 'rgba(0,0,0,0.55)';
  ctx.fillRect(cx - 19, cy + 17, 38, 6);
  ctx.fillStyle = frac > 0.5 ? '#57d95e' : frac > 0.25 ? '#ffb13c' : '#ff5040';
  ctx.fillRect(cx - 18, cy + 18, 36 * frac, 4);
  ctx.fillStyle = '#ffffff';
  ctx.font = 'bold 10px Verdana, sans-serif';
  ctx.fillText(u.hp, cx, cy + 20.5);
  if (G.selected === u) {
    ctx.strokeStyle = '#ffd34d'; ctx.lineWidth = 3;
    const pulse = 22 + Math.sin(now / 180) * 2;
    ctx.beginPath(); ctx.arc(cx, cy - 2, pulse, 0, Math.PI * 2); ctx.stroke();
    ctx.lineWidth = 1;
  }
}

function drawTopStrip(now) {
  ctx.fillStyle = '#1d1a24';
  ctx.fillRect(0, 0, VIEW_W, 64);
  ctx.fillStyle = '#f3e9d2';
  ctx.font = 'bold 19px Georgia, serif';
  ctx.textAlign = 'left'; ctx.textBaseline = 'middle';
  ctx.fillText('CINDER OATH', 14, 20);
  ctx.font = '12px Verdana, sans-serif';
  ctx.fillStyle = '#b8aec9';
  ctx.fillText(MAPS[G.mapIndex].name + '   ·   Round ' + G.round + '   ·   ' +
    (G.phase === 'player' ? 'Your turn' : 'Enemy turn') +
    '   ·   Foes left: ' + foesAlive().length, 14, 44);
  // Turn-order queue: every living unit by speed, heroes blue, foes red.
  const order = G.units.filter(u => u.hp > 0).sort((a, b) => b.spd - a.spd);
  ctx.font = '11px Verdana, sans-serif';
  ctx.fillStyle = '#8f86a3';
  ctx.fillText('TURN ORDER', 470, 14);
  order.forEach((u, i) => {
    const x = 470 + i * 42;
    if (x > VIEW_W - 46) return;
    ctx.fillStyle = u.side === 'hero' ? '#2c4a7a' : '#6e2a2a';
    if (u.side === 'hero' && u.acted) ctx.fillStyle = '#3a3a44';
    rr(x, 24, 38, 32, 6); ctx.fill();
    ctx.fillStyle = '#ffffff';
    ctx.font = 'bold 13px Georgia, serif';
    ctx.textAlign = 'center';
    ctx.fillText(CLASSES[u.cls].glyph, x + 19, 36);
    ctx.font = '9px Verdana, sans-serif';
    ctx.fillText(u.name.slice(0, 6), x + 19, 50);
    ctx.textAlign = 'left';
  });
  if (G.banner && now < G.banner.until) {
    const a = Math.min(1, (G.banner.until - now) / 400);
    ctx.fillStyle = 'rgba(20,16,28,' + (0.72 * a) + ')';
    ctx.fillRect(0, 64 + BOARD_H / 2 - 44, BOARD_W, 88);
    ctx.fillStyle = 'rgba(255,211,77,' + a + ')';
    ctx.font = 'bold 40px Georgia, serif';
    ctx.textAlign = 'center';
    ctx.fillText(G.banner.text, BOARD_W / 2, 64 + BOARD_H / 2);
    ctx.textAlign = 'left';
  }
}

function panelText(lines, x, y, lh = 19) {
  lines.forEach((line, i) => {
    ctx.fillStyle = line.color || '#e8e2f2';
    ctx.font = line.font || '13px Verdana, sans-serif';
    ctx.fillText(line.text, x, y + i * lh);
  });
}

function unitCard(u, title) {
  const cls = CLASSES[u.cls];
  const t = tileAt(u.x, u.y);
  return [
    { text: title + '  ' + u.name, font: 'bold 16px Georgia, serif', color: u.side === 'hero' ? '#9fd0ff' : '#ffb0a0' },
    { text: cls.name + ' · ' + u.weapon.name + ' (' + u.weapon.kind + ')' },
    { text: 'HP ' + u.hp + '/' + u.maxHp + '   ATK ' + u.atk + '   DEF ' + u.def + '   RES ' + u.res },
    { text: 'SPD ' + u.spd + '   SKL ' + u.skl + '   MOV ' + u.mov + '   Range ' + u.weapon.range.join('-') },
    { text: 'On ' + t.name + (t.avoid ? ' (+' + t.avoid + ' avoid' + (t.def ? ', +' + t.def + ' def' : '') + ')' : ''), color: '#b8aec9' },
  ];
}

function drawPanel() {
  const x = BOARD_W;
  ctx.fillStyle = '#241f31';
  ctx.fillRect(x, 64, PANEL_W, BOARD_H);
  ctx.strokeStyle = '#453b5e';
  ctx.strokeRect(x + 0.5, 64.5, PANEL_W - 1, BOARD_H - 1);
  ctx.textAlign = 'left'; ctx.textBaseline = 'middle';
  let y = 92;

  if (G.forecast) {
    const { attacker, defender, from } = G.forecast;
    const f = forecast(attacker, defender, from.x, from.y);
    const triWord = f.a.tri > 0 ? 'Triangle advantage!' : f.a.tri < 0 ? 'Triangle disadvantage!' : 'No triangle edge.';
    panelText([
      { text: '⚔ BATTLE FORECAST', font: 'bold 17px Georgia, serif', color: '#ffd34d' },
      { text: attacker.name + '  →  ' + defender.name, font: 'bold 15px Verdana, sans-serif' },
      { text: triWord, color: f.a.tri > 0 ? '#8fe388' : f.a.tri < 0 ? '#ff8a7a' : '#b8aec9' },
      { text: '' },
      { text: attacker.name + ' deals ' + f.a.dmg + (f.a.strikes === 2 ? ' ×2' : '') + ' dmg' },
      { text: '   Hit ' + f.a.hit + '%   Crit ' + f.a.crit + '%' },
      { text: defender.name + ' HP ' + defender.hp + ' → ' + Math.max(0, defender.hp - f.a.dmg * f.a.strikes) +
              (f.a.dmg * f.a.strikes >= defender.hp ? '  LETHAL!' : ''), color: '#ffb0a0' },
      { text: '' },
      ...(f.counter ? [
        { text: defender.name + ' counters for ' + f.counter.dmg + (f.counter.strikes === 2 ? ' ×2' : '') + ' dmg' },
        { text: '   Hit ' + f.counter.hit + '%   Crit ' + f.counter.crit + '%' },
        { text: attacker.name + ' HP ' + attacker.hp + ' → ' + Math.max(0, attacker.hp - f.counter.dmg * f.counter.strikes) +
                (f.counter.dmg * f.counter.strikes >= attacker.hp ? '  COULD KILL YOU!' : ''), color: '#9fd0ff' },
      ] : [{ text: defender.name + ' cannot counter.', color: '#8fe388' }]),
      { text: '' },
      { text: 'Click the foe again to strike.', color: '#ffd34d' },
      { text: 'Right-click / Esc to cancel.', color: '#b8aec9' },
    ], x + 16, y);
    return;
  }

  const focus = G.selected ||
    (G.hover ? unitAt(G.hover.x, G.hover.y) : null);
  if (focus) {
    panelText(unitCard(focus, focus.side === 'hero' ? '◆' : '◆'), x + 16, y);
    y += 5 * 19 + 14;
  } else {
    panelText([
      { text: 'Your move, oathkeeper.', font: 'bold 15px Georgia, serif', color: '#ffd34d' },
      { text: 'Click a hero to order them.' },
      { text: 'Blue = walk range, red = foes' },
      { text: 'in strike range this turn.' },
    ], x + 16, y);
    y += 4 * 19 + 14;
  }

  if (G.selected && G.phase === 'player' && !G.anim) {
    panelText([
      { text: 'Click a blue tile to move,', color: '#9fd0ff' },
      { text: 'a red foe to see the forecast,', color: '#ffb0a0' },
      { text: 'or press W / click ' + G.selected.name + ' to wait.', color: '#b8aec9' },
    ], x + 16, y);
    y += 3 * 19 + 14;
  }

  // Buttons
  drawButton(x + 16, 64 + BOARD_H - 118, PANEL_W - 32, 40, 'END TURN  (E)', G.phase === 'player' && !G.anim);
  drawButton(x + 16, 64 + BOARD_H - 66, (PANEL_W - 40) / 2, 34, G.muted ? 'UNMUTE (M)' : 'MUTE (M)', true);
  drawButton(x + 24 + (PANEL_W - 40) / 2, 64 + BOARD_H - 66, (PANEL_W - 40) / 2, 34, 'RESTART (R)', true);

  // Battle log
  const logY = 64 + BOARD_H - 150 - G.log.length * 17;
  ctx.font = 'bold 11px Verdana, sans-serif';
  ctx.fillStyle = '#8f86a3';
  ctx.fillText('BATTLE LOG', x + 16, logY - 14);
  G.log.forEach((line, i) => {
    ctx.font = '11.5px Verdana, sans-serif';
    ctx.fillStyle = i === 0 ? '#f3e9d2' : '#a79dbd';
    const text = line.length > 42 ? line.slice(0, 41) + '…' : line;
    ctx.fillText(text, x + 16, logY + i * 17);
  });
}

const buttons = [];
function drawButton(x, y, w, h, label, enabled) {
  buttons.push({ x, y, w, h, label, enabled });
  ctx.fillStyle = enabled ? '#4a3a6e' : '#332c44';
  rr(x, y, w, h, 8); ctx.fill();
  ctx.strokeStyle = enabled ? '#8b76c9' : '#4a4260';
  ctx.stroke();
  ctx.fillStyle = enabled ? '#ffffff' : '#8f86a3';
  ctx.font = 'bold 13px Verdana, sans-serif';
  ctx.textAlign = 'center';
  ctx.fillText(label, x + w / 2, y + h / 2);
  ctx.textAlign = 'left';
}

function drawFloaters(now) {
  G.floaters = G.floaters.filter(f => now - f.born < 1150);
  for (const f of G.floaters) {
    const age = (now - f.born) / 1150;
    ctx.globalAlpha = 1 - age * age;
    ctx.font = 'bold 19px Verdana, sans-serif';
    ctx.textAlign = 'center';
    ctx.strokeStyle = 'rgba(0,0,0,0.75)';
    ctx.lineWidth = 3;
    const y = 64 + f.y - age * 42;
    ctx.strokeText(f.text, f.x, y);
    ctx.fillStyle = f.color;
    ctx.fillText(f.text, f.x, y);
    ctx.lineWidth = 1;
    ctx.globalAlpha = 1;
  }
  ctx.textAlign = 'left';
}

function drawTitle(now) {
  const grad = ctx.createLinearGradient(0, 0, 0, VIEW_H);
  grad.addColorStop(0, '#171226');
  grad.addColorStop(0.6, '#2a1a33');
  grad.addColorStop(1, '#3d1f26');
  ctx.fillStyle = grad;
  ctx.fillRect(0, 0, VIEW_W, VIEW_H);
  // rising embers
  for (let i = 0; i < 70; i++) {
    const ex = (i * 173) % VIEW_W + Math.sin(now / 900 + i) * 14;
    const ey = VIEW_H - ((now / 26 + i * 97) % (VIEW_H + 40));
    ctx.fillStyle = 'rgba(255,' + (140 + (i % 5) * 18) + ',60,' + (0.25 + (i % 4) * 0.16) + ')';
    ctx.beginPath(); ctx.arc(ex, ey, 1.6 + (i % 3), 0, Math.PI * 2); ctx.fill();
  }
  ctx.textAlign = 'center';
  ctx.fillStyle = '#ffd34d';
  ctx.font = 'bold 76px Georgia, serif';
  ctx.fillText('CINDER OATH', VIEW_W / 2, 168);
  ctx.fillStyle = '#e8dcc0';
  ctx.font = 'italic 20px Georgia, serif';
  ctx.fillText('Six oathbound heroes. Three maps. One warlord to bring down.', VIEW_W / 2, 212);
  ctx.font = '15px Verdana, sans-serif';
  ctx.fillStyle = '#c9bede';
  const lines = [
    'Click a hero — blue tiles are where they can walk, red foes are who they can strike.',
    'Weapon triangle:  Sword beats Axe  ·  Axe beats Lance  ·  Lance beats Sword.',
    'Forest and hill grant cover. Shrines heal. Bows strike from two tiles away,',
    'and from a hill they reach one tile farther. Faster units strike twice.',
    'Every attack shows a forecast first: damage, hit, crit — and whether it kills.',
  ];
  lines.forEach((l, i) => ctx.fillText(l, VIEW_W / 2, 272 + i * 27));
  // hero roster
  HEROES.forEach((h, i) => {
    const x = VIEW_W / 2 - 330 + i * 132;
    ctx.fillStyle = CLASS_COLORS[h.cls];
    ctx.strokeStyle = '#eaf2ff'; ctx.lineWidth = 2.5;
    ctx.beginPath(); ctx.arc(x, 452, 30, 0, Math.PI * 2); ctx.fill(); ctx.stroke();
    ctx.lineWidth = 1;
    ctx.fillStyle = '#ffffff';
    ctx.font = 'bold 26px Georgia, serif';
    ctx.fillText(CLASSES[h.cls].glyph, x, 454);
    ctx.font = 'bold 14px Verdana, sans-serif';
    ctx.fillText(h.name, x, 502);
    ctx.font = '12px Verdana, sans-serif';
    ctx.fillStyle = '#b8aec9';
    ctx.fillText(CLASSES[h.cls].name, x, 522);
  });
  const pulse = 0.75 + Math.sin(now / 320) * 0.25;
  ctx.fillStyle = 'rgba(255,211,77,' + pulse + ')';
  ctx.font = 'bold 24px Georgia, serif';
  ctx.fillText('Click or press Enter to begin', VIEW_W / 2, 578);
  ctx.textAlign = 'left';
}

function drawOverlayScreen(title, lines, prompt, color) {
  ctx.fillStyle = 'rgba(16,12,24,0.82)';
  ctx.fillRect(0, 0, VIEW_W, VIEW_H);
  ctx.textAlign = 'center';
  ctx.fillStyle = color;
  ctx.font = 'bold 56px Georgia, serif';
  ctx.fillText(title, VIEW_W / 2, 210);
  ctx.fillStyle = '#e8e2f2';
  ctx.font = '17px Verdana, sans-serif';
  lines.forEach((l, i) => ctx.fillText(l, VIEW_W / 2, 272 + i * 30));
  ctx.fillStyle = '#ffd34d';
  ctx.font = 'bold 21px Georgia, serif';
  ctx.fillText(prompt, VIEW_W / 2, 272 + lines.length * 30 + 44);
  ctx.textAlign = 'left';
}

function draw(now) {
  buttons.length = 0;
  if (G.screen === 'title') { drawTitle(now); return; }
  drawTerrain(now);
  drawOverlays();
  // keyboard cursor
  if (G.phase === 'player' && !G.anim) {
    ctx.strokeStyle = 'rgba(255,255,255,0.85)';
    ctx.lineWidth = 2;
    ctx.strokeRect(G.cursor.x * TILE + 2, 64 + G.cursor.y * TILE + 2, TILE - 4, TILE - 4);
    ctx.lineWidth = 1;
  }
  [...G.units].sort((a, b) => a.y - b.y).forEach(u => drawUnit(u, now));
  drawFloaters(now);
  drawPanel();
  drawTopStrip(now);
  if (G.screen === 'intro') {
    drawOverlayScreen(MAPS[G.mapIndex].name,
      [MAPS[G.mapIndex].intro, 'Rout every foe. If all six heroes fall, the oath breaks.'],
      'Click or press Enter to deploy', '#ffd34d');
  } else if (G.screen === 'victory') {
    drawOverlayScreen('VICTORY!',
      ['The field is yours. Foes routed: ' + G.kills + '   ·   Heroes fallen: ' + G.losses,
       'The warband retreats toward ' + MAPS[G.mapIndex + 1].name.split('—')[1].trim() + '.'],
      'Click or press Enter for the next map', '#8fe388');
  } else if (G.screen === 'defeat') {
    drawOverlayScreen('THE OATH BREAKS',
      ['All six heroes have fallen on ' + MAPS[G.mapIndex].name + '.',
       'Use the forest. Mind the triangle. Keep Tessa behind the line.'],
      'Click or press Enter to try this map again', '#ff8a7a');
  } else if (G.screen === 'ending') {
    drawOverlayScreen('THE OATH IS KEPT',
      ['Warlord Vesskar falls, and the embers finally cool.',
       'Campaign complete — foes routed: ' + G.kills + '   ·   heroes fallen: ' + G.losses + '.',
       'Kael, Mira, Brann, Sylvi, Orin and Tessa ride home under a quiet sky.'],
      'Click or press Enter to play again', '#ffd34d');
  }
}

// ---- animation stepping ----
function stepAnim(now) {
  const anim = G.anim;
  if (!anim) return;
  if (anim.kind === 'wait') {
    if (now >= anim.until) {
      G.anim = null;
      if (anim.done) anim.done();
      else if (G.phase === 'enemy') runEnemyQueue();
    }
    return;
  }
  if (anim.kind === 'move') {
    anim.t += 0.09;
    const from = anim.path[anim.step - 1];
    const to = anim.path[anim.step];
    const t = Math.min(1, anim.t);
    anim.unit.px = (from.x + (to.x - from.x) * t) * TILE;
    anim.unit.py = (from.y + (to.y - from.y) * t) * TILE;
    if (t >= 1) {
      anim.step++;
      anim.t = 0;
      if (anim.step >= anim.path.length) {
        const done = anim.done;
        G.anim = null;
        done();
      }
    }
    return;
  }
  if (anim.kind === 'combat') {
    if (now < anim.nextAt) return;
    const blow = anim.seq[anim.index];
    if (!blow || blow.att.hp <= 0 || blow.def.hp <= 0) {
      anim.index++;
    } else {
      resolveStrike(blow.att, blow.def);
      anim.index++;
    }
    anim.nextAt = now + 480;
    if (anim.index >= anim.seq.length) {
      const done = anim.done;
      G.anim = { kind: 'wait', until: now + 420, done };
    }
  }
}

function frame(now) {
  stepAnim(now);
  for (const u of G.units) {
    if (u.flash > 0) u.flash--;
    if (u.shake > 0) u.shake--;
  }
  draw(now);
  requestAnimationFrame(frame);
}

// ---- player orders ----
function orderMove(unit, x, y, then) {
  const path = pathTo(G.paths, x, y);
  deselect();
  animateMove(unit, path, () => {
    placeUnit(unit, x, y);
    then();
  });
}

function playerAttack(unit, foe, from) {
  orderMove(unit, from.x, from.y, () => {
    animateCombat(unit, foe, () => endUnitTurn(unit));
  });
}

function playerHeal(unit, ally, from) {
  orderMove(unit, from.x, from.y, () => {
    animateHeal(unit, ally, () => endUnitTurn(unit));
  });
}

function handleTileClick(x, y) {
  if (G.screen !== 'battle' || G.phase !== 'player' || G.anim) return;
  G.cursor = { x, y };
  const clicked = unitAt(x, y);

  if (G.selected) {
    const unit = G.selected;
    // Confirm a forecast by clicking the same foe again.
    if (G.forecast && clicked === G.forecast.defender) {
      const { from } = G.forecast;
      G.forecast = null;
      playerAttack(unit, clicked, from);
      return;
    }
    // Click a strikeable foe: show the forecast (from the best tile, or hover tile).
    if (clicked && clicked.side === 'foe') {
      const targets = strikeTargets(unit, G.reach);
      if (targets.has(clicked)) {
        let from = targets.get(clicked);
        if (G.hover && G.reach.has(key(G.hover.x, G.hover.y)) &&
            canStrikeFrom(unit, G.hover.x, G.hover.y, clicked)) from = G.hover;
        G.forecast = { attacker: unit, defender: clicked, from };
        sfx.select();
        return;
      }
      sfx.deny();
      logLine(clicked.name + ' is out of ' + unit.name + "'s reach this turn.");
      return;
    }
    // Click a healable ally.
    if (clicked && clicked.side === 'hero' && clicked !== unit) {
      const targets = healTargets(unit, G.reach);
      if (targets.has(clicked)) { playerHeal(unit, clicked, targets.get(clicked)); return; }
      if (!clicked.acted) { selectUnit(clicked); return; }
      return;
    }
    // Click own tile again: wait.
    if (clicked === unit) {
      logLine(unit.name + ' waits.');
      endUnitTurn(unit);
      return;
    }
    // Click a blue tile: move there, then offer targets from the new tile.
    if (G.reach.has(key(x, y))) {
      const wasSelected = unit;
      orderMove(unit, x, y, () => {
        // After moving, the unit may still strike or heal from here.
        const { reach, paths } = computeReach(wasSelected);
        // Restrict to the current tile: movement is spent.
        const here = new Map([[key(wasSelected.x, wasSelected.y), 0]]);
        G.selected = wasSelected;
        G.reach = here;
        G.paths = paths;
        const foes = strikeTargets(wasSelected, here);
        const allies = healTargets(wasSelected, here);
        if (foes.size === 0 && allies.size === 0) {
          logLine(wasSelected.name + ' moves and holds position.');
          endUnitTurn(wasSelected);
        } else {
          logLine(wasSelected.name + ' moves — now choose a target, or click ' + wasSelected.name + ' to wait.');
        }
        void reach;
      });
      return;
    }
    sfx.deny();
    return;
  }

  if (clicked && clicked.side === 'hero' && !clicked.acted) selectUnit(clicked);
  else if (clicked && clicked.side === 'hero') { sfx.deny(); logLine(clicked.name + ' has already acted this round.'); }
}

function advanceScreen() {
  unlockAudio();
  if (G.screen === 'title') {
    G.kills = 0; G.losses = 0;
    loadMap(0);
    G.screen = 'intro';
  } else if (G.screen === 'intro') {
    G.screen = 'battle';
  } else if (G.screen === 'victory') {
    loadMap(G.mapIndex + 1);
    G.screen = 'intro';
  } else if (G.screen === 'defeat') {
    loadMap(G.mapIndex);
    G.screen = 'intro';
  } else if (G.screen === 'ending') {
    G.screen = 'title';
  }
}

function canvasPos(evt) {
  const rect = canvas.getBoundingClientRect();
  return {
    x: (evt.clientX - rect.left) * (VIEW_W / rect.width),
    y: (evt.clientY - rect.top) * (VIEW_H / rect.height),
  };
}

canvas.addEventListener('mousemove', evt => {
  const p = canvasPos(evt);
  const tx = Math.floor(p.x / TILE);
  const ty = Math.floor((p.y - 64) / TILE);
  G.hover = inBoard(tx, ty) && p.y >= 64 ? { x: tx, y: ty } : null;
});

canvas.addEventListener('click', evt => {
  unlockAudio();
  const p = canvasPos(evt);
  if (G.screen !== 'battle') { advanceScreen(); return; }
  for (const b of buttons) {
    if (p.x >= b.x && p.x <= b.x + b.w && p.y >= b.y && p.y <= b.y + b.h) {
      if (!b.enabled) { sfx.deny(); return; }
      if (b.label.startsWith('END TURN')) endPlayerTurn();
      else if (b.label.includes('MUTE')) G.muted = toggleMute();
      else if (b.label.startsWith('RESTART')) { loadMap(G.mapIndex); G.screen = 'intro'; }
      return;
    }
  }
  const tx = Math.floor(p.x / TILE);
  const ty = Math.floor((p.y - 64) / TILE);
  if (inBoard(tx, ty) && p.y >= 64) handleTileClick(tx, ty);
});

canvas.addEventListener('contextmenu', evt => {
  evt.preventDefault();
  if (G.forecast) G.forecast = null;
  else deselect();
});

function endPlayerTurn() {
  if (G.screen !== 'battle' || G.phase !== 'player' || G.anim) return;
  deselect();
  startEnemyPhase();
}

window.addEventListener('keydown', evt => {
  unlockAudio();
  const k = evt.key.toLowerCase();
  if (G.screen !== 'battle') {
    if (k === 'enter' || k === ' ') { evt.preventDefault(); advanceScreen(); }
    return;
  }
  if (k === 'm') { G.muted = toggleMute(); return; }
  if (k === 'r') { loadMap(G.mapIndex); G.screen = 'intro'; return; }
  if (G.phase !== 'player' || G.anim) return;
  if (k === 'e') endPlayerTurn();
  else if (k === 'escape') { if (G.forecast) G.forecast = null; else deselect(); }
  else if (k === 'w' && G.selected) { logLine(G.selected.name + ' waits.'); endUnitTurn(G.selected); }
  else if (k === 'arrowleft' || k === 'a') G.cursor.x = Math.max(0, G.cursor.x - 1);
  else if (k === 'arrowright' || k === 'd') G.cursor.x = Math.min(COLS - 1, G.cursor.x + 1);
  else if (k === 'arrowup') G.cursor.y = Math.max(0, G.cursor.y - 1);
  else if (k === 'arrowdown' || k === 's') G.cursor.y = Math.min(ROWS - 1, G.cursor.y + 1);
  else if (k === 'enter' || k === ' ') { evt.preventDefault(); handleTileClick(G.cursor.x, G.cursor.y); }
  G.hover = { ...G.cursor };
});

// ---- screenshot staging (?shot=title|move|forecast|victory) ----
// Poses the real game in a readable state so screenshots show actual play.
function stageShot() {
  if (!G.shotMode || G.shotMode === 'title') return;
  G.kills = 0; G.losses = 0;
  loadMap(0);
  G.screen = 'battle';
  G.banner = null;
  const byId = id => G.units.find(u => u.id === id);
  if (G.shotMode === 'move') {
    // Mid-battle: heroes advanced, Kael selected with his range showing.
    placeUnit(byId('kael'), 8, 3);
    placeUnit(byId('mira'), 6, 4);
    placeUnit(byId('brann'), 5, 6);
    placeUnit(byId('sylvi'), 5, 2);
    placeUnit(byId('orin'), 4, 5);
    placeUnit(byId('tessa'), 4, 7);
    byId('brann').hp = 24;
    selectUnit(byId('kael'));
    G.hover = { x: 8, y: 3 };
    G.cursor = { x: 8, y: 3 };
    logLine('Kael to move — blue tiles are his walk range, red foes are in strike range.');
  } else if (G.shotMode === 'forecast') {
    placeUnit(byId('kael'), 9, 3);
    placeUnit(byId('mira'), 8, 4);
    placeUnit(byId('brann'), 8, 6);
    placeUnit(byId('sylvi'), 7, 2);
    placeUnit(byId('orin'), 7, 5);
    placeUnit(byId('tessa'), 6, 7);
    const foe = foesAlive()[0];
    foe.hp = 15;
    selectUnit(byId('kael'));
    G.forecast = { attacker: byId('kael'), defender: foe, from: { x: 10, y: 3 } };
    logLine('Forecast: check damage, hit and crit before you commit.');
  } else if (G.shotMode === 'victory') {
    G.kills = 6; G.losses = 1;
    G.units.forEach(u => { if (u.side === 'foe') u.hp = 0; });
    placeUnit(byId('kael'), 11, 3);
    placeUnit(byId('mira'), 10, 4);
    placeUnit(byId('brann'), 10, 7);
    G.screen = 'victory';
  }
}

stageShot();
requestAnimationFrame(frame);
