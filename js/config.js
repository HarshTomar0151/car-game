// Pure data: cars, tracks, tuning. No THREE dependency.

export const ROAD_WIDTH = 24;        // metres
export const LANES = [-8, 0, 8];     // lane centres (lateral, + = right of travel)
export const BARRIER_INSET = 1.15;   // how far inside the road edge the rail sits

export const CARS = [
  { id: 'vortex',  name: 'VORTEX GT',  type: 'HYPERCAR',     topKmh: 300, accel: 9.6,  handling: 2.25, grip: 1.00, nitro: 1.00, mass: 1.0,
    paint: 0xc4161c, accent: 0x15171a, wheelR: 0.385 },
  { id: 'raptor',  name: 'RAPTOR RS',  type: 'MUSCLE COUPE', topKmh: 290, accel: 10.6, handling: 1.90, grip: 0.88, nitro: 1.00, mass: 1.15,
    paint: 0xe0560f, accent: 0xeeeeea, wheelR: 0.40 },
  { id: 'phantom', name: 'PHANTOM X',  type: 'GRAND TOURER', topKmh: 285, accel: 8.8,  handling: 2.10, grip: 1.12, nitro: 1.12, mass: 1.1,
    paint: 0x3c4148, accent: 0xb9bec6, wheelR: 0.395 },
  { id: 'stinger', name: 'STINGER R',  type: 'STREET TUNER',    topKmh: 272, accel: 10.2, handling: 2.60, grip: 1.20, nitro: 0.95, mass: 0.9,
    paint: 0x1546c8, accent: 0x15171a, wheelR: 0.375 },
  { id: 'nova',    name: 'NOVA LMP',   type: 'PROTOTYPE',    topKmh: 315, accel: 8.6,  handling: 2.00, grip: 1.00, nitro: 1.00, mass: 0.95,
    paint: 0xe9ebee, accent: 0xc4161c, wheelR: 0.39 },
  { id: 'aurora', name: 'AURORA SV',  type: 'LUXURY HYPERCAR', topKmh: 305, accel: 9.9,  handling: 2.30, grip: 1.05, nitro: 1.05, mass: 1.0,
    paint: 0xc9a24a, accent: 0x15171a, wheelR: 0.385, cab: 'vortex' },
  { id: 'spectre', name: 'SPECTRE R',  type: 'TRACK WEAPON',    topKmh: 320, accel: 9.0,  handling: 2.10, grip: 1.04, nitro: 1.08, mass: 0.95,
    paint: 0x16181c, accent: 0xd8141c, wheelR: 0.39, cab: 'nova' },
];

export const PAINTS = [0x1546c8, 0xc4161c, 0x3c4148, 0xe0560f, 0xe9ebee, 0xe9b10c, 0x0f4a2e, 0xa9afb6, 0xc9a24a];

export const AI_NAMES = ['RAZOR', 'VIPER', 'NYX', 'KAIRO', 'ECHO', 'BLITZ', 'ZEN', 'TORQUE', 'SABLE', 'JINX', 'ROOK', 'MAKO'];

export const DIFFICULTY = [
  { name: 'ROOKIE', skill: 0.90, rubber: 0.5, aggro: 0.45 },
  { name: 'PRO',    skill: 0.96, rubber: 0.8, aggro: 0.8 },
  { name: 'ELITE',  skill: 1.01, rubber: 1.0, aggro: 1.1 },
];

/* Power-ups. cell = icon position in the atlas, w = how often it appears on track, back = useful when fired backwards. */
export const ITEMS = {
  nitro:  { name: 'NITRO',  color: 0x19c8ff, cell: 0, w: 5, tip: 'Fills the boost meter' },
  shock:  { name: 'SHOCK',  color: 0xffd21f, cell: 1, w: 2, tip: 'Electric fields in front of the leaders' },
  shield: { name: 'SHIELD', color: 0x3dff7a, cell: 2, w: 2, tip: 'Blocks every attack for 7 seconds' },
  blast:  { name: 'BLAST',  color: 0xff3d8b, cell: 3, w: 2, tip: 'Throws every car around you' },
  mine:   { name: 'MINE',   color: 0xff7a1a, cell: 4, w: 3, tip: 'Drop behind, or throw ahead with F', back: true },
  seeker: { name: 'SEEKER', color: 0xff2f2f, cell: 5, w: 3, tip: 'Homing shot at the car ahead', back: true },
  bolt:   { name: 'BOLT',   color: 0x9a6bff, cell: 6, w: 3, tip: 'Three fast straight shots', back: true },
  repair: { name: 'REPAIR', color: 0xd8fff0, cell: 7, w: 1.4, tip: 'Restores car health' },
};

export const TRACKS = [
  {
    id: 'ridge', name: 'SUNSET RIDGE', blurb: 'Golden-hour mountain pass, dust, pines and a rock tunnel', kind: 'ridge',
    seed: 37, lapsDefault: 3,
    pts: [[0,-400,0],[0,-50,0],[-60,300,3],[-250,500,12],[-520,520,24],[-720,380,30],[-740,150,24],[-600,-20,12],[-380,-60,4],[-250,-200,0],[-300,-380,0],[-480,-500,0],[-460,-700,0],[-150,-700,0],[120,-640,0],[150,-520,0]],
    tunnels: [[0.86, 0.915]],
    theme: {
      sky: 'sky_gold', skyK: 3.0, sun: 0xffc07a, sunI: 2.9, sunDir: [-0.60, 0.36, 0.72], disc: 1.6, hazeBand: 9, fog: [0.52, 0.34, 0.20], fogSun: [1.30, 0.72, 0.33], fogDensity: 0.00105, exposure: 0.78,
      dirt: 0xb8987a, grass: 0x868a50, rock: 0xffe2c4, roadDirt: 1.0, asphalt: 0.40, dust: 1.0, wet: 0, night: 0, ambTop: [0.42, 0.36, 0.38], ambBot: [0.30, 0.19, 0.11], fill: 1.7, spec: 1.35,
      accentA: 0xffb35c, accentB: 0xff6a2a, lamp: 0xffc890, green: 0.62,
    },
  },
  {
    id: 'docks', name: 'IRONPORT DOCKS', blurb: 'Bright container port, cranes, long straights, one hairpin', kind: 'docks',
    seed: 23, lapsDefault: 3,
    pts: [[0,-350,0],[0,-100,0],[0,200,0],[30,420,0],[150,540,0],[330,560,0],[480,480,0],[520,330,0],[430,220,0],[280,190,0],[200,120,0],[230,20,0],[340,-40,0],[470,-30,0],[580,-130,0],[590,-290,0],[480,-420,0],[300,-480,0],[120,-470,0]],
    tunnels: [[0.33, 0.40]],
    theme: {
      sky: 'sky_day', skyK: 2.1, sun: 0xffe6c4, sunI: 2.5, sunDir: [0.62, 0.46, 0.50], disc: 0.5, hazeBand: 26, overcast: 0.8, fog: [0.80, 0.72, 0.64], fogSun: [0.96, 0.84, 0.70], fogDensity: 0.0017, exposure: 0.62,
      dirt: 0x9a8f80, grass: 0x7d8450, rock: 0xd8d2c8, roadDirt: 0.55, asphalt: 0.46, dust: 0.45, wet: 0, night: 0, ambTop: [0.62, 0.68, 0.80], ambBot: [0.24, 0.23, 0.21], fill: 0.95, spec: 1.0,
      accentA: 0xff9a40, accentB: 0x4fc3f7, lamp: 0xfff0d0,
    },
  },
  {
    id: 'downtown', name: 'MIDNIGHT DOWNTOWN', blurb: 'Rain-soaked city streets, lit windows, two tunnels', kind: 'city',
    seed: 11, lapsDefault: 3,
    pts: [[0,-300,0],[0,0,0],[40,250,0],[160,420,3],[380,470,6],[560,400,6],[640,230,3],[600,60,0],[480,-60,0],[470,-200,0],[580,-330,0],[560,-520,0],[380,-600,0],[150,-560,0],[60,-440,0]],
    tunnels: [[0.07, 0.125], [0.60, 0.665]],
    theme: {
      sky: 'sky_night', skyK: 0.35, sun: 0xaebfe0, sunI: 0.16, sunDir: [0.36, 0.55, -0.75], disc: 0.12, hazeBand: 10, fog: [0.050, 0.040, 0.044], fogSun: [0.075, 0.066, 0.070], fogDensity: 0.0011, exposure: 1.55,
      dirt: 0x5a5650, grass: 0x3c4030, rock: 0x888888, roadDirt: 0.18, asphalt: 0.30, dust: 0.0, wet: 1, night: 1, ambTop: [0.040, 0.040, 0.052], ambBot: [0.045, 0.034, 0.026], fill: 2.4, spec: 1.4,
      accentA: 0x4fc3f7, accentB: 0xff5a7a, lamp: 0xffb066,
    },
  },
  {
    id: 'chumash', name: 'CHUMASH PASS', blurb: 'Bright midday mountain highway: pine forest, sandstone cliffs, long open bends', kind: 'ridge',
    seed: 52, lapsDefault: 3,
    pts: [[0,-400,0],[0,-50,0],[60,300,3],[250,500,12],[520,520,24],[720,380,30],[740,150,24],[600,-20,12],[380,-60,4],[250,-200,0],[300,-380,0],[480,-500,0],[460,-700,0],[150,-700,0],[-120,-640,0],[-150,-520,0]],
    tunnels: [[0.86, 0.915]],
    theme: {
      sky: 'sky_day', skyK: 2.6, sun: 0xfff3dc, sunI: 3.3, sunDir: [0.55, 0.42, 0.72], disc: 1.5, hazeBand: 12, fog: [0.58, 0.67, 0.78], fogSun: [0.98, 0.90, 0.76], fogDensity: 0.00085, exposure: 0.66,
      dirt: 0xa89478, grass: 0x66803f, rock: 0xe6d6bc, roadDirt: 0.6, asphalt: 0.44, dust: 0.55, wet: 0, night: 0, ambTop: [0.58, 0.66, 0.80], ambBot: [0.27, 0.22, 0.15], fill: 1.1, spec: 1.1,
      accentA: 0xffd27a, accentB: 0x6cc6ff, lamp: 0xfff0d0, green: true,
    },
  },
];

export const QUALITY = [
  // cap = highest screen pixel ratio, scale = highest 3D resolution (adapts down to 0.5 while driving)
  { name: 'LOW', trees: 0.55,    cap: 1.0,  scale: 0.75, hq: 0, bloom: true, rays: false, shadow: 0,    msaa: 0, particles: 0.4,  traffic: 12, racers: 10, lodNear: 0,  mirror: false },
  { name: 'MEDIUM', trees: 0.8, cap: 1.0,  scale: 1.0,  hq: 1, bloom: true, rays: false, shadow: 1024, msaa: 0, particles: 0.65, traffic: 15, racers: 12, lodNear: 0,  mirror: false },
  { name: 'HIGH', trees: 1,   cap: 1.25, scale: 1.0,  hq: 2, bloom: true, rays: true,  shadow: 1536, msaa: 0, particles: 0.9,  traffic: 18, racers: 12, lodNear: 12, mirror: true },
  { name: 'ULTRA', trees: 1,  cap: 1.5,  scale: 1.0,  hq: 3, bloom: true, rays: true,  shadow: 2048, msaa: 4, particles: 1.0,  traffic: 20, racers: 12, lodNear: 18, mirror: true },
];
