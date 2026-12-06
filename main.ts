// Rubik's Cube solver — Herbert Kociemba's two-phase algorithm, written from
// scratch for make.fun's "Build the best Rubik's Cube solver, 6 December 2026".
// One program answers all 10 scrambled cubes of a set in a single run.
//
// Design:
//   * Cubie model (corner/edge permutation + orientation). The six face turns
//     are the cube's own geometry, as the kit's generator/subject/cube.mjs
//     defines them.
//   * Phase 1 reaches the subgroup G1 (all edges and corners oriented, the
//     four E-slice edges in the E-slice) by IDA* over three coordinates
//     (twist 2187, flip 2048, slice 495), pruned by two breadth-first tables
//     over coordinate pairs (slice x flip, slice x twist).
//   * Phase 2 solves inside G1 by IDA* over the ten G1 moves, pruned by two
//     more pair tables (E-slice perm x corner perm, E-slice perm x U/D edge
//     perm). Every phase-1 solution found is tried in phase 2; the shortest
//     total wins.
//   * All four pruning tables are generated at runtime by BFS, so the repo
//     ships no tables and stays far under the 1 MiB cap.
//   * Every budget is a node count, never the wall clock, so two runs write
//     byte-identical outputs.
//
// Run: node main.ts  (reads $MAKEFUN_INPUT_DIR, default /input; writes
// $MAKEFUN_OUTPUT_DIR, default /output). Node 22+, no dependencies.

import { mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

// ---------------------------------------------------------------- cube model

const FACES = 'URFDLB';

// The six face turns as cubie permutations and orientation deltas. A cube
// times a turn maps position `to` to the cubie that sat at `cp[to]`, with
// orientation `(co[cp[to]] + coDelta[to]) mod 3` (corners) and the same shape
// mod 2 for edges. Faces U R F D L B, corners URF UFL ULB UBR DFR DLF DBL
// DRB, edges UR UF UL UB DR DF DL DB FR FL BL BR.
interface Turn { cp: number[]; co: number[]; ep: number[]; eo: number[] }
const BASIC: Turn[] = [
  { cp: [3, 0, 1, 2, 4, 5, 6, 7], co: [0, 0, 0, 0, 0, 0, 0, 0], ep: [3, 0, 1, 2, 4, 5, 6, 7, 8, 9, 10, 11], eo: [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0] },
  { cp: [4, 1, 2, 0, 7, 5, 6, 3], co: [2, 0, 0, 1, 1, 0, 0, 2], ep: [8, 1, 2, 3, 11, 5, 6, 7, 4, 9, 10, 0], eo: [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0] },
  { cp: [1, 5, 2, 3, 0, 4, 6, 7], co: [1, 2, 0, 0, 2, 1, 0, 0], ep: [0, 9, 2, 3, 4, 8, 6, 7, 1, 5, 10, 11], eo: [0, 1, 0, 0, 0, 1, 0, 0, 1, 1, 0, 0] },
  { cp: [0, 1, 2, 3, 5, 6, 7, 4], co: [0, 0, 0, 0, 0, 0, 0, 0], ep: [0, 1, 2, 3, 5, 6, 7, 4, 8, 9, 10, 11], eo: [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0] },
  { cp: [0, 2, 6, 3, 4, 1, 5, 7], co: [0, 1, 2, 0, 0, 2, 1, 0], ep: [0, 1, 10, 3, 4, 5, 9, 7, 8, 2, 6, 11], eo: [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0] },
  { cp: [0, 1, 3, 7, 4, 5, 2, 6], co: [0, 0, 1, 2, 0, 0, 2, 1], ep: [0, 1, 2, 11, 4, 5, 6, 10, 8, 9, 3, 7], eo: [0, 0, 0, 1, 0, 0, 0, 1, 0, 0, 1, 1] },
];

interface CubeState { cp: number[]; co: number[]; ep: number[]; eo: number[] }

function solvedCube(): CubeState {
  return { cp: [0, 1, 2, 3, 4, 5, 6, 7], co: [0, 0, 0, 0, 0, 0, 0, 0], ep: [0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11], eo: [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0] };
}

// Compose a turn with a cube state: returns a fresh state.
function applyTurn(c: CubeState, t: Turn): CubeState {
  const cp = new Array<number>(8);
  const co = new Array<number>(8);
  const ep = new Array<number>(12);
  const eo = new Array<number>(12);
  for (let i = 0; i < 8; i++) { cp[i] = c.cp[t.cp[i]]; co[i] = (c.co[t.cp[i]] + t.co[i]) % 3; }
  for (let i = 0; i < 12; i++) { ep[i] = c.ep[t.ep[i]]; eo[i] = (c.eo[t.ep[i]] + t.eo[i]) % 2; }
  return { cp, co, ep, eo };
}

// The 18 moves: move m is face (m / 3 | 0), power (m % 3) + 1 quarter turns.
const MOVE_TURN: Turn[] = [];
for (let m = 0; m < 18; m++) {
  let t: Turn = { cp: [0, 1, 2, 3, 4, 5, 6, 7], co: [0, 0, 0, 0, 0, 0, 0, 0], ep: [0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11], eo: [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0] };
  const face = BASIC[(m / 3) | 0];
  for (let k = 0; k <= m % 3; k++) t = applyTurn(t as CubeState, face) as unknown as Turn;
  MOVE_TURN.push(t);
}

function applyMoves(c: CubeState, moves: number[]): CubeState {
  let s = c;
  for (const m of moves) s = applyTurn(s, MOVE_TURN[m]);
  return s;
}

function isSolved(c: CubeState): boolean {
  for (let i = 0; i < 8; i++) if (c.cp[i] !== i || c.co[i] !== 0) return false;
  for (let i = 0; i < 12; i++) if (c.ep[i] !== i || c.eo[i] !== 0) return false;
  return true;
}

// Facelet layout (Kociemba order U R F D L B, nine facelets a face, read row
// by row as seen from outside). f(face, n) is the 0-based facelet index.
const f = (face: string, n: number): number => 9 * FACES.indexOf(face) + n - 1;
const CORNER_FACELET = [
  [f('U', 9), f('R', 1), f('F', 3)], [f('U', 7), f('F', 1), f('L', 3)],
  [f('U', 1), f('L', 1), f('B', 3)], [f('U', 3), f('B', 1), f('R', 3)],
  [f('D', 3), f('F', 9), f('R', 7)], [f('D', 1), f('L', 9), f('F', 7)],
  [f('D', 7), f('B', 9), f('L', 7)], [f('D', 9), f('R', 9), f('B', 7)],
];
const EDGE_FACELET = [
  [f('U', 6), f('R', 2)], [f('U', 8), f('F', 2)], [f('U', 4), f('L', 2)], [f('U', 2), f('B', 2)],
  [f('D', 6), f('R', 8)], [f('D', 2), f('F', 8)], [f('D', 4), f('L', 8)], [f('D', 8), f('B', 8)],
  [f('F', 6), f('R', 4)], [f('F', 4), f('L', 6)], [f('B', 6), f('L', 4)], [f('B', 4), f('R', 6)],
];
const CORNER_COLOR = ['URF', 'UFL', 'ULB', 'UBR', 'DFR', 'DLF', 'DBL', 'DRB'];
const EDGE_COLOR = ['UR', 'UF', 'UL', 'UB', 'DR', 'DF', 'DL', 'DB', 'FR', 'FL', 'BL', 'BR'];

// The cube a 54-letter facelet string names, or null when it names none.
function fromFacelets(s: string): CubeState | null {
  if (!/^[URFDLB]{54}$/.test(s)) return null;
  for (let i = 0; i < 6; i++) if (s[9 * i + 4] !== FACES[i]) return null;
  const c = solvedCube();
  const seenC = new Set<number>();
  for (let i = 0; i < 8; i++) {
    let ori = 0;
    while (ori < 3 && s[CORNER_FACELET[i][ori]] !== 'U' && s[CORNER_FACELET[i][ori]] !== 'D') ori++;
    if (ori === 3) return null;
    const col1 = s[CORNER_FACELET[i][(ori + 1) % 3]];
    const col2 = s[CORNER_FACELET[i][(ori + 2) % 3]];
    const j = CORNER_COLOR.findIndex((cc) => cc[0] === s[CORNER_FACELET[i][ori]] && cc[1] === col1 && cc[2] === col2);
    if (j < 0 || seenC.has(j)) return null;
    seenC.add(j);
    c.cp[i] = j;
    c.co[i] = ori;
  }
  const seenE = new Set<number>();
  for (let i = 0; i < 12; i++) {
    const a = s[EDGE_FACELET[i][0]];
    const b = s[EDGE_FACELET[i][1]];
    let j = EDGE_COLOR.findIndex((ec) => ec[0] === a && ec[1] === b);
    let o = 0;
    if (j < 0) {
      j = EDGE_COLOR.findIndex((ec) => ec[0] === b && ec[1] === a);
      o = 1;
    }
    if (j < 0 || seenE.has(j)) return null;
    seenE.add(j);
    c.ep[i] = j;
    c.eo[i] = o;
  }
  return c;
}

const moveName = (m: number): string => FACES[(m / 3) | 0] + ['', '2', "'"][m % 3];

// ---------------------------------------------------------------- coordinates

// Binomial coefficients C(n, k) for n <= 12.
const CNK: number[][] = [];
for (let n = 0; n <= 12; n++) {
  CNK.push([]);
  for (let k = 0; k <= 12; k++) CNK[n].push(k === 0 || k === n ? 1 : k > n ? 0 : CNK[n - 1][k - 1] + CNK[n - 1][k]);
}

// Lehmer code of a permutation of 0..n-1.
function permIndex(p: number[]): number {
  let idx = 0;
  for (let i = 0; i < p.length; i++) {
    let smaller = 0;
    for (let j = i + 1; j < p.length; j++) if (p[j] < p[i]) smaller++;
    idx = idx * (p.length - i) + smaller;
  }
  return idx;
}

function permFromIndex(idx: number, n: number): number[] {
  const avail = Array.from({ length: n }, (_, i) => i);
  const out = new Array<number>(n);
  let rest = idx;
  for (let i = n - 1; i >= 0; i--) {
    const f = fact(i);
    const q = Math.floor(rest / f);
    rest -= q * f;
    out[n - 1 - i] = avail.splice(q, 1)[0];
  }
  return out;
}

const FACT = [1, 1, 2, 6, 24, 120, 720, 5040, 40320];
function fact(n: number): number { return FACT[n]; }

// Corner twist: base-3 number of co[0..6]; co[7] follows from the sum.
function twistOf(co: number[]): number {
  let idx = 0;
  for (let i = 0; i < 7; i++) idx = idx * 3 + co[i];
  return idx;
}

function coOfTwist(idx: number): number[] {
  const co = new Array<number>(8);
  let sum = 0;
  for (let i = 6; i >= 0; i--) { co[i] = idx % 3; idx = (idx / 3) | 0; sum += co[i]; }
  co[7] = (3 - (sum % 3)) % 3;
  return co;
}

// Edge flip: base-2 number of eo[0..10]; eo[11] follows from parity.
function flipOf(eo: number[]): number {
  let idx = 0;
  for (let i = 0; i < 11; i++) idx = idx * 2 + eo[i];
  return idx;
}

function eoOfFlip(idx: number): number[] {
  const eo = new Array<number>(12);
  let sum = 0;
  for (let i = 10; i >= 0; i--) { eo[i] = idx % 2; idx = (idx / 2) | 0; sum += eo[i]; }
  eo[11] = sum % 2;
  return eo;
}

// E-slice coordinate: combination index of the positions holding the four
// E-slice edges (pieces FR FL BL BR, numbers 8..11).
function sliceOf(ep: number[]): number {
  const pos: number[] = [];
  for (let i = 0; i < 12; i++) if (ep[i] >= 8) pos.push(i);
  return CNK[pos[0]][1] + CNK[pos[1]][2] + CNK[pos[2]][3] + CNK[pos[3]][4];
}

function epOfSlice(idx: number): number[] {
  const pos = new Array<number>(4);
  let rem = idx;
  for (let k = 3; k >= 0; k--) {
    let p = k;
    while (CNK[p + 1][k + 1] <= rem) p++;
    pos[k] = p;
    rem -= CNK[p][k + 1];
  }
  const ep = new Array<number>(12);
  const rest: number[] = [];
  for (let i = 0; i < 8; i++) rest.push(i);
  const slicePieces = [8, 9, 10, 11];
  let si = 0;
  for (let i = 0; i < 12; i++) {
    if (si < 4 && pos[si] === i) { ep[i] = slicePieces[si]; si++; }
    else ep[i] = rest.shift() as number;
  }
  return ep;
}

// ------------------------------------------------------------ move tables

// Flat move tables: table[coord * nMoves + move] -> next coord.
function buildTwistMove(): Uint16Array {
  const t = new Uint16Array(2187 * 18);
  for (let c = 0; c < 2187; c++) {
    const co = coOfTwist(c);
    for (let m = 0; m < 18; m++) {
      const tr = MOVE_TURN[m];
      const nc = new Array<number>(8);
      for (let i = 0; i < 8; i++) nc[i] = (co[tr.cp[i]] + tr.co[i]) % 3;
      t[c * 18 + m] = twistOf(nc);
    }
  }
  return t;
}

function buildFlipMove(): Uint16Array {
  const t = new Uint16Array(2048 * 18);
  for (let c = 0; c < 2048; c++) {
    const eo = eoOfFlip(c);
    for (let m = 0; m < 18; m++) {
      const tr = MOVE_TURN[m];
      const ne = new Array<number>(12);
      for (let i = 0; i < 12; i++) ne[i] = (eo[tr.ep[i]] + tr.eo[i]) % 2;
      t[c * 18 + m] = flipOf(ne);
    }
  }
  return t;
}

function buildSliceMove(): Uint16Array {
  const t = new Uint16Array(495 * 18);
  for (let c = 0; c < 495; c++) {
    const ep = epOfSlice(c);
    for (let m = 0; m < 18; m++) {
      const tr = MOVE_TURN[m];
      const ne = new Array<number>(12);
      for (let i = 0; i < 12; i++) ne[i] = ep[tr.ep[i]];
      t[c * 18 + m] = sliceOf(ne);
    }
  }
  return t;
}

// Phase-2 moves: U U2 U' D D2 D' R2 F2 L2 B2 (numbers 0 1 2 9 10 11 4 7 13 16).
const P2_MOVES = [0, 1, 2, 9, 10, 11, 4, 7, 13, 16];

function buildCpMove(): Uint16Array {
  const t = new Uint16Array(40320 * 10);
  for (let c = 0; c < 40320; c++) {
    const cp = permFromIndex(c, 8);
    for (let mi = 0; mi < 10; mi++) {
      const tr = MOVE_TURN[P2_MOVES[mi]];
      const nc = new Array<number>(8);
      for (let i = 0; i < 8; i++) nc[i] = cp[tr.cp[i]];
      t[c * 10 + mi] = permIndex(nc);
    }
  }
  return t;
}

function buildEp8Move(): Uint16Array {
  const t = new Uint16Array(40320 * 10);
  for (let c = 0; c < 40320; c++) {
    const p8 = permFromIndex(c, 8);
    const ep = p8.concat([8, 9, 10, 11]);
    for (let mi = 0; mi < 10; mi++) {
      const tr = MOVE_TURN[P2_MOVES[mi]];
      const ne = new Array<number>(12);
      for (let i = 0; i < 12; i++) ne[i] = ep[tr.ep[i]];
      t[c * 10 + mi] = permIndex(ne.slice(0, 8));
    }
  }
  return t;
}

function buildEsliceMove(): Uint8Array {
  const t = new Uint8Array(24 * 10);
  for (let c = 0; c < 24; c++) {
    const p4 = permFromIndex(c, 4);
    const ep = [0, 1, 2, 3, 4, 5, 6, 7].concat(p4.map((x) => x + 8));
    for (let mi = 0; mi < 10; mi++) {
      const tr = MOVE_TURN[P2_MOVES[mi]];
      const ne = new Array<number>(12);
      for (let i = 0; i < 12; i++) ne[i] = ep[tr.ep[i]];
      t[c * 10 + mi] = permIndex(ne.slice(8).map((x) => x - 8));
    }
  }
  return t;
}

// ------------------------------------------------------------ pruning tables

// BFS distances from `root` over a pair of coordinates. `step(a, b, m)` gives
// the next pair; tables are exact distances in the quotient space, hence
// admissible heuristics.
function bfsPair(nA: number, nB: number, nMoves: number, root: number, step: (a: number, b: number, m: number) => [number, number]): Uint8Array {
  const n = nA * nB;
  const dist = new Uint8Array(n);
  dist.fill(255);
  const queue = new Int32Array(n);
  dist[root] = 0;
  queue[0] = root;
  let head = 0;
  let tail = 1;
  while (head < tail) {
    const s = queue[head++];
    const d = dist[s] + 1;
    const a = (s / nB) | 0;
    const b = s % nB;
    for (let m = 0; m < nMoves; m++) {
      const [na, nb] = step(a, b, m);
      const ns = na * nB + nb;
      if (dist[ns] === 255) { dist[ns] = d; queue[tail++] = ns; }
    }
  }
  return dist;
}

// ------------------------------------------------------------ solver

// Budgets are node counts, never wall time: deterministic by construction.
const P1_NODE_BUDGET = 300000000;
const P1_SOLUTIONS_PER_DEPTH = 20000;
const P1_MAX_DEPTH = 12;
const P2_NODE_BUDGET = 30000000;
const P2_MAX_DEPTH = 18;

let TWIST_MOVE: Uint16Array;
let FLIP_MOVE: Uint16Array;
let SLICE_MOVE: Uint16Array;
let CP_MOVE: Uint16Array;
let EP8_MOVE: Uint16Array;
let ESLICE_MOVE: Uint8Array;
let SLICE_FLIP: Uint8Array;
let SLICE_TWIST: Uint8Array;
let ESLICE_CP: Uint8Array;
let ESLICE_EP8: Uint8Array;

function buildTables(): void {
  TWIST_MOVE = buildTwistMove();
  FLIP_MOVE = buildFlipMove();
  SLICE_MOVE = buildSliceMove();
  CP_MOVE = buildCpMove();
  EP8_MOVE = buildEp8Move();
  ESLICE_MOVE = buildEsliceMove();
  // The solved cube has slice coordinate 494 (E-slice edges in positions
  // 8..11), so the phase-1 pair tables are rooted there, not at 0.
  SLICE_FLIP = bfsPair(495, 2048, 18, 494 * 2048, (s, fl, m) => [SLICE_MOVE[s * 18 + m], FLIP_MOVE[fl * 18 + m]]);
  SLICE_TWIST = bfsPair(495, 2187, 18, 494 * 2187, (s, tw, m) => [SLICE_MOVE[s * 18 + m], TWIST_MOVE[tw * 18 + m]]);
  ESLICE_CP = bfsPair(24, 40320, 10, 0, (e, cp, mi) => [ESLICE_MOVE[e * 10 + mi], CP_MOVE[cp * 10 + mi]]);
  ESLICE_EP8 = bfsPair(24, 40320, 10, 0, (e, ep, mi) => [ESLICE_MOVE[e * 10 + mi], EP8_MOVE[ep * 10 + mi]]);
}

// Phase-2 IDA*: shortest sequence of G1 moves solving (cp, ep8, eslice),
// at most maxLen moves, within the node budget. Null when none found.
function searchPhase2(cp0: number, ep0: number, es0: number, maxLen: number): number[] | null {
  let nodes = 0;
  let aborted = false;
  const seq: number[] = [];
  function dfs(cp: number, ep: number, es: number, depth: number, bound: number, prevFace: number): boolean {
    if (aborted) return false;
    if (++nodes > P2_NODE_BUDGET) { aborted = true; return false; }
    if (cp === 0 && ep === 0 && es === 0) return true;
    if (depth === bound) return false;
    const h = Math.max(ESLICE_CP[es * 40320 + cp], ESLICE_EP8[es * 40320 + ep]);
    if (depth + h > bound) return false;
    for (let mi = 0; mi < 10; mi++) {
      const m = P2_MOVES[mi];
      const face = (m / 3) | 0;
      if (face === prevFace) continue;
      seq.push(m);
      if (dfs(CP_MOVE[cp * 10 + mi], EP8_MOVE[ep * 10 + mi], ESLICE_MOVE[es * 10 + mi], depth + 1, bound, face)) return true;
      seq.pop();
      if (aborted) return false;
    }
    return false;
  }
  const h0 = Math.max(ESLICE_CP[es0 * 40320 + cp0], ESLICE_EP8[es0 * 40320 + ep0]);
  for (let bound = h0; bound <= maxLen; bound++) {
    seq.length = 0;
    nodes = 0;
    aborted = false;
    if (dfs(cp0, ep0, es0, 0, bound, -1)) return seq.slice();
    if (aborted) return null;
  }
  return null;
}

// Solve one cube. Returns the move sequence, or null when the budgets ran
// out without any solution (does not happen at these budgets: phase 1 needs
// at most 12 moves, phase 2 at most 18).
function solveCube(facelets: string): number[] | null {
  const start = fromFacelets(facelets);
  if (start === null) return null;
  if (isSolved(start)) return [];
  const t0 = twistOf(start.co);
  const f0 = flipOf(start.eo);
  const s0 = sliceOf(start.ep);
  let best = 99;
  let bestSeq: number[] | null = null;
  let p1Nodes = 0;
  let p1Aborted = false;
  let solutionsThisBound = 0;
  const p1seq: number[] = [];

  function dfsP1(tw: number, fl: number, sl: number, depth: number, bound: number, prevFace: number): boolean {
    if (p1Aborted) return false;
    if (++p1Nodes > P1_NODE_BUDGET) { p1Aborted = true; return false; }
    const h = Math.max(SLICE_FLIP[sl * 2048 + fl], SLICE_TWIST[sl * 2187 + tw]);
    if (h === 0) {
      solutionsThisBound++;
      const end = applyMoves(start, p1seq);
      const maxLen = Math.min(P2_MAX_DEPTH, best - p1seq.length - 1);
      if (maxLen >= 0) {
        const p2 = searchPhase2(permIndex(end.cp), permIndex(end.ep.slice(0, 8)), permIndex(end.ep.slice(8).map((x) => x - 8)), maxLen);
        if (p2 !== null) {
          best = p1seq.length + p2.length;
          bestSeq = p1seq.concat(p2);
        }
      }
      return true;
    }
    if (depth === bound) return true;
    if (depth + h > bound) return true;
    for (let m = 0; m < 18; m++) {
      const face = (m / 3) | 0;
      if (face === prevFace) continue;
      p1seq.push(m);
      if (!dfsP1(TWIST_MOVE[tw * 18 + m], FLIP_MOVE[fl * 18 + m], SLICE_MOVE[sl * 18 + m], depth + 1, bound, face)) return false;
      p1seq.pop();
      if (solutionsThisBound >= P1_SOLUTIONS_PER_DEPTH) return true;
      if (p1Aborted) return false;
    }
    return true;
  }

  const h0 = Math.max(SLICE_FLIP[s0 * 2048 + f0], SLICE_TWIST[s0 * 2187 + t0]);
  for (let bound = h0; bound <= P1_MAX_DEPTH; bound++) {
    solutionsThisBound = 0;
    p1seq.length = 0;
    dfsP1(t0, f0, s0, 0, bound, -1);
    if (p1Aborted) break;
  }
  return bestSeq;
}

// ---------------------------------------------------------------- main

function main(): void {
  const inputDir = process.env.MAKEFUN_INPUT_DIR ?? '/input';
  const outputDir = process.env.MAKEFUN_OUTPUT_DIR ?? '/output';
  buildTables();
  for (const id of readdirSync(inputDir).sort()) {
    const facelets = readFileSync(join(inputDir, id, 'cube.txt'), 'utf8').trim();
    const seq = solveCube(facelets);
    if (seq === null) throw new Error(`no solution found for ${id}`);
    mkdirSync(join(outputDir, id), { recursive: true });
    writeFileSync(join(outputDir, id, 'solution.txt'), seq.map(moveName).join(' ') + '\n');
  }
}

export { fromFacelets, twistOf, flipOf, sliceOf, permIndex, permFromIndex, coOfTwist, eoOfFlip, epOfSlice, MOVE_TURN, buildTables, solveCube, applyMoves, solvedCube, isSolved, moveName };

if (process.argv[1] !== undefined && process.argv[1].endsWith('main.ts')) main();
