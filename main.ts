// Near-optimal Rubik's Cube solver for make.fun's "Build the best Rubik's Cube solver" (6 December 2026 run).
//
// Method: Kociemba's two-phase decomposition used as a complete search. For a length bound N it enumerates every
// phase-1 prefix of length d1 = h..N that lands in the subgroup H = <U, D, R2, L2, F2, B2> (ending on a quarter turn
// of R, F, L or B) and finishes each with a phase-2 search of at most N - d1 moves. Phase-1 nodes are pruned by
//   - the exact phase-1 distance (symmetry-reduced flip-slice classes x twist, 4 bits an entry) along the U-D axis,
//   - the same distance along the R-L and F-B axes (cube conjugated by the URF diagonal symmetry), and
//   - the exact corner distance (symmetry-reduced corner permutation classes x twist),
// the last three against the whole bound N. Each cube is searched in six views (the cube and its inverse, each with
// each axis as the U-D axis), the phase-1 depth growing across all of them, so a solution whose phase-2 tail is long
// in any view turns up early. When a solution of length T is found the bound drops to T - 1; when a bound is searched
// to its end the best solution is proven optimal. The searches are resumable and share one node budget over the set
// in rounds. Every table is built at start-up and the search is cut by counted nodes, never by the clock, so two
// runs write the same bytes.
import { mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

const IN_DIR = process.env.MAKEFUN_INPUT_DIR ?? '/input';
const OUT_DIR = process.env.MAKEFUN_OUTPUT_DIR ?? '/output';
// Node budget for the whole set (phase-1 plus phase-2 nodes): about 12 s on a fast desktop core, tables included.
const TOTAL_NODES = 500_000_000;

// ---------------------------------------------------------------------------------------------------------------
// Cubie model. Corners URF UFL ULB UBR DFR DLF DBL DRB, edges UR UF UL UB DR DF DL DB FR FL BL BR. Corner
// orientations 3..5 mark mirrored cubes (only symmetries carry them).

function cubie(cp, co, ep, eo) {
  return { cp, co, ep, eo };
}
const ID = () => cubie([0, 1, 2, 3, 4, 5, 6, 7], [0, 0, 0, 0, 0, 0, 0, 0], [0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11], [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0]);

function mul(a, b) {
  const cp = new Array(8), co = new Array(8), ep = new Array(12), eo = new Array(12);
  for (let i = 0; i < 8; i++) {
    const j = b.cp[i];
    cp[i] = a.cp[j];
    const x = a.co[j], y = b.co[i];
    let o;
    if (x < 3 && y < 3) o = (x + y) % 3;
    else if (x < 3) { o = x + y; if (o >= 6) o -= 3; }
    else if (y < 3) { o = x - y; if (o < 3) o += 3; }
    else { o = x - y; if (o < 0) o += 3; }
    co[i] = o;
  }
  for (let i = 0; i < 12; i++) {
    const j = b.ep[i];
    ep[i] = a.ep[j];
    eo[i] = (a.eo[j] + b.eo[i]) & 1;
  }
  return cubie(cp, co, ep, eo);
}

function same(a, b) {
  for (let i = 0; i < 8; i++) if (a.cp[i] !== b.cp[i] || a.co[i] !== b.co[i]) return false;
  for (let i = 0; i < 12; i++) if (a.ep[i] !== b.ep[i] || a.eo[i] !== b.eo[i]) return false;
  return true;
}

// The six clockwise face turns U R F D L B.
const FACE_TURN = [
  cubie([3, 0, 1, 2, 4, 5, 6, 7], [0, 0, 0, 0, 0, 0, 0, 0], [3, 0, 1, 2, 4, 5, 6, 7, 8, 9, 10, 11], [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0]),
  cubie([4, 1, 2, 0, 7, 5, 6, 3], [2, 0, 0, 1, 1, 0, 0, 2], [8, 1, 2, 3, 11, 5, 6, 7, 4, 9, 10, 0], [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0]),
  cubie([1, 5, 2, 3, 0, 4, 6, 7], [1, 2, 0, 0, 2, 1, 0, 0], [0, 9, 2, 3, 4, 8, 6, 7, 1, 5, 10, 11], [0, 1, 0, 0, 0, 1, 0, 0, 1, 1, 0, 0]),
  cubie([0, 1, 2, 3, 5, 6, 7, 4], [0, 0, 0, 0, 0, 0, 0, 0], [0, 1, 2, 3, 5, 6, 7, 4, 8, 9, 10, 11], [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0]),
  cubie([0, 2, 6, 3, 4, 1, 5, 7], [0, 1, 2, 0, 0, 2, 1, 0], [0, 1, 10, 3, 4, 5, 9, 7, 8, 2, 6, 11], [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0]),
  cubie([0, 1, 3, 7, 4, 5, 2, 6], [0, 0, 1, 2, 0, 0, 2, 1], [0, 1, 2, 11, 4, 5, 6, 10, 8, 9, 3, 7], [0, 0, 0, 1, 0, 0, 0, 1, 0, 0, 1, 1]),
];
// Move m = 3 * face + power (power 0 clockwise, 1 half, 2 counter-clockwise).
const MOVE = [];
for (let f = 0; f < 6; f++) {
  let c = FACE_TURN[f];
  for (let p = 0; p < 3; p++) {
    MOVE.push(c);
    c = mul(c, FACE_TURN[f]);
  }
}
const MOVE_NAME = [];
for (let m = 0; m < 18; m++) MOVE_NAME.push('URFDLB'[(m / 3) | 0] + ['', '2', "'"][m % 3]);
const moveIndex = (c) => MOVE.findIndex((x) => same(x, c));

// Phase-2 moves (they keep H): U*, D*, R2, F2, L2, B2.
const P2_MOVES = [0, 1, 2, 9, 10, 11, 4, 7, 13, 16];
const IS_P2 = new Uint8Array(18);
for (const m of P2_MOVES) IS_P2[m] = 1;
const FACE = new Int8Array(18);
for (let m = 0; m < 18; m++) FACE[m] = (m / 3) | 0;
// ALLOWED[last face + 1][move]: no two turns of one face in a row, and of opposite faces only U before D etc.
const ALLOWED = new Uint8Array(7 * 18);
for (let l = -1; l < 6; l++) for (let m = 0; m < 18; m++) {
  const f = FACE[m];
  ALLOWED[(l + 1) * 18 + m] = l < 0 || (f !== l && f + 3 !== l) ? 1 : 0;
}

// LIST[LIST_OFF[i] .. LIST_OFF[i + 1]) for i = 2 * (last face + 1) + last: the moves allowed after the last face, and
// with last = 1 only those that may end phase 1 (quarter turns of R, F, L and B).
const LIST_OFF = new Int32Array(15);
const LIST = new Int8Array(7 * 2 * 18);
{
  let q = 0;
  for (let i = 0; i < 14; i++) {
    LIST_OFF[i] = q;
    const l = (i >> 1) - 1;
    for (let m = 0; m < 18; m++) if (ALLOWED[(l + 1) * 18 + m] && !((i & 1) && IS_P2[m])) LIST[q++] = m;
  }
  LIST_OFF[14] = q;
}

// ---------------------------------------------------------------------------------------------------------------
// Symmetries. The 16 that keep the U-D axis (generated by F2, U4 and the L-R mirror), and the URF diagonal turn.

const S_URF3 = cubie([0, 4, 5, 1, 3, 7, 6, 2], [1, 2, 1, 2, 2, 1, 2, 1], [1, 8, 5, 9, 3, 11, 7, 10, 0, 4, 6, 2], [1, 0, 1, 0, 1, 0, 1, 0, 1, 1, 1, 1]);
const S_F2 = cubie([5, 4, 7, 6, 1, 0, 3, 2], [0, 0, 0, 0, 0, 0, 0, 0], [6, 5, 4, 7, 2, 1, 0, 3, 9, 8, 11, 10], [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0]);
const S_U4 = cubie([3, 0, 1, 2, 7, 4, 5, 6], [0, 0, 0, 0, 0, 0, 0, 0], [3, 0, 1, 2, 7, 4, 5, 6, 11, 8, 9, 10], [0, 0, 0, 0, 0, 0, 0, 0, 1, 1, 1, 1]);
const S_LR2 = cubie([1, 0, 3, 2, 5, 4, 7, 6], [3, 3, 3, 3, 3, 3, 3, 3], [2, 1, 0, 3, 6, 5, 4, 7, 9, 8, 11, 10], [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0]);

const SYM = [];
{
  let c = ID();
  for (let f2 = 0; f2 < 2; f2++) {
    for (let u4 = 0; u4 < 4; u4++) {
      for (let lr = 0; lr < 2; lr++) {
        SYM.push(c);
        c = mul(c, S_LR2);
      }
      c = mul(c, S_U4);
    }
    c = mul(c, S_F2);
  }
}
const SYM_INV = SYM.map((s) => SYM.findIndex((t) => same(mul(s, t), ID())));
const conj = (s, x, sInv) => mul(mul(s, x), sInv);
// Self-check of the symmetry definitions: every symmetry maps face turns to face turns.
for (let s = 0; s < 16; s++) {
  if (SYM_INV[s] < 0) throw new Error('symmetry table broken');
  for (let m = 0; m < 18; m++) if (moveIndex(conj(SYM[s], MOVE[m], SYM[SYM_INV[s]])) < 0) throw new Error('symmetry table broken');
}
// Axis a in 0..2 views the cube conjugated by URF3^a; AXIS_MOVE[a][m] is move m seen in that view.
const URF = [ID(), S_URF3, mul(S_URF3, S_URF3)];
const URF_INV = [URF[0], URF[2], URF[1]];
const AXIS_MOVE = URF.map((s, a) => Int8Array.from(MOVE.map((mv) => moveIndex(conj(s, mv, URF_INV[a])))));
if (AXIS_MOVE.some((t) => t.some((x) => x < 0))) throw new Error('axis moves broken');

// ---------------------------------------------------------------------------------------------------------------
// Coordinates.

const N_TWIST = 2187, N_FLIP = 2048, N_SLICE = 495, N_PERM8 = 40320;

function getTwist(c) {
  let t = 0;
  for (let i = 0; i < 7; i++) t = t * 3 + c.co[i];
  return t;
}
function setTwist(c, t) {
  let s = 0;
  for (let i = 6; i >= 0; i--) { c.co[i] = t % 3; s += c.co[i]; t = (t / 3) | 0; }
  c.co[7] = (3 - (s % 3)) % 3;
}
function getFlip(c) {
  let f = 0;
  for (let i = 0; i < 11; i++) f = f * 2 + c.eo[i];
  return f;
}
function setFlip(c, f) {
  let s = 0;
  for (let i = 10; i >= 0; i--) { c.eo[i] = f & 1; s += f & 1; f >>= 1; }
  c.eo[11] = s & 1;
}
// Slice: the set of positions holding the four E-slice edges (FR FL BL BR), ranked among the 495 4-subsets.
const SLICE_MASK = new Int16Array(N_SLICE);
const SLICE_RANK = new Int16Array(4096).fill(-1);
{
  let r = 0;
  for (let m = 0; m < 4096; m++) {
    let b = 0;
    for (let x = m; x; x &= x - 1) b++;
    if (b === 4) { SLICE_MASK[r] = m; SLICE_RANK[m] = r; r++; }
  }
}
function getSlice(c) {
  let m = 0;
  for (let i = 0; i < 12; i++) if (c.ep[i] >= 8) m |= 1 << i;
  return SLICE_RANK[m];
}
function setSlice(c, r) {
  const m = SLICE_MASK[r];
  let a = 8, b = 0;
  for (let i = 0; i < 12; i++) c.ep[i] = (m >> i) & 1 ? a++ : b++;
}
const SLICE_SOLVED = SLICE_RANK[0xf00];

function permRank(p, off, n) {
  let r = 0;
  for (let i = 0; i < n; i++) {
    let c = 0;
    for (let j = i + 1; j < n; j++) if (p[off + j] < p[off + i]) c++;
    r = r * (n - i) + c;
  }
  return r;
}
function permUnrank(r, n) {
  const d = new Array(n);
  for (let i = n - 1; i >= 0; i--) { d[i] = r % (n - i); r = (r / (n - i)) | 0; }
  const avail = [];
  for (let i = 0; i < n; i++) avail.push(i);
  return d.map((x) => avail.splice(x, 1)[0]);
}

// Move tables.
const TW_MOVE = new Uint16Array(N_TWIST * 18);
const FL_MOVE = new Uint16Array(N_FLIP * 18);
const SL_MOVE = new Uint16Array(N_SLICE * 18);
const CP_MOVE = new Uint16Array(N_PERM8 * 18);
const UD_MOVE = new Uint16Array(N_PERM8 * 18); // UD-edge permutation, phase-2 moves only
const SP_MOVE = new Uint8Array(24 * 18); // E-slice edge permutation, phase-2 moves only
for (let t = 0; t < N_TWIST; t++) {
  const c = ID();
  setTwist(c, t);
  for (let m = 0; m < 18; m++) TW_MOVE[t * 18 + m] = getTwist(mul(c, MOVE[m]));
}
for (let f = 0; f < N_FLIP; f++) {
  const c = ID();
  setFlip(c, f);
  for (let m = 0; m < 18; m++) FL_MOVE[f * 18 + m] = getFlip(mul(c, MOVE[m]));
}
for (let s = 0; s < N_SLICE; s++) {
  const c = ID();
  setSlice(c, s);
  for (let m = 0; m < 18; m++) SL_MOVE[s * 18 + m] = getSlice(mul(c, MOVE[m]));
}
for (let r = 0; r < N_PERM8; r++) {
  const c = ID();
  c.cp = permUnrank(r, 8);
  const e = ID();
  e.ep = permUnrank(r, 8).concat([8, 9, 10, 11]);
  for (let m = 0; m < 18; m++) {
    CP_MOVE[r * 18 + m] = permRank(mul(c, MOVE[m]).cp, 0, 8);
    if (IS_P2[m]) UD_MOVE[r * 18 + m] = permRank(mul(e, MOVE[m]).ep, 0, 8);
  }
}
for (let r = 0; r < 24; r++) {
  const e = ID();
  e.ep = [0, 1, 2, 3, 4, 5, 6, 7].concat(permUnrank(r, 4).map((x) => x + 8));
  for (let m = 0; m < 18; m++) if (IS_P2[m]) SP_MOVE[r * 18 + m] = permRank(mul(e, MOVE[m]).ep.map((x) => x - 8), 8, 4);
}

// Twist under the 16 symmetries: TW_CONJ[t * 16 + s] is the twist of S_s X S_s^-1.
const TW_CONJ = new Uint16Array(N_TWIST * 16);
for (let t = 0; t < N_TWIST; t++) {
  const c = ID();
  setTwist(c, t);
  for (let s = 0; s < 16; s++) TW_CONJ[t * 16 + s] = getTwist(conj(SYM[s], c, SYM[SYM_INV[s]]));
}

// ---------------------------------------------------------------------------------------------------------------
// Symmetry-reduced (class x twist) distance tables.

// Flip-slice classes: FS_CLASS[y], FS_SYM[y] with S X S^-1 in the class representative for s = FS_SYM[y].
const N_FS = N_SLICE * N_FLIP;
const FS_CLASS = new Uint16Array(N_FS).fill(0xffff);
const FS_SYM = new Uint8Array(N_FS);
const fsRepList = [];
const fsStabList = [];
for (let y = 0; y < N_FS; y++) {
  if (FS_CLASS[y] !== 0xffff) continue;
  const cls = fsRepList.length;
  const c = ID();
  setSlice(c, (y / N_FLIP) | 0);
  setFlip(c, y % N_FLIP);
  let stab = 0;
  for (let s = 0; s < 16; s++) {
    const d = conj(SYM[s], c, SYM[SYM_INV[s]]);
    const z = getSlice(d) * N_FLIP + getFlip(d);
    if (z === y) stab |= 1 << s;
    if (FS_CLASS[z] === 0xffff) { FS_CLASS[z] = cls; FS_SYM[z] = SYM_INV[s]; }
  }
  fsRepList.push(y);
  fsStabList.push(stab);
}
const N_FS_CLASS = fsRepList.length;
const FS_REP = Int32Array.from(fsRepList);
const FS_STAB = Uint16Array.from(fsStabList);

// Corner permutation classes.
const CP_CLASS = new Uint16Array(N_PERM8).fill(0xffff);
const CP_SYM = new Uint8Array(N_PERM8);
const cpRepList = [];
const cpStabList = [];
for (let y = 0; y < N_PERM8; y++) {
  if (CP_CLASS[y] !== 0xffff) continue;
  const cls = cpRepList.length;
  const c = ID();
  c.cp = permUnrank(y, 8);
  let stab = 0;
  for (let s = 0; s < 16; s++) {
    const z = permRank(conj(SYM[s], c, SYM[SYM_INV[s]]).cp, 0, 8);
    if (z === y) stab |= 1 << s;
    if (CP_CLASS[z] === 0xffff) { CP_CLASS[z] = cls; CP_SYM[z] = SYM_INV[s]; }
  }
  cpRepList.push(y);
  cpStabList.push(stab);
}
const N_CP_CLASS = cpRepList.length;
const CP_REP = Int32Array.from(cpRepList);
const CP_STAB = Uint16Array.from(cpStabList);

// Distance tables hold four bits an entry; 15 marks an entry not reached yet.
const get4 = (T, i) => (T[i >> 1] >> ((i & 1) << 2)) & 15;
// Sets entry (cls, t), not reached yet, and the entries of the same cube under the class representative's own
// symmetries.
function setEntry(T, stab, cls, t, d) {
  const base = cls * N_TWIST;
  let i = base + t;
  T[i >> 1] ^= (15 ^ d) << ((i & 1) << 2);
  const mask = stab[cls];
  if (mask !== 1) {
    for (let s = 1; s < 16; s++) {
      if ((mask >> s) & 1) {
        i = base + TW_CONJ[t * 16 + s];
        if (get4(T, i) === 15) T[i >> 1] ^= (15 ^ d) << ((i & 1) << 2);
      }
    }
  }
}

// Builds a (class x twist) distance table by breadth-first search. nbClass[cls * 18 + m] and nbSym[cls * 18 + m]
// give the class of the raw coordinate one move m from the representative and the symmetry taking it there.
// Small levels expand a sorted frontier list; large ones scan the table class by class, so each (class, move) pair
// touches two 1 KB blocks and stays in cache. Forward levels run while depth < fwdDepth; if fwdDepth is reached, every
// entry left gets fwdDepth + 1, a lower bound of its distance.
function buildTable(nClass, stab, startCls, nbClass, nbSym, fwdDepth) {
  const total = nClass * N_TWIST;
  const T = new Uint8Array((total + 1) >> 1).fill(255);
  setEntry(T, stab, startCls, 0, 0);
  let frontier = Int32Array.of(startCls * N_TWIST);
  const tl = new Int16Array(N_TWIST);
  let depth = 0;
  while (depth < fwdDepth) {
    let count = 0;
    if (frontier !== null && frontier.length * 18 < total / 64) {
      const next = new Int32Array(Math.max(1024, frontier.length * 18));
      for (let k = 0; k < frontier.length; k++) {
        const idx = frontier[k];
        const cls = (idx / N_TWIST) | 0;
        const t = idx - cls * N_TWIST;
        for (let m = 0; m < 18; m++) {
          const nc = nbClass[cls * 18 + m];
          const nt = TW_CONJ[TW_MOVE[t * 18 + m] * 16 + nbSym[cls * 18 + m]];
          const j = nc * N_TWIST + nt;
          if (get4(T, j) === 15) {
            setEntry(T, stab, nc, nt, depth + 1);
            next[count++] = j;
          }
        }
      }
      frontier = next.slice(0, count).sort();
    } else {
      frontier = null;
      for (let cls = 0; cls < nClass; cls++) {
        const base = cls * N_TWIST;
        let n = 0;
        for (let t = 0; t < N_TWIST; t++) if (get4(T, base + t) === depth) tl[n++] = t;
        if (n === 0) continue;
        for (let m = 0; m < 18; m++) {
          const nc = nbClass[cls * 18 + m], sy = nbSym[cls * 18 + m];
          const nb = nc * N_TWIST;
          for (let k = 0; k < n; k++) {
            const nt = TW_CONJ[TW_MOVE[tl[k] * 18 + m] * 16 + sy];
            if (get4(T, nb + nt) === 15) { setEntry(T, stab, nc, nt, depth + 1); count++; }
          }
        }
      }
    }
    depth++;
    if (count === 0) break;
  }
  if (depth === fwdDepth) {
    const d = fwdDepth + 1;
    for (let i = 0; i < T.length; i++) {
      const v = T[i];
      if ((v & 15) === 15 || v >> 4 === 15) T[i] = ((v & 15) === 15 ? d : v & 15) | ((v >> 4 === 15 ? d : v >> 4) << 4);
    }
  }
  return T;
}

const FS_NB_CLASS = new Uint16Array(N_FS_CLASS * 18);
const FS_NB_SYM = new Uint8Array(N_FS_CLASS * 18);
for (let c = 0; c < N_FS_CLASS; c++) {
  const y = FS_REP[c];
  const fl = y % N_FLIP, sl = (y / N_FLIP) | 0;
  for (let m = 0; m < 18; m++) {
    const z = SL_MOVE[sl * 18 + m] * N_FLIP + FL_MOVE[fl * 18 + m];
    FS_NB_CLASS[c * 18 + m] = FS_CLASS[z];
    FS_NB_SYM[c * 18 + m] = FS_SYM[z];
  }
}
const P1 = buildTable(N_FS_CLASS, FS_STAB, FS_CLASS[SLICE_SOLVED * N_FLIP], FS_NB_CLASS, FS_NB_SYM, 9);
const CP_NB_CLASS = new Uint16Array(N_CP_CLASS * 18);
const CP_NB_SYM = new Uint8Array(N_CP_CLASS * 18);
for (let c = 0; c < N_CP_CLASS; c++) {
  for (let m = 0; m < 18; m++) {
    const z = CP_MOVE[CP_REP[c] * 18 + m];
    CP_NB_CLASS[c * 18 + m] = CP_CLASS[z];
    CP_NB_SYM[c * 18 + m] = CP_SYM[z];
  }
}
const CDB = buildTable(N_CP_CLASS, CP_STAB, CP_CLASS[0], CP_NB_CLASS, CP_NB_SYM, 99);

// Phase-2 tables over (corner permutation x E-slice permutation) and (UD-edge permutation x E-slice permutation).
function buildP2(mv) {
  const n = N_PERM8 * 24;
  const table = new Uint8Array(n).fill(255);
  table[0] = 0;
  let frontier = [0];
  for (let d = 0; frontier.length; d++) {
    const next = [];
    for (const idx of frontier) {
      const p = (idx / 24) | 0, q = idx - p * 24;
      for (const m of P2_MOVES) {
        const j = mv[p * 18 + m] * 24 + SP_MOVE[q * 18 + m];
        if (table[j] === 255) { table[j] = d + 1; next.push(j); }
      }
    }
    frontier = next;
  }
  return table;
}
const P2C = buildP2(CP_MOVE);
const P2E = buildP2(UD_MOVE);

// ---------------------------------------------------------------------------------------------------------------
// Search.

const p1Dist = (tw, fl, sl) => {
  const y = sl * N_FLIP + fl;
  const i = FS_CLASS[y] * N_TWIST + TW_CONJ[tw * 16 + FS_SYM[y]];
  return (P1[i >> 1] >> ((i & 1) << 2)) & 15;
};
const cornerDist = (cp, tw) => get4(CDB, CP_CLASS[cp] * N_TWIST + TW_CONJ[tw * 16 + CP_SYM[cp]]);

const MAXD = 32;
// Per-depth state: twist, flip, slice for the three axes, corner permutation.
const TW = [new Int32Array(MAXD), new Int32Array(MAXD), new Int32Array(MAXD)];
const FL = [new Int32Array(MAXD), new Int32Array(MAXD), new Int32Array(MAXD)];
const SL = [new Int32Array(MAXD), new Int32Array(MAXD), new Int32Array(MAXD)];
const CPS = new Int32Array(MAXD);
const SEQ = new Int32Array(MAXD);
const KM = new Int8Array(MAXD * 18), KI = new Int32Array(MAXD * 18), KH = new Uint8Array(MAXD * 18);
const KJ = new Int32Array(MAXD * 18), KC = new Int32Array(MAXD * 18);
const AM1 = AXIS_MOVE[1], AM2 = AXIS_MOVE[2];
const [TW0, TW1, TW2] = TW, [FL0, FL1, FL2] = FL, [SL0, SL1, SL2] = SL;
const EDGE_PERM = MOVE.map((mv) => Int8Array.from(mv.ep));

let rootEp = null;
let bound = 0; // N: total length bound
let nodes = 0;
let nodeLimit = 0;
let aborted = false;
let abortDepth = 0;
let resumeLen = 0;
const RESUME = new Int32Array(MAXD);
let found = null;
const EP = new Int8Array(12), EP2 = new Int8Array(12);
const P2SEQ = new Int32Array(MAXD);

function phase2(cp, ud, sp, lastFace, rem, depth) {
  // h already checked <= rem by the caller
  if (rem === 0) return cp === 0 && ud === 0 && sp === 0;
  const allowed = (lastFace + 1) * 18;
  for (let k = 0; k < 10; k++) {
    const m = P2_MOVES[k];
    if (!ALLOWED[allowed + m]) continue;
    nodes++;
    const ncp = CP_MOVE[cp * 18 + m], nud = UD_MOVE[ud * 18 + m], nsp = SP_MOVE[sp * 18 + m];
    const a = P2C[ncp * 24 + nsp], b = P2E[nud * 24 + nsp];
    const h = a > b ? a : b;
    if (h >= rem) continue; // need h <= rem - 1
    P2SEQ[depth] = m;
    if (phase2(ncp, nud, nsp, FACE[m], rem - 1, depth + 1)) return true;
  }
  return false;
}

function startPhase2(g, lastFace) {
  // Edges after the phase-1 moves.
  for (let i = 0; i < 12; i++) EP[i] = rootEp[i];
  for (let k = 0; k < g; k++) {
    const pm = EDGE_PERM[SEQ[k]];
    for (let i = 0; i < 12; i++) EP2[i] = EP[pm[i]];
    for (let i = 0; i < 12; i++) EP[i] = EP2[i];
  }
  const ud = permRank(EP, 0, 8);
  let sp = 0;
  for (let i = 8; i < 12; i++) {
    let c = 0;
    for (let j = i + 1; j < 12; j++) if (EP[j] < EP[i]) c++;
    sp = sp * (12 - i) + c;
  }
  const cp = CPS[g];
  const a = P2C[cp * 24 + sp], b = P2E[ud * 24 + sp];
  const h = a > b ? a : b;
  const maxRem = bound - g;
  for (let r = h; r <= maxRem; r++) {
    if (phase2(cp, ud, sp, lastFace, r, 0)) {
      const sol = [];
      for (let k = 0; k < g; k++) sol.push(SEQ[k]);
      for (let k = 0; k < r; k++) sol.push(P2SEQ[k]);
      found = sol;
      return true;
    }
  }
  return false;
}

// Phase-1 search at depth g with r1 phase-1 moves left (the U-D view must reach H exactly then).
function phase1(g, lastFace, r1) {
  if (r1 === 0) return startPhase2(g, lastFace);
  if (nodes > nodeLimit) { aborted = true; abortDepth = g; return true; }
  const R = bound - g - 1; // moves left after this one, for the whole solution
  const tw0 = TW0[g] * 18, fl0 = FL0[g] * 18, sl0 = SL0[g] * 18;
  const tw1 = TW1[g] * 18, fl1 = FL1[g] * 18, sl1 = SL1[g] * 18;
  const tw2 = TW2[g] * 18, fl2 = FL2[g] * 18, sl2 = SL2[g] * 18;
  const cp = CPS[g] * 18;
  const g1 = g + 1;
  // First the main-axis table index of every child, then the table reads, so the reads overlap in the memory system.
  const kb = g * 18;
  let n = 0;
  const li = ((lastFace + 1) << 1) | (r1 === 1 ? 1 : 0);
  for (let q = LIST_OFF[li], qe = LIST_OFF[li + 1]; q < qe; q++) {
    const m = LIST[q];
    const y = SL_MOVE[sl0 + m] * N_FLIP + FL_MOVE[fl0 + m];
    KM[kb + n] = m;
    KI[kb + n] = FS_CLASS[y] * N_TWIST + TW_CONJ[TW_MOVE[tw0 + m] * 16 + FS_SYM[y]];
    n++;
  }
  for (let k = 0; k < n; k++) { const i = KI[kb + k]; KH[kb + k] = (P1[i >> 1] >> ((i & 1) << 2)) & 15; }
  nodes += n;
  // Children that pass the main axis: indices on the other two axes and the corner table, read together.
  let n2 = 0;
  for (let k = 0; k < n; k++) {
    const h0 = KH[kb + k];
    if (h0 >= r1) continue;
    if (h0 === 0 && r1 === 2) continue; // from H, two moves cannot leave and re-enter H with a quarter turn last
    const m = KM[kb + k];
    const m1 = AM1[m], m2 = AM2[m];
    const y1 = SL_MOVE[sl1 + m1] * N_FLIP + FL_MOVE[fl1 + m1];
    const y2 = SL_MOVE[sl2 + m2] * N_FLIP + FL_MOVE[fl2 + m2];
    const ncp = CP_MOVE[cp + m];
    const j = kb + n2;
    KM[j] = m;
    KI[j] = FS_CLASS[y1] * N_TWIST + TW_CONJ[TW_MOVE[tw1 + m1] * 16 + FS_SYM[y1]];
    KJ[j] = FS_CLASS[y2] * N_TWIST + TW_CONJ[TW_MOVE[tw2 + m2] * 16 + FS_SYM[y2]];
    KC[j] = CP_CLASS[ncp] * N_TWIST + TW_CONJ[TW_MOVE[tw0 + m] * 16 + CP_SYM[ncp]];
    n2++;
  }
  for (let k = 0; k < n2; k++) {
    const j = kb + k;
    const i1 = KI[j], i2 = KJ[j];
    const x = (P1[i1 >> 1] >> ((i1 & 1) << 2)) & 15, y = (P1[i2 >> 1] >> ((i2 & 1) << 2)) & 15, z = get4(CDB, KC[j]);
    KH[j] = x > y ? (x > z ? x : z) : y > z ? y : z;
  }
  for (let k = 0; k < n2; k++) {
    if (KH[kb + k] > R) continue;
    const m = KM[kb + k];
    if (g < resumeLen) {
      // resuming: skip the subtrees searched before the stop, enter the one it stopped in
      const r = RESUME[g];
      if (m < r) continue;
      if (m > r) resumeLen = g;
    }
    const m1 = AM1[m], m2 = AM2[m];
    const a = TW_MOVE[tw0 + m], ncp = CP_MOVE[cp + m];
    const a1 = TW_MOVE[tw1 + m1], b1 = FL_MOVE[fl1 + m1], c1 = SL_MOVE[sl1 + m1];
    const a2 = TW_MOVE[tw2 + m2], b2 = FL_MOVE[fl2 + m2], c2 = SL_MOVE[sl2 + m2];
    const b = FL_MOVE[fl0 + m], c = SL_MOVE[sl0 + m];
    TW0[g1] = a; FL0[g1] = b; SL0[g1] = c;
    TW1[g1] = a1; FL1[g1] = b1; SL1[g1] = c1;
    TW2[g1] = a2; FL2[g1] = b2; SL2[g1] = c2;
    CPS[g1] = ncp;
    SEQ[g] = m;
    if (phase1(g1, FACE[m], r1 - 1)) return true;
  }
  return false;
}

function inverse(c) {
  const r = ID();
  for (let i = 0; i < 8; i++) { r.cp[c.cp[i]] = i; r.co[c.cp[i]] = (3 - c.co[i]) % 3; }
  for (let i = 0; i < 12; i++) { r.ep[c.ep[i]] = i; r.eo[c.ep[i]] = c.eo[i]; }
  return r;
}
const AXIS_MOVE_INV = AXIS_MOVE.map((t) => {
  const r = new Int8Array(18);
  for (let m = 0; m < 18; m++) r[t[m]] = m;
  return r;
});
const INV_MOVE = (m) => m - (m % 3) + 2 - (m % 3);

// Six views of a cube: the cube or its inverse, conjugated by URF3^a so that axis a plays the U-D axis.
function makeViews(cube) {
  const views = [];
  for (let v = 0; v < 6; v++) {
    const a = v % 3, inv = v >= 3;
    const y = conj(URF[a], inv ? inverse(cube) : cube, URF_INV[a]);
    const st = { a, inv, tw: [], fl: [], sl: [], cp: permRank(y.cp, 0, 8), ep: Int8Array.from(y.ep), h0: 0, lb: 0 };
    for (let k = 0; k < 3; k++) {
      const w = conj(URF[k], y, URF_INV[k]);
      st.tw.push(getTwist(w)); st.fl.push(getFlip(w)); st.sl.push(getSlice(w));
    }
    st.h0 = p1Dist(st.tw[0], st.fl[0], st.sl[0]);
    st.lb = Math.max(st.h0, p1Dist(st.tw[1], st.fl[1], st.sl[1]), p1Dist(st.tw[2], st.fl[2], st.sl[2]), cornerDist(st.cp, st.tw[0]));
    views.push(st);
  }
  return views;
}
function loadView(st) {
  for (let k = 0; k < 3; k++) { TW[k][0] = st.tw[k]; FL[k][0] = st.fl[k]; SL[k][0] = st.sl[k]; }
  CPS[0] = st.cp;
  rootEp = st.ep;
}
// A solution found in a view, as moves of the cube itself.
function fromView(st, sol) {
  const m = sol.map((q) => AXIS_MOVE_INV[st.a][q]);
  return st.inv ? m.reverse().map(INV_MOVE) : m;
}

// The five other views join the search of a bound N while d1 <= N - VIEW_GAP.
const VIEW_GAP = 2;

// A job's search is resumable: it keeps its bound N, phase-1 depth d1, view v and, when the node budget ran out inside
// a phase-1 search, the move path to the node where it stopped. For each bound N the depth d1 grows from its least
// value; at each d1 view 0 is searched (which alone makes the search of N complete) and, while d1 <= N - VIEW_GAP,
// the five other views too. A solution of T moves sets N = T - 1; a bound searched to its end proves the best
// solution optimal.
function newJob(id, cube) {
  const views = makeViews(cube);
  return {
    id, cube, views, best: null, optimal: false,
    lb: Math.max(...views.map((st) => st.lb)),
    minH: Math.min(...views.map((st) => st.h0)),
    N: 20, d1: 0, v: 0, resume: [],
  };
}

function run(job, budget) {
  nodeLimit = nodes + budget;
  aborted = false;
  const views = job.views;
  for (;;) {
    const N = job.N;
    if (N < job.lb) { job.optimal = true; return; }
    if (job.d1 < job.minH) job.d1 = job.minH;
    bound = N;
    found = null;
    let foundView = null;
    for (; job.d1 <= N && foundView === null; job.d1++, job.v = 0) {
      for (; job.v < 6; job.v++) {
        if (job.v > 0 && job.d1 > N - VIEW_GAP) break;
        const st = views[job.v];
        if (job.d1 < st.h0 || (job.d1 > 0 && st.h0 === 0 && job.d1 < 3)) continue;
        loadView(st);
        resumeLen = job.resume.length;
        for (let i = 0; i < resumeLen; i++) RESUME[i] = job.resume[i];
        const r = phase1(0, -1, job.d1);
        if (aborted) { job.resume = Array.from(SEQ.subarray(0, abortDepth)); return; }
        job.resume = [];
        if (r) { foundView = st; break; }
      }
      if (foundView !== null) break;
    }
    if (foundView === null) { job.optimal = true; return; }
    job.best = fromView(foundView, found);
    job.N = job.best.length - 1;
    job.d1 = job.minH;
    job.v = 0;
  }
}

// ---------------------------------------------------------------------------------------------------------------
// Facelets.

const CF = [[8, 9, 20], [6, 18, 38], [0, 36, 47], [2, 45, 11], [29, 26, 15], [27, 44, 24], [33, 53, 42], [35, 17, 51]];
const EF = [[5, 10], [7, 19], [3, 37], [1, 46], [32, 16], [28, 25], [30, 43], [34, 52], [23, 12], [21, 41], [50, 39], [48, 14]];
const CC = ['URF', 'UFL', 'ULB', 'UBR', 'DFR', 'DLF', 'DBL', 'DRB'];
const EC = ['UR', 'UF', 'UL', 'UB', 'DR', 'DF', 'DL', 'DB', 'FR', 'FL', 'BL', 'BR'];

function fromFacelets(s) {
  if (!/^[URFDLB]{54}$/.test(s)) return null;
  const c = ID();
  const seenC = new Set(), seenE = new Set();
  for (let i = 0; i < 8; i++) {
    let o = 0;
    while (o < 3 && s[CF[i][o]] !== 'U' && s[CF[i][o]] !== 'D') o++;
    if (o === 3) return null;
    const j = CC.findIndex((x) => x[0] === s[CF[i][o]] && x[1] === s[CF[i][(o + 1) % 3]] && x[2] === s[CF[i][(o + 2) % 3]]);
    if (j < 0 || seenC.has(j)) return null;
    seenC.add(j);
    c.cp[i] = j;
    c.co[i] = o;
  }
  for (let i = 0; i < 12; i++) {
    const a = s[EF[i][0]], b = s[EF[i][1]];
    let j = EC.findIndex((x) => x[0] === a && x[1] === b), o = 0;
    if (j < 0) { j = EC.findIndex((x) => x[0] === b && x[1] === a); o = 1; }
    if (j < 0 || seenE.has(j)) return null;
    seenE.add(j);
    c.ep[i] = j;
    c.eo[i] = o;
  }
  // Solvability: twist, flip and permutation parities.
  let tw = 0, fl = 0;
  for (let i = 0; i < 8; i++) tw += c.co[i];
  for (let i = 0; i < 12; i++) fl += c.eo[i];
  const parity = (p) => {
    let x = 0;
    for (let i = 0; i < p.length; i++) for (let j = i + 1; j < p.length; j++) if (p[j] < p[i]) x ^= 1;
    return x;
  };
  if (tw % 3 !== 0 || fl % 2 !== 0 || parity(c.cp) !== parity(c.ep)) return null;
  return c;
}

function applyMoves(c, moves) {
  for (const m of moves) c = mul(c, MOVE[m]);
  return c;
}

// ---------------------------------------------------------------------------------------------------------------
// Driver.

const ids = readdirSync(IN_DIR).filter((d) => /^i\d+$/.test(d)).sort();
const jobs = ids.map((id) => {
  let cube = null;
  try { cube = fromFacelets(readFileSync(join(IN_DIR, id, 'cube.txt'), 'utf8').trim()); } catch { cube = null; }
  return cube ? newJob(id, cube) : { id, cube, best: null, optimal: true };
});
const write = (job) => {
  mkdirSync(join(OUT_DIR, job.id), { recursive: true });
  const text = job.best ? job.best.map((m) => MOVE_NAME[m]).join(' ') : '';
  writeFileSync(join(OUT_DIR, job.id, 'solution.txt'), text + '\n');
};

// The budget is spread over ROUNDS rounds; each round shares what is left equally among the jobs not yet proven
// optimal, so a job proven early hands its share to the others.
const ROUNDS = 8;
for (let round = 0; round < ROUNDS; round++) {
  for (let k = 0; k < jobs.length; k++) {
    const open = jobs.filter((j) => !j.optimal);
    const job = jobs[k];
    if (job.optimal) continue;
    const slots = open.length * (ROUNDS - round) - open.indexOf(job);
    const budget = Math.floor((TOTAL_NODES - nodes) / slots);
    if (budget <= 0) continue;
    run(job, budget);
  }
}
// Every answer is replayed on its cube before it is written.
for (const job of jobs) {
  if (job.cube && job.best && !same(applyMoves(job.cube, job.best), ID())) job.best = null;
  write(job);
}
