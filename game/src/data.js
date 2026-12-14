// Ashen Banner — classes, terrain and the three maps of the Cinder Vale campaign.
// All names, places and numbers are original to this game.

// weapon: sword | lance | axe | bow | tome | staff   (sword>axe>lance>sword)
export const CLASSES = {
  knight:   { name: 'Knight',   weapon: 'sword', move: 4, range: [1, 1], hp: 32, atk: 11, def: 6, res: 2, spd: 6,  colour: '#4a6fa5', trim: '#d8e4f2', glyph: '♞' },
  cavalier: { name: 'Cavalier', weapon: 'lance', move: 6, range: [1, 1], hp: 27, atk: 10, def: 4, res: 2, spd: 9,  colour: '#7a4a8c', trim: '#e6d4f2', glyph: '♘' },
  archer:   { name: 'Archer',   weapon: 'bow',   move: 4, range: [2, 3], hp: 21, atk: 10, def: 2, res: 2, spd: 8,  colour: '#3f7d4e', trim: '#d8ecd8', glyph: '➶' },
  mage:     { name: 'Mage',     weapon: 'tome',  move: 4, range: [1, 2], hp: 19, atk: 13, def: 1, res: 5, spd: 7,  colour: '#b8543f', trim: '#f7ddc8', glyph: '✦' },
  cleric:   { name: 'Cleric',   weapon: 'staff', move: 4, range: [1, 2], hp: 20, atk: 7,  def: 2, res: 6, spd: 7,  colour: '#e8e2d4', trim: '#c9a86a', glyph: '✚', heal: 12 },
  rogue:    { name: 'Rogue',    weapon: 'sword', move: 5, range: [1, 1], hp: 23, atk: 9,  def: 3, res: 3, spd: 12, colour: '#3d4a5c', trim: '#a8c4d8', glyph: '☾', crit: 18 },
  brigand:  { name: 'Brigand',  weapon: 'axe',   move: 4, range: [1, 1], hp: 28, atk: 11, def: 3, res: 1, spd: 6,  colour: '#8c3a2e', trim: '#e8c8b8', glyph: '⚔' },
  spearman: { name: 'Spearman', weapon: 'lance', move: 4, range: [1, 1], hp: 26, atk: 10, def: 5, res: 1, spd: 5,  colour: '#6e3a3a', trim: '#dcc0b0', glyph: '♟' },
  bowman:   { name: 'Bowman',   weapon: 'bow',   move: 4, range: [2, 3], hp: 20, atk: 9,  def: 2, res: 1, spd: 7,  colour: '#7d5a2e', trim: '#ecd8ae', glyph: '➶' },
  acolyte:  { name: 'Acolyte',  weapon: 'tome',  move: 4, range: [1, 2], hp: 18, atk: 12, def: 1, res: 4, spd: 6,  colour: '#5c2e4a', trim: '#e0bcd4', glyph: '✦' },
  warlord:  { name: 'Warlord',  weapon: 'axe',   move: 4, range: [1, 1], hp: 44, atk: 15, def: 7, res: 3, spd: 8,  colour: '#2e2a33', trim: '#f0c75e', glyph: '♜', crit: 10 },
};

// terrain: move cost (99 = impassable), defence bonus, avoid bonus, heal at turn start
export const TERRAIN = {
  '.': { name: 'Plain',   cost: 1,  def: 0, avoid: 0,  heal: 0 },
  'F': { name: 'Forest',  cost: 2,  def: 1, avoid: 20, heal: 0 },
  'H': { name: 'Hill',    cost: 2,  def: 1, avoid: 10, heal: 0, rangeBonus: 1 },
  'W': { name: 'River',   cost: 99, def: 0, avoid: 0,  heal: 0 },
  '=': { name: 'Bridge',  cost: 1,  def: 0, avoid: 0,  heal: 0 },
  'T': { name: 'Fort',    cost: 2,  def: 2, avoid: 15, heal: 5 },
  'V': { name: 'Village', cost: 1,  def: 1, avoid: 10, heal: 3 },
  'M': { name: 'Crags',   cost: 99, def: 0, avoid: 0,  heal: 0 },
  'R': { name: 'Road',    cost: 1,  def: 0, avoid: 0,  heal: 0 },
};

export const PARTY = [
  { name: 'Ser Branna', cls: 'knight' },
  { name: 'Tomas',      cls: 'cavalier' },
  { name: 'Wren',       cls: 'archer' },
  { name: 'Old Fenwick', cls: 'mage' },
  { name: 'Sister Lio', cls: 'cleric' },
  { name: 'Pell',       cls: 'rogue' },
];

// 12 x 9 maps. Party deploys at `deploy` tiles in PARTY order; enemies list
// [class, name, x, y]. Objective: 'rout' (defeat all) or 'boss'.
export const MAPS = [
  {
    name: 'Map 1 — The Cinder Ford',
    objective: 'rout',
    objectiveText: 'Rout the raiders at the ford',
    intro: 'Raiders hold the bridge over the Ashwater. Drive them off, banner-bearer.',
    grid: [
      '....F..W..F.',
      '.FF....W....',
      '....H..W.F..',
      '..R.RR===.F.',
      '.V.R...W....',
      '....F..W..H.',
      '.F.....W....',
      '....H..W.F..',
      '..F....W....',
    ],
    deploy: [[1, 3], [0, 4], [1, 5], [0, 2], [0, 6], [2, 4]],
    enemies: [
      ['brigand', 'Raider', 8, 3],
      ['spearman', 'Raider', 9, 4],
      ['bowman', 'Raider', 10, 2],
      ['brigand', 'Raider', 9, 6],
      ['acolyte', 'Hexer', 11, 4],
      ['spearman', 'Raider', 8, 5],
    ],
  },
  {
    name: 'Map 2 — Ashwood Ambush',
    objective: 'rout',
    objectiveText: 'Survive the ambush — rout every foe',
    intro: 'The Ashwood is quiet. Too quiet. Shields up: they come from the trees.',
    grid: [
      'FF.F..H..F.F',
      'F...F....F..',
      '..F..TT..F.F',
      '.F..F..F....',
      '....F..F.H..',
      'H..F....F...',
      '..F..VV..F..',
      '.F....F...F.',
      'F..H..F..F.F',
    ],
    deploy: [[5, 4], [4, 5], [6, 5], [5, 6], [4, 4], [7, 4]],
    enemies: [
      ['brigand', 'Ambusher', 1, 1],
      ['bowman', 'Ambusher', 0, 4],
      ['spearman', 'Ambusher', 2, 7],
      ['acolyte', 'Hexer', 10, 1],
      ['brigand', 'Ambusher', 11, 4],
      ['bowman', 'Ambusher', 10, 7],
      ['spearman', 'Ambusher', 6, 0],
      ['brigand', 'Ambusher', 5, 8],
    ],
  },
  {
    name: 'Map 3 — Bannerfall Keep',
    objective: 'boss',
    objectiveText: 'Defeat Warlord Brakka',
    intro: 'Brakka waits in his keep. Take the fort, end the raiding season.',
    grid: [
      'M...F...F..M',
      '..F..R...F..',
      '....RRR.....',
      '.F..RTR..H..',
      '...RRRRR....',
      '.H..RTR..F..',
      '....RRR.....',
      '..F..R...F..',
      'M...F.V.F..M',
    ],
    deploy: [[5, 8], [4, 8], [6, 8], [5, 7], [4, 7], [7, 7]],
    enemies: [
      ['warlord', 'Brakka', 5, 3],
      ['spearman', 'Keep Guard', 4, 3],
      ['spearman', 'Keep Guard', 6, 3],
      ['bowman', 'Keep Guard', 3, 2],
      ['acolyte', 'Hexer', 7, 2],
      ['brigand', 'Keep Guard', 4, 5],
      ['brigand', 'Keep Guard', 6, 5],
      ['bowman', 'Keep Guard', 8, 4],
    ],
  },
];

export const TRIANGLE = { sword: 'axe', axe: 'lance', lance: 'sword' };
