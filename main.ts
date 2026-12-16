// Sofa Fluff Denial -- an original cartoon rendered entirely in code.
//
// A golden retriever sits in the crater of an exploded burgundy sofa
// cushion, one paw raised in a solemn oath of innocence, the other
// planted on a trophy mound of stuffing, a puff balanced on its nose.
// The picture is painted back-to-front with signed-distance shapes
// (ellipses, rounded boxes, capsules, polygons) with soft edges and
// dark cartoon outlines, then encoded as a 1024x1024 PNG by hand.
// Output: $MAKEFUN_OUTPUT, else /output/entry.png, else ./entry.png.
// No assets, no network, byte-for-byte deterministic.

import { mkdirSync, writeFileSync } from "node:fs";
import { dirname } from "node:path";
import { deflateSync } from "node:zlib";

const SIZE = 1024;
const canvas = new Float32Array(SIZE * SIZE * 3);

type Colour = [number, number, number];
type Dist = (x: number, y: number) => number;
type Shade = (x: number, y: number) => Colour;

const rgb = (hex: string): Colour => [
  parseInt(hex.slice(1, 3), 16),
  parseInt(hex.slice(3, 5), 16),
  parseInt(hex.slice(5, 7), 16),
];
const blend = (a: Colour, b: Colour, t: number): Colour => [
  a[0] + (b[0] - a[0]) * t,
  a[1] + (b[1] - a[1]) * t,
  a[2] + (b[2] - a[2]) * t,
];
const clamp01 = (v: number): number => (v < 0 ? 0 : v > 1 ? 1 : v);
const flat = (c: Colour): Shade => () => c;
const ramp =
  (top: Colour, bottom: Colour, yTop: number, yBottom: number): Shade =>
  (_x, y) =>
    blend(top, bottom, clamp01((y - yTop) / (yBottom - yTop)));

// Deterministic scatter for airborne stuffing (same fluff every run).
let rngState = 987654321;
const rand = (): number => {
  rngState = (Math.imul(rngState, 1103515245) + 12345) | 0;
  return ((rngState >>> 9) & 0xffffff) / 0x1000000;
};

// --- signed-distance primitives -------------------------------------------
const disc =
  (cx: number, cy: number, r: number): Dist =>
  (x, y) =>
    Math.hypot(x - cx, y - cy) - r;

const oval =
  (cx: number, cy: number, rx: number, ry: number, tilt = 0): Dist =>
  (x, y) => {
    const dx = x - cx;
    const dy = y - cy;
    const cos = Math.cos(tilt);
    const sin = Math.sin(tilt);
    const u = (dx * cos + dy * sin) / rx;
    const v = (-dx * sin + dy * cos) / ry;
    return (Math.hypot(u, v) - 1) * Math.min(rx, ry);
  };

const roundBox =
  (cx: number, cy: number, hw: number, hh: number, r: number): Dist =>
  (x, y) => {
    const qx = Math.abs(x - cx) - (hw - r);
    const qy = Math.abs(y - cy) - (hh - r);
    return (
      Math.hypot(Math.max(qx, 0), Math.max(qy, 0)) +
      Math.min(Math.max(qx, qy), 0) -
      r
    );
  };

const limb =
  (ax: number, ay: number, bx: number, by: number, r: number): Dist =>
  (x, y) => {
    const vx = bx - ax;
    const vy = by - ay;
    const t = clamp01(((x - ax) * vx + (y - ay) * vy) / (vx * vx + vy * vy));
    return Math.hypot(x - ax - vx * t, y - ay - vy * t) - r;
  };

const polygon =
  (pts: [number, number][]): Dist =>
  (x, y) => {
    let nearest = Infinity;
    let inside = false;
    for (let i = 0, j = pts.length - 1; i < pts.length; j = i++) {
      const [xi, yi] = pts[i];
      const [xj, yj] = pts[j];
      const ex = xj - xi;
      const ey = yj - yi;
      const t = clamp01(((x - xi) * ex + (y - yi) * ey) / (ex * ex + ey * ey));
      nearest = Math.min(nearest, Math.hypot(x - xi - ex * t, y - yi - ey * t));
      if (yi > y !== yj > y && x < ((xj - xi) * (y - yi)) / (yj - yi) + xi) {
        inside = !inside;
      }
    }
    return inside ? -nearest : nearest;
  };

const merge =
  (...shapes: Dist[]): Dist =>
  (x, y) =>
    Math.min(...shapes.map((s) => s(x, y)));

// --- painting ---------------------------------------------------------------
const INK = rgb("#37241c");

function paint(
  box: [number, number, number, number],
  dist: Dist,
  shade: Shade,
  alpha = 1,
): void {
  const x0 = Math.max(0, Math.floor(box[0]));
  const y0 = Math.max(0, Math.floor(box[1]));
  const x1 = Math.min(SIZE - 1, Math.ceil(box[2]));
  const y1 = Math.min(SIZE - 1, Math.ceil(box[3]));
  for (let y = y0; y <= y1; y++) {
    for (let x = x0; x <= x1; x++) {
      const cover = clamp01(0.5 - dist(x + 0.5, y + 0.5)) * alpha;
      if (cover <= 0) continue;
      const c = shade(x + 0.5, y + 0.5);
      const i = (y * SIZE + x) * 3;
      canvas[i] += (c[0] - canvas[i]) * cover;
      canvas[i + 1] += (c[1] - canvas[i + 1]) * cover;
      canvas[i + 2] += (c[2] - canvas[i + 2]) * cover;
    }
  }
}

// A filled shape with an ink outline of the given width (0 = none).
function form(
  box: [number, number, number, number],
  dist: Dist,
  shade: Shade,
  outline = 4,
  alpha = 1,
): void {
  if (outline > 0) {
    paint(box, (x, y) => dist(x, y) - outline, flat(INK), alpha);
  }
  paint(box, dist, shade, alpha);
}

const around = (
  cx: number,
  cy: number,
  r: number,
): [number, number, number, number] => [cx - r - 8, cy - r - 8, cx + r + 8, cy + r + 8];

// One cloud of sofa stuffing: overlapping lobes, shaded white to blue-grey.
function puff(cx: number, cy: number, s: number, outline = 3): void {
  const lobes: Dist[] = [disc(cx, cy, s * 0.6)];
  for (let i = 0; i < 6; i++) {
    const a = (i / 6) * Math.PI * 2 + cx * 0.017 + cy * 0.011;
    lobes.push(disc(cx + Math.cos(a) * s * 0.48, cy + Math.sin(a) * s * 0.34, s * 0.5));
  }
  form(
    around(cx, cy, s * 1.3),
    merge(...lobes),
    ramp(rgb("#ffffff"), rgb("#d7dfea"), cy - s, cy + s),
    outline,
  );
}

// --- palette ------------------------------------------------------------------
const SOFA_HI = rgb("#b04a58");
const SOFA = rgb("#93303f");
const SOFA_LO = rgb("#6d1f2d");
const GOLD_HI = rgb("#f9d488");
const GOLD = rgb("#f0ae52");
const GOLD_LO = rgb("#cf8527");
const EAR = rgb("#b96f1e");
const CREAM = rgb("#fff3da");
const PAD = rgb("#cf8271");

// --- room ---------------------------------------------------------------------
paint([0, 0, SIZE, 742], (_x, y) => y - 742, ramp(rgb("#d8ecdd"), rgb("#a8cfb6"), 0, 742));
paint([0, 730, SIZE, SIZE], (_x, y) => 730 - y, ramp(rgb("#a9764c"), rgb("#7c5230"), 730, SIZE));
for (let i = 0; i < 6; i++) {
  const y = 762 + i * 44;
  paint([0, y - 4, SIZE, y + 4], limb(-10, y, SIZE + 10, y, 2), flat(rgb("#6f4626")), 0.45);
}
paint([0, 724, SIZE, 740], limb(-10, 732, SIZE + 10, 732, 5), flat(rgb("#8a5c36")));
// rug with two rings
form([58, 796, 966, 1020], oval(512, 910, 450, 112), flat(rgb("#2e6b66")), 4);
form([128, 824, 896, 996], oval(512, 910, 380, 84), flat(rgb("#3d8a80")), 0);
form([206, 850, 818, 970], oval(512, 910, 302, 58), flat(rgb("#357a72")), 0);

// window, top right, sun outside
form([716, 58, 972, 374], roundBox(844, 216, 124, 152, 12), flat(rgb("#f6ecd4")), 5);
form([738, 82, 950, 350], roundBox(844, 216, 102, 128, 8), ramp(rgb("#aedcf2"), rgb("#e8f6e9"), 88, 344), 0);
form(around(900, 146, 44), disc(900, 146, 34), flat(rgb("#f7c948")), 0);
paint([836, 82, 852, 350], limb(844, 86, 844, 346, 5), flat(rgb("#f6ecd4")));
paint([738, 208, 950, 224], limb(742, 216, 946, 216, 5), flat(rgb("#f6ecd4")));
puff(792, 300, 26, 0);
puff(896, 322, 20, 0);

// crooked puppy portrait, top left
{
  const cx = 172;
  const cy = 202;
  const tilt = 0.12;
  const turn = (x: number, y: number): [number, number] => [
    cx + (x - cx) * Math.cos(tilt) - (y - cy) * Math.sin(tilt),
    cy + (x - cx) * Math.sin(tilt) + (y - cy) * Math.cos(tilt),
  ];
  const frame = ([[84, 106], [260, 106], [260, 298], [84, 298]] as [number, number][]).map(
    (p) => turn(p[0], p[1]),
  );
  const inner = ([[104, 126], [240, 126], [240, 278], [104, 278]] as [number, number][]).map(
    (p) => turn(p[0], p[1]),
  );
  form([52, 74, 292, 330], polygon(frame), flat(rgb("#71471f")), 4);
  form([76, 98, 268, 306], polygon(inner), flat(rgb("#fdf0d2")), 0);
  const [hx, hy] = turn(172, 206);
  for (const s of [-1, 1]) {
    const [ex, ey] = turn(172 + s * 44, 202);
    form(around(ex, ey, 40), oval(ex, ey, 18, 34, s * 0.25), flat(EAR), 3);
  }
  form(around(hx, hy, 66), oval(hx, hy, 48, 44), flat(GOLD_HI), 3.5);
  for (const s of [-1, 1]) {
    const [ex, ey] = turn(172 + s * 18, 196);
    form(around(ex, ey, 12), disc(ex, ey, 6), flat(INK), 0);
  }
  const [nx, ny] = turn(172, 224);
  form(around(nx, ny, 24), oval(nx, ny, 16, 11), flat(rgb("#2d201a")), 0);
}

// soft shadow under the sofa
paint([90, 800, 934, 900], oval(512, 852, 420, 46), flat(rgb("#5d3a20")), 0.35);

// --- sofa -----------------------------------------------------------------------
form([92, 326, 932, 656], roundBox(512, 492, 416, 162, 54), ramp(SOFA_HI, SOFA, 332, 650), 5);
for (const cx of [284, 740]) {
  form([cx - 180, 352, cx + 180, 616], roundBox(cx, 486, 172, 126, 42), ramp(SOFA_HI, SOFA_LO, 358, 610), 4);
  // button tufts on the back cushions
  for (const dx of [-86, 0, 86]) {
    form(around(cx + dx, 470, 12), disc(cx + dx, 470, 7), flat(SOFA_LO), 0);
  }
}
for (const cx of [150, 874]) {
  form([cx - 86, 486, cx + 86, 834], roundBox(cx, 660, 78, 170, 48), ramp(SOFA, SOFA_LO, 492, 826), 5);
  form([cx - 86, 466, cx + 86, 576], oval(cx, 522, 80, 44), flat(SOFA_HI), 4);
}
form([196, 650, 828, 842], roundBox(512, 748, 310, 92, 30), ramp(SOFA, SOFA_LO, 656, 838), 5);
for (const cx of [316, 708]) {
  form([cx - 120, 608, cx + 120, 742], roundBox(cx, 676, 112, 58, 26), ramp(SOFA_HI, SOFA, 614, 736), 4);
}
for (const cx of [222, 802]) {
  form([cx - 26, 812, cx + 26, 876], roundBox(cx, 844, 19, 30, 6), flat(rgb("#5d3a1e")), 4);
}

// --- the exploded centre cushion --------------------------------------------------
const crater: [number, number][] = [
  [376, 650], [418, 612], [462, 644], [512, 606], [562, 642], [606, 610],
  [648, 652], [628, 702], [654, 736], [584, 760], [512, 742], [440, 760],
  [370, 734], [390, 692],
];
form([342, 578, 682, 792], polygon(crater), flat(rgb("#3a101d")), 5);
// stuffing geyser rising behind the dog
puff(402, 614, 66);
puff(512, 582, 80);
puff(622, 616, 66);
puff(452, 648, 58);
puff(572, 650, 58);
puff(512, 656, 64);
puff(350, 538, 54);
puff(674, 538, 54);
puff(322, 604, 44);
puff(702, 604, 44);
// torn flaps peeling outward
const flapL: [number, number][] = [[388, 654], [308, 594], [340, 682], [302, 716], [396, 724]];
const flapR: [number, number][] = [[636, 654], [716, 594], [684, 682], [722, 716], [628, 724]];
form([280, 568, 422, 744], polygon(flapL), ramp(SOFA_HI, SOFA_LO, 594, 724), 4);
form([602, 568, 744, 744], polygon(flapR), ramp(SOFA_HI, SOFA_LO, 594, 724), 4);
// burst stitching along the tear
for (let i = 0; i < 9; i++) {
  const x = 398 + i * 28;
  const y = 642 + (i % 2 === 0 ? -14 : 10);
  paint([x - 14, y - 14, x + 14, y + 14], limb(x - 8, y + 6, x + 8, y - 6, 3), flat(CREAM));
}
// escaped spring, boinging up to the right
for (let i = 0; i < 5; i++) {
  const cx = 682 + i * 19;
  const cy = 600 - i * 28;
  paint(
    [cx - 28, cy - 18, cx + 28, cy + 18],
    (x, y) => Math.abs(oval(cx, cy, 22, 9)(x, y)) - 3.2,
    flat(rgb("#93a1b5")),
  );
}

// --- the dog ------------------------------------------------------------------------
// tail sweeping out to the left
form(
  [224, 644, 474, 816],
  merge(limb(430, 728, 318, 718, 35), limb(318, 718, 250, 646, 28)),
  ramp(GOLD, GOLD_LO, 668, 804),
  5,
);
puff(248, 640, 30, 0);
// haunches and body
for (const cx of [402, 622]) {
  form([cx - 98, 600, cx + 98, 810], oval(cx, 710, 90, 99), ramp(GOLD, GOLD_LO, 612, 804), 5);
}
form([390, 412, 634, 800], oval(512, 610, 116, 182), ramp(GOLD_HI, GOLD, 424, 788), 5);
form([442, 476, 582, 766], oval(512, 624, 64, 132), flat(CREAM), 0);
// a torn flap draped over the right shoulder like a cape
const cape: [number, number][] = [
  [614, 538], [696, 600], [674, 690], [718, 744], [618, 756], [594, 642],
];
form([570, 518, 744, 778], polygon(cape), ramp(SOFA_HI, SOFA_LO, 538, 756), 4);
puff(672, 624, 28);
// left foreleg down, paw planted on its trophy mound
form([402, 594, 498, 810], limb(450, 626, 450, 754, 32), ramp(GOLD, GOLD_LO, 620, 794), 5);
puff(450, 796, 54);
form([392, 726, 508, 810], oval(450, 770, 54, 31), flat(GOLD_HI), 4);
for (const dx of [-16, 0, 16]) {
  paint([450 + dx - 6, 748, 450 + dx + 6, 788], limb(450 + dx, 754, 450 + dx, 782, 2.6), flat(INK), 0.75);
}
// right foreleg raised high in a solemn oath
form([538, 398, 764, 674], limb(574, 642, 680, 502, 31), ramp(GOLD, GOLD_LO, 478, 652), 5);
form([634, 368, 760, 510], oval(698, 442, 52, 60), flat(GOLD_HI), 4.5);
form(around(698, 462, 32), oval(698, 462, 25, 20), flat(PAD), 3);
for (const [dx, dy] of [[-31, -35], [-10, -46], [13, -46], [32, -33]] as const) {
  form(around(698 + dx, 444 + dy, 17), oval(698 + dx, 444 + dy, 10, 13), flat(PAD), 2.5);
}
// ears, long and slightly tilted
for (const s of [-1, 1]) {
  const cx = 512 + s * 108;
  form(
    [cx - 66, 292, cx + 66, 578],
    merge(oval(cx, 416, 52, 112, s * 0.14), disc(cx - s * 8, 518, 41)),
    ramp(EAR, rgb("#9c5c16"), 302, 540),
    5,
  );
}
// oath emphasis: short arcs radiating from the raised paw, wag arcs at
// the tail, and a slightly crooked halo of innocence above the head
for (const [ax, ay, bx, by] of [
  [770, 392, 806, 362],
  [782, 452, 824, 452],
  [762, 512, 798, 542],
] as const) {
  paint([ax - 8, ay - 40, bx + 8, by + 40], limb(ax, ay, bx, by, 5), flat(rgb("#e8a13a")));
}
for (const r of [58, 84]) {
  paint(
    [196, 566, 330, 700],
    (x, y) => (x > 268 || y > 664 ? 99 : Math.abs(Math.hypot(x - 286, y - 664) - r) - 4),
    flat(rgb("#e8a13a")),
    0.8,
  );
}
paint(
  [420, 196, 604, 268],
  (x, y) => Math.abs(oval(512, 232, 76, 20, -0.07)(x, y)) - 6,
  flat(rgb("#f7c948")),
);
// head held high
form([382, 244, 642, 520], oval(512, 386, 126, 122), ramp(GOLD_HI, GOLD, 260, 504), 5);
// muzzle, nose, and a small flat mouth with one smug corner
form([434, 380, 590, 520], oval(512, 454, 74, 58), flat(CREAM), 4);
form([468, 394, 556, 464], oval(512, 430, 36, 25), flat(rgb("#2d201a")), 0);
form([484, 400, 524, 434], oval(503, 416, 13, 8), flat(rgb("#77635a")), 0);
paint([458, 458, 566, 516], limb(512, 454, 512, 476, 3.4), flat(INK));
paint(
  [458, 458, 566, 516],
  (x, y) => (y < 480 ? 99 : Math.abs(Math.hypot(x - 512, y - 454) - 35) - 3.4),
  flat(INK),
);
// half-lidded eyes, pupils slid away from the wreckage
for (const s of [-1, 1]) {
  const cx = 512 + s * 58;
  const cy = 362;
  form([cx - 31, cy - 27, cx + 31, cy + 27], oval(cx, cy, 25, 20), flat(rgb("#ffffff")), 3.5);
  form([cx - 17, cy - 17, cx + 25, cy + 17], disc(cx + s * 10, cy + 2, 11), flat(rgb("#2d201a")), 0);
  form([cx - 7, cy - 13, cx + 19, cy + 7], disc(cx + s * 14, cy - 3, 3.6), flat(rgb("#ffffff")), 0);
  form(
    [cx - 33, cy - 35, cx + 33, cy + 9],
    (x, y) => Math.max(oval(cx, cy, 27, 22)(x, y), y - (cy - 4)),
    flat(GOLD),
    0,
  );
  paint([cx - 33, cy - 17, cx + 33, cy + 7], limb(cx - 25, cy - 4, cx + 25, cy - 4, 3.6), flat(INK));
  paint([cx - 35, cy - 60, cx + 35, cy - 29], limb(cx - 25, cy - 41, cx + 23, cy - 50, 5), flat(GOLD_LO));
}
// evidence, unacknowledged: a puff on the nose, one on the head
puff(512, 406, 22);
puff(498, 256, 34);

// --- foreground wreckage --------------------------------------------------------------
for (const s of [-1, 1]) {
  const cx = 512 + s * 188;
  const shard: [number, number][] = [
    [cx - s * 100, 748], [cx - s * 59, 692], [cx - s * 30, 734],
    [cx + s * 8, 686], [cx + s * 37, 732], [cx + s * 82, 702],
    [cx + s * 96, 768], [cx + s * 41, 798], [cx - s * 47, 800],
    [cx - s * 96, 788],
  ];
  form([cx - 114, 664, cx + 114, 818], polygon(shard), ramp(SOFA_HI, SOFA_LO, 686, 800), 5);
  for (let i = 0; i < 5; i++) {
    const x = cx - s * 73 + s * i * 36;
    const y = 720 - (i % 2) * 16;
    paint([x - 14, y - 14, x + 14, y + 14], limb(x - 8, y + 5, x + 8, y - 5, 3.2), flat(CREAM));
  }
  puff(cx + s * 33, 758, 35);
  puff(cx - s * 55, 776, 29);
}

// --- stuffing everywhere ----------------------------------------------------------------
for (let i = 0; i < 26; i++) {
  const x = 64 + rand() * 896;
  const y = 82 + rand() * 562;
  if (Math.abs(x - 512) < 160 && y > 228 && y < 562) continue; // keep the face clear
  if (x > 702 && y < 382) continue; // keep the window readable
  if (x < 292 && y < 332) continue; // keep the portrait readable
  puff(x, y, 12 + rand() * 20);
}
for (const [x, y, s] of [
  [150, 488, 35], [874, 488, 31], [292, 646, 37], [732, 646, 37],
  [236, 562, 27], [790, 548, 29],
] as const) {
  puff(x, y, s);
}
for (let i = 0; i < 22; i++) {
  puff(82 + rand() * 860, 808 + rand() * 176, 16 + rand() * 30);
}
puff(512, 850, 47);
puff(390, 884, 39);
puff(642, 878, 43);
puff(450, 728, 20); // resting on the trophy paw

// gentle vignette
for (let y = 0; y < SIZE; y++) {
  for (let x = 0; x < SIZE; x++) {
    const d = Math.hypot(x - 512, y - 500) / 775;
    const v = clamp01((d - 0.74) / 0.5) * 0.15;
    if (v <= 0) continue;
    const i = (y * SIZE + x) * 3;
    canvas[i] += (52 - canvas[i]) * v;
    canvas[i + 1] += (38 - canvas[i + 1]) * v;
    canvas[i + 2] += (34 - canvas[i + 2]) * v;
  }
}

// --- PNG encoding -------------------------------------------------------------------------
const crcTable = new Int32Array(256);
for (let n = 0; n < 256; n++) {
  let c = n;
  for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
  crcTable[n] = c;
}
function crc32(buf: Buffer): number {
  let c = 0xffffffff;
  for (let i = 0; i < buf.length; i++) {
    c = crcTable[(c ^ buf[i]) & 0xff] ^ (c >>> 8);
  }
  return (c ^ 0xffffffff) >>> 0;
}
function chunk(type: string, data: Buffer): Buffer {
  const head = Buffer.alloc(4);
  head.writeUInt32BE(data.length);
  const body = Buffer.concat([Buffer.from(type, "ascii"), data]);
  const tail = Buffer.alloc(4);
  tail.writeUInt32BE(crc32(body));
  return Buffer.concat([head, body, tail]);
}

const stride = 1 + SIZE * 3;
const raw = Buffer.alloc(SIZE * stride);
for (let y = 0; y < SIZE; y++) {
  raw[y * stride] = 0; // filter: none
  for (let x = 0; x < SIZE; x++) {
    const src = (y * SIZE + x) * 3;
    const dst = y * stride + 1 + x * 3;
    raw[dst] = Math.round(clamp01(canvas[src] / 255) * 255);
    raw[dst + 1] = Math.round(clamp01(canvas[src + 1] / 255) * 255);
    raw[dst + 2] = Math.round(clamp01(canvas[src + 2] / 255) * 255);
  }
}
const ihdr = Buffer.alloc(13);
ihdr.writeUInt32BE(SIZE, 0);
ihdr.writeUInt32BE(SIZE, 4);
ihdr[8] = 8; // bit depth
ihdr[9] = 2; // truecolour RGB
const png = Buffer.concat([
  Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]),
  chunk("IHDR", ihdr),
  chunk("IDAT", deflateSync(raw, { level: 9 })),
  chunk("IEND", Buffer.alloc(0)),
]);

let outPath = process.env.MAKEFUN_OUTPUT ?? "/output/entry.png";
try {
  mkdirSync(dirname(outPath), { recursive: true });
  writeFileSync(outPath, png);
} catch {
  outPath = "./entry.png";
  writeFileSync(outPath, png);
}
console.log(`Sofa fluff denial: wrote ${SIZE}x${SIZE} PNG (${png.length} bytes) to ${outPath}`);
