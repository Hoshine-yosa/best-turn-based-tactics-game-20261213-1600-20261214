// Cinder Oath — static game data: terrain, classes, weapons and the three maps.
// Everything the engine needs to know about the world lives here; main.js holds the rules.

// Terrain codes used in the map strings below.
//   .  meadow   cost 1, no bonus
//   F  forest   cost 2, +20 avoid, +1 defence
//   H  hill     cost 2, +15 avoid, +1 defence, +1 bow/magic range
//   ~  river    impassable
//   B  bridge   cost 1
//   *  shrine   cost 1, +20 avoid, heals 6 HP at the start of your turn
//   #  wall     impassable
export const TERRAIN = {
  '.': { name: 'Meadow', cost: 1, avoid: 0, def: 0, color: '#7fa653', dark: '#74984a' },
  'F': { name: 'Forest', cost: 2, avoid: 20, def: 1, color: '#4c7a3f', dark: '#436e37' },
  'H': { name: 'Hill', cost: 2, avoid: 15, def: 1, color: '#a08b57', dark: '#94804f' },
  '~': { name: 'River', cost: 99, avoid: 0, def: 0, color: '#3d6f9e', dark: '#35638d' },
  'B': { name: 'Bridge', cost: 1, avoid: 0, def: 0, color: '#9a7b4f', dark: '#8a6e45' },
  '*': { name: 'Shrine', cost: 1, avoid: 20, def: 0, color: '#b8a86b', dark: '#a8995e' },
  '#': { name: 'Wall', cost: 99, avoid: 0, def: 0, color: '#5b5b66', dark: '#50505a' },
};

// Weapon triangle: sword beats axe, axe beats lance, lance beats sword.
// Bows and tomes sit outside the triangle; staves heal instead of hurting.
export const TRIANGLE = { sword: 'axe', axe: 'lance', lance: 'sword' };

export const WEAPONS = {
  blade:  { name: 'Ember Blade', kind: 'sword', might: 7, hit: 90, crit: 10, range: [1, 1] },
  spear:  { name: 'Ash Spear',   kind: 'lance', might: 8, hit: 85, crit: 5,  range: [1, 1] },
  maul:   { name: 'Cinder Maul', kind: 'axe',   might: 10, hit: 75, crit: 5, range: [1, 1] },
  bow:    { name: 'Yew Longbow', kind: 'bow',   might: 7, hit: 85, crit: 10, range: [2, 2] },
  tome:   { name: 'Spark Tome',  kind: 'tome',  might: 8, hit: 85, crit: 5,  range: [1, 2] },
  staff:  { name: 'Mend Staff',  kind: 'staff', might: 0, hit: 100, crit: 0, range: [1, 1], heal: 14 },
  fang:   { name: 'Rust Fang',   kind: 'sword', might: 6, hit: 85, crit: 5,  range: [1, 1] },
  pike:   { name: 'Rust Pike',   kind: 'lance', might: 7, hit: 80, crit: 0,  range: [1, 1] },
  hatchet:{ name: 'Rust Hatchet',kind: 'axe',   might: 9, hit: 70, crit: 0,  range: [1, 1] },
  sling:  { name: 'Sling',       kind: 'bow',   might: 6, hit: 80, crit: 5,  range: [2, 2] },
  hex:    { name: 'Hex Charm',   kind: 'tome',  might: 7, hit: 80, crit: 5,  range: [1, 2] },
};

// Unit classes. `glyph` is drawn on the token so silhouettes read at a glance.
export const CLASSES = {
  duelist:  { name: 'Duelist',  glyph: 'S', hp: 26, atk: 9,  def: 5, res: 4, spd: 11, skl: 12, mov: 5, weapon: 'blade' },
  lancer:   { name: 'Lancer',   glyph: 'L', hp: 30, atk: 10, def: 8, res: 3, spd: 7,  skl: 9,  mov: 5, weapon: 'spear' },
  bruiser:  { name: 'Bruiser',  glyph: 'A', hp: 34, atk: 12, def: 6, res: 2, spd: 6,  skl: 7,  mov: 5, weapon: 'maul' },
  archer:   { name: 'Archer',   glyph: 'B', hp: 24, atk: 10, def: 4, res: 4, spd: 10, skl: 13, mov: 5, weapon: 'bow' },
  mage:     { name: 'Mage',     glyph: 'M', hp: 23, atk: 12, def: 3, res: 8, spd: 9,  skl: 10, mov: 5, weapon: 'tome' },
  cleric:   { name: 'Cleric',   glyph: 'C', hp: 24, atk: 8,  def: 4, res: 9, spd: 9,  skl: 8,  mov: 5, weapon: 'staff' },
  raider:   { name: 'Raider',   glyph: 'r', hp: 24, atk: 9,  def: 4, res: 2, spd: 8,  skl: 7,  mov: 5, weapon: 'fang' },
  pikeman:  { name: 'Pikeman',  glyph: 'p', hp: 27, atk: 9,  def: 7, res: 2, spd: 6,  skl: 7,  mov: 4, weapon: 'pike' },
  marauder: { name: 'Marauder', glyph: 'm', hp: 30, atk: 11, def: 5, res: 1, spd: 5,  skl: 6,  mov: 4, weapon: 'hatchet' },
  slinger:  { name: 'Slinger',  glyph: 's', hp: 21, atk: 8,  def: 3, res: 3, spd: 9,  skl: 9,  mov: 5, weapon: 'sling' },
  hexer:    { name: 'Hexer',    glyph: 'h', hp: 21, atk: 10, def: 2, res: 7, spd: 8,  skl: 8,  mov: 4, weapon: 'hex' },
  warlord:  { name: 'Warlord',  glyph: 'W', hp: 40, atk: 14, def: 9, res: 5, spd: 8,  skl: 11, mov: 4, weapon: 'maul' },
};

// The six oathbound heroes who carry through all three maps.
export const HEROES = [
  { id: 'kael',  name: 'Kael',  cls: 'duelist' },
  { id: 'mira',  name: 'Mira',  cls: 'lancer' },
  { id: 'brann', name: 'Brann', cls: 'bruiser' },
  { id: 'sylvi', name: 'Sylvi', cls: 'archer' },
  { id: 'orin',  name: 'Orin',  cls: 'mage' },
  { id: 'tessa', name: 'Tessa', cls: 'cleric' },
];

// Three maps, 14 x 10. `heroes` and `foes` are [x, y] start tiles.
export const MAPS = [
  {
    name: 'Map 1 — The Burned Ford',
    intro: 'Raiders hold the far bank. Cross the bridge, use the forest, and rout them all.',
    rows: [
      '....FF...~~...',
      '..F....F.~~.F.',
      '....H....~~...',
      '.F.......B..F.',
      '....FF...~~...',
      '..*......~~.H.',
      '....H..F.~~...',
      '.F.......B....',
      '....FF...~~.F.',
      '......F..~~...',
    ],
    heroes: [[1, 3], [1, 4], [2, 6], [0, 5], [2, 2], [0, 7]],
    foes: [
      { cls: 'raider', at: [11, 3] }, { cls: 'pikeman', at: [12, 4] },
      { cls: 'marauder', at: [11, 7] }, { cls: 'slinger', at: [13, 2] },
      { cls: 'raider', at: [12, 8] }, { cls: 'hexer', at: [13, 6] },
    ],
  },
  {
    name: 'Map 2 — Shrine of Embers',
    intro: 'The shrine heals whoever stands on it. Take the hill, hold the trees, break the warband.',
    rows: [
      '..FF....##....',
      '.F....H.##.F..',
      '....FF......F.',
      '.H.....*..H...',
      '....F.....F...',
      '..F....HH.....',
      '.....F....FF..',
      '.F......H.....',
      '....FF....F...',
      '..H......*....',
    ],
    heroes: [[1, 8], [2, 9], [0, 7], [3, 8], [1, 6], [2, 7]],
    foes: [
      { cls: 'pikeman', at: [7, 3] }, { cls: 'raider', at: [8, 4] },
      { cls: 'marauder', at: [6, 2] }, { cls: 'slinger', at: [10, 1] },
      { cls: 'hexer', at: [11, 3] }, { cls: 'raider', at: [9, 6] },
      { cls: 'pikeman', at: [12, 5] }, { cls: 'marauder', at: [11, 8] },
    ],
  },
  {
    name: 'Map 3 — The Warlord\'s Gate',
    intro: 'Warlord Vesskar waits behind his wall. Bring the triangle to bear and end the oath.',
    rows: [
      '....F..##..F..',
      '.F.....##.....',
      '...H...##..H..',
      '.......##.....',
      '..FF........F.',
      '.....*..##....',
      '.H......##..F.',
      '....F...##....',
      '..F.....##.H..',
      '......F.##....',
    ],
    heroes: [[1, 4], [2, 5], [1, 6], [0, 3], [2, 7], [0, 6]],
    foes: [
      { cls: 'pikeman', at: [6, 4] }, { cls: 'raider', at: [7, 5] },
      { cls: 'marauder', at: [9, 4] }, { cls: 'slinger', at: [10, 2] },
      { cls: 'hexer', at: [11, 6] }, { cls: 'raider', at: [10, 8] },
      { cls: 'pikeman', at: [12, 5] }, { cls: 'warlord', at: [12, 4], name: 'Vesskar' },
    ],
  },
];
