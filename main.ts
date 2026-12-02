// Nonogram solver: exact line solving (forward/backward DP over block
// placements), probing, and depth-first search branching on the most
// constrained line. Deterministic: every budget is counted in work (line
// solves and search nodes), never wall-clock time, and the program reads
// no clock, no environment value besides the input/output dirs, and no
// file outside /input and /output. Node 22, standard library only.
//
// Grid cells: 0 unknown, 1 filled, 2 empty.
// A line's clues are block lengths; a blank (or 0) clue line means no blocks.
import { mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

// ----- line DP scratch (max line length 80, max blocks 80) -----
const S = 81;
const SZ = S * S;
const fA = new Uint8Array(SZ); // forward: prefix placed, last cell empty
const fB = new Uint8Array(SZ); // forward: prefix placed, last block ends here
const bA = new Uint8Array(SZ); // backward: suffix placeable, first cell empty
const bB = new Uint8Array(SZ); // backward: suffix placeable, first block starts here
const cA = new Float64Array(SZ); // placement counts, same shapes as fA/fB
const cB = new Float64Array(SZ);
const pf = new Int32Array(82); // prefix counts of fillable cells
const pe = new Int32Array(82); // prefix counts of emptyable cells
const canEArr = new Uint8Array(81);
const canFArr = new Uint8Array(81);
const diffArr = new Int32Array(82);
const CAP = 1000000000;

let work = 0;
let workLimit = 1000000;
let nodes = 0;
let nodeLimit = 10000;
let budgetOut = false;

function checkBudget(): boolean {
  if (work > workLimit) {
    budgetOut = true;
    return false;
  }
  return true;
}

// Fill the DP tables for one line. Returns false when no placement of the
// clues is consistent with the known cells.
function computeDP(line: Int8Array, clues: number[]): boolean {
  const n = line.length;
  const k = clues.length;
  pf[0] = 0;
  pe[0] = 0;
  for (let i = 0; i < n; i++) {
    pf[i + 1] = pf[i] + (line[i] !== 2 ? 1 : 0);
    pe[i + 1] = pe[i] + (line[i] !== 1 ? 1 : 0);
  }
  // Forward: fA[i][j] = first j blocks fit in the first i cells with cell
  // i-1 empty; fB[i][j] = first j blocks fit with block j-1 ending at i-1.
  fA[0] = 1;
  cA[0] = 1;
  for (let j = 1; j <= k; j++) {
    fA[j] = 0;
    cA[j] = 0;
    fB[j] = 0;
    cB[j] = 0;
  }
  for (let i = 1; i <= n; i++) {
    const ce = line[i - 1] !== 1;
    const base = i * S;
    const prev = (i - 1) * S;
    fA[base] = ce && fA[prev] ? 1 : 0;
    cA[base] = ce ? cA[prev] : 0;
    fB[base] = 0;
    cB[base] = 0;
    for (let j = 1; j <= k; j++) {
      fA[base + j] = ce && (fA[prev + j] || fB[prev + j]) ? 1 : 0;
      cA[base + j] = ce ? Math.min(CAP, cA[prev + j] + cB[prev + j]) : 0;
      const L = clues[j - 1]!;
      if (i >= L && pf[i] - pf[i - L] === L && fA[(i - L) * S + j - 1]) {
        fB[base + j] = 1;
        cB[base + j] = cA[(i - L) * S + j - 1];
      } else {
        fB[base + j] = 0;
        cB[base + j] = 0;
      }
    }
  }
  // Backward: bA[i][j] = blocks j.. fit in cells i.. with cell i empty;
  // bB[i][j] = blocks j.. fit with block j starting at i.
  const nS = n * S;
  bA[nS + k] = 1;
  for (let j = 0; j < k; j++) bA[nS + j] = 0;
  for (let j = 0; j <= k; j++) bB[nS + j] = 0;
  for (let i = n - 1; i >= 0; i--) {
    const ce = line[i] !== 1;
    const base = i * S;
    const next = (i + 1) * S;
    bA[base + k] = ce && bA[next + k] ? 1 : 0;
    bB[base + k] = 0; // no block k exists; never leave a stale value here
    for (let j = k - 1; j >= 0; j--) {
      bA[base + j] = ce && (bA[next + j] || bB[next + j]) ? 1 : 0;
      const L = clues[j]!;
      if (i + L <= n && pf[i + L] - pf[i] === L && bA[(i + L) * S + j + 1]) {
        bB[base + j] = 1;
      } else {
        bB[base + j] = 0;
      }
    }
  }
  return !!(fA[nS + k] || fB[nS + k]);
}

// Force every cell whose value is the same in all consistent placements.
// Returns -1 on contradiction, -2 when the work budget is exhausted, else
// the number of cells decided. Writes the forced values into line.
function lineSolve(line: Int8Array, clues: number[]): number {
  work++;
  if (!checkBudget()) return -2;
  const n = line.length;
  const k = clues.length;
  if (!computeDP(line, clues)) return -1;
  // canEmpty[p]: some split of the blocks around an empty cell p.
  for (let p = 0; p < n; p++) {
    canEArr[p] = 0;
    canFArr[p] = 0;
    diffArr[p] = 0;
    for (let j = 0; j <= k; j++) {
      if (
        (fA[p * S + j] || fB[p * S + j]) &&
        (bA[(p + 1) * S + j] || bB[(p + 1) * S + j])
      ) {
        canEArr[p] = 1;
        break;
      }
    }
  }
  diffArr[n] = 0;
  // canFill[p]: some block covering p. Mark whole valid block spans at once
  // with a difference array, so this stays O(n*k) instead of O(n*k*L).
  for (let j = 0; j < k; j++) {
    const L = clues[j]!;
    for (let s = 0; s + L <= n; s++) {
      if (fA[s * S + j] && bA[(s + L) * S + j + 1] && pf[s + L] - pf[s] === L) {
        diffArr[s]++;
        diffArr[s + L]--;
      }
    }
  }
  let acc = 0;
  for (let p = 0; p < n; p++) {
    acc += diffArr[p];
    if (acc > 0) canFArr[p] = 1;
  }
  let changed = 0;
  for (let p = 0; p < n; p++) {
    const v = line[p]!;
    if (v === 1) {
      if (!canFArr[p]) return -1;
    } else if (v === 2) {
      if (!canEArr[p]) return -1;
    } else {
      if (!canFArr[p] && !canEArr[p]) return -1;
      if (canFArr[p] && !canEArr[p]) {
        line[p] = 1;
        changed++;
      } else if (!canFArr[p] && canEArr[p]) {
        line[p] = 2;
        changed++;
      }
    }
  }
  return changed;
}

// Number of placements of the clues consistent with the known cells
// (capped). Returns -1 on contradiction, -2 when the budget is exhausted.
function analyzeCount(line: Int8Array, clues: number[]): number {
  work++;
  if (!checkBudget()) return -2;
  const n = line.length;
  const k = clues.length;
  if (!computeDP(line, clues)) return -1;
  return Math.min(CAP, cA[n * S + k] + cB[n * S + k]);
}

// Enumerate up to `limit` consistent placements of the clues (each a full
// line of 1/2 values). Returns -1 on contradiction, -2 on budget.
function enumPlacements(
  line: Int8Array,
  clues: number[],
  limit: number,
): Int8Array[] | number {
  work++;
  if (!checkBudget()) return -2;
  const n = line.length;
  const k = clues.length;
  if (!computeDP(line, clues)) return -1;
  const out: Int8Array[] = [];
  const cur = new Int8Array(n);
  const rec = (pos: number, j: number): void => {
    if (out.length >= limit) return;
    if (j === k) {
      // The last block may end exactly at n, in which case this call
      // arrives with pos = n + 1 (past the separator that does not exist);
      // clamp so the completion is still recognised.
      const p = Math.min(pos, n);
      if (pe[n] - pe[p] === n - p) {
        for (let i = p; i < n; i++) cur[i] = 2;
        out.push(cur.slice());
      }
      return;
    }
    const L = clues[j]!;
    for (let s = pos; s + L <= n; s++) {
      if (pe[s] - pe[pos] !== s - pos) break; // a filled cell blocks later starts
      if (pf[s + L] - pf[s] !== L) continue;
      if (!fA[s * S + j]) continue;
      if (!bA[(s + L) * S + j + 1]) continue;
      for (let i = pos; i < s; i++) cur[i] = 2;
      for (let i = s; i < s + L; i++) cur[i] = 1;
      if (s + L < n) cur[s + L] = 2;
      rec(s + L + 1, j + 1);
      if (out.length >= limit) return;
    }
  };
  rec(0, 0);
  return out;
}

interface Puzzle {
  W: number;
  H: number;
  rows: number[][];
  cols: number[][];
}

function unknowns(g: Int8Array): number {
  let n = 0;
  for (let i = 0; i < g.length; i++) if (g[i] === 0) n++;
  return n;
}

// Line-solve to a fixed point. `initial` lists the line ids to start from
// (null = all lines); line ids 0..H-1 are rows, H..H+W-1 are columns.
// `settled` marks lines already fully decided and verified; they are never
// re-solved. Returns 0 ok, -1 contradiction, -2 budget exhausted.
function propagate(
  g: Int8Array,
  pz: Puzzle,
  settled: Uint8Array,
  initial: number[] | null,
): number {
  const { W, H, rows, cols } = pz;
  const total = H + W;
  const q: number[] = [];
  const inQ = new Uint8Array(total);
  const push = (id: number) => {
    if (!inQ[id]) {
      inQ[id] = 1;
      q.push(id);
    }
  };
  if (initial) {
    for (const id of initial) push(id);
  } else {
    for (let id = 0; id < total; id++) push(id);
  }
  const buf = new Int8Array(Math.max(W, H));
  let head = 0;
  while (head < q.length) {
    const id = q[head++]!;
    inQ[id] = 0;
    if (settled[id]) continue;
    if (id < H) {
      const y = id;
      for (let x = 0; x < W; x++) buf[x] = g[y * W + x]!;
      const r = lineSolve(buf.subarray(0, W), rows[y]!);
      if (r < 0) return r;
      let allKnown = true;
      for (let x = 0; x < W; x++) {
        const v = buf[x]!;
        if (v === 0) allKnown = false;
        else if (v !== g[y * W + x]) {
          g[y * W + x] = v;
          settled[H + x] = 0;
          push(H + x);
        }
      }
      if (allKnown) settled[id] = 1;
    } else {
      const x = id - H;
      for (let y = 0; y < H; y++) buf[y] = g[y * W + x]!;
      const r = lineSolve(buf.subarray(0, H), cols[x]!);
      if (r < 0) return r;
      let allKnown = true;
      for (let y = 0; y < H; y++) {
        const v = buf[y]!;
        if (v === 0) allKnown = false;
        else if (v !== g[y * W + x]) {
          g[y * W + x] = v;
          settled[y] = 0;
          push(y);
        }
      }
      if (allKnown) settled[id] = 1;
    }
    if (budgetOut) return -2;
  }
  return 0;
}

// Probing: for every unknown cell, try it both ways with line solving; a
// contradiction forces the opposite value. Repeats until a pass moves
// nothing. Returns 0 ok, -1 contradiction, -2 budget exhausted.
function probe(g: Int8Array, pz: Puzzle, settled: Uint8Array): number {
  const { W, H } = pz;
  for (let pass = 0; pass < 20; pass++) {
    let forced = false;
    for (let y = 0; y < H; y++) {
      for (let x = 0; x < W; x++) {
        const ci = y * W + x;
        if (g[ci] !== 0) continue;
        const t = g.slice();
        const ts = settled.slice();
        t[ci] = 1;
        ts[y] = 0;
        ts[H + x] = 0;
        let r = propagate(t, pz, ts, [y, H + x]);
        if (r === -1) {
          g[ci] = 2;
          forced = true;
          const r2 = propagate(g, pz, settled, [y, H + x]);
          if (r2 < 0) return r2;
          continue;
        }
        if (r === -2) return -2;
        const t2 = g.slice();
        const ts2 = settled.slice();
        t2[ci] = 2;
        ts2[y] = 0;
        ts2[H + x] = 0;
        r = propagate(t2, pz, ts2, [y, H + x]);
        if (r === -1) {
          g[ci] = 1;
          forced = true;
          const r2 = propagate(g, pz, settled, [y, H + x]);
          if (r2 < 0) return r2;
          continue;
        }
        if (r === -2) return -2;
      }
    }
    if (!forced) return 0;
    if (budgetOut) return -2;
  }
  return 0;
}

// Write a full-line placement into the grid; clears the settled flags of
// the perpendicular lines of every changed cell, marks the line settled.
function applyLine(
  g: Int8Array,
  settled: Uint8Array,
  pz: Puzzle,
  isRow: boolean,
  id: number,
  pl: Int8Array,
): void {
  const { W, H } = pz;
  if (isRow) {
    for (let x = 0; x < W; x++) {
      if (pl[x] !== g[id * W + x]) {
        g[id * W + x] = pl[x]!;
        settled[H + x] = 0;
      }
    }
    settled[id] = 1;
  } else {
    for (let y = 0; y < H; y++) {
      if (pl[y] !== g[y * W + id]) {
        g[y * W + id] = pl[y]!;
        settled[y] = 0;
      }
    }
    settled[H + id] = 1;
  }
}

// Depth-first search. `g` is already propagated (and probed at shallow
// depth). Returns a solved grid, or null when this branch fails or the
// budget is exhausted.
function search(
  g: Int8Array,
  pz: Puzzle,
  settled: Uint8Array,
  depth: number,
): Int8Array | null {
  nodes++;
  if (nodes > nodeLimit || budgetOut) return null;
  const { W, H, rows, cols } = pz;
  // Branch on the line (row or column) with the fewest unknown cells.
  let bestId = -1;
  let bestUnk = Infinity;
  let bestIsRow = true;
  for (let y = 0; y < H; y++) {
    let u = 0;
    for (let x = 0; x < W; x++) if (g[y * W + x] === 0) u++;
    if (u > 0 && u < bestUnk) {
      bestUnk = u;
      bestId = y;
      bestIsRow = true;
      if (u === 1) break;
    }
  }
  if (bestUnk > 1) {
    for (let x = 0; x < W; x++) {
      let u = 0;
      for (let y = 0; y < H; y++) if (g[y * W + x] === 0) u++;
      if (u > 0 && u < bestUnk) {
        bestUnk = u;
        bestId = x;
        bestIsRow = false;
        if (u === 1) break;
      }
    }
  }
  if (bestId === -1) return g; // no unknowns: solved
  const n = bestIsRow ? W : H;
  const clues = bestIsRow ? rows[bestId]! : cols[bestId]!;
  const buf = new Int8Array(n);
  if (bestIsRow) {
    for (let x = 0; x < W; x++) buf[x] = g[bestId * W + x]!;
  } else {
    for (let y = 0; y < H; y++) buf[y] = g[y * W + bestId]!;
  }
  const cnt = analyzeCount(buf, clues);
  if (cnt < 0) return null;
  // Try one branch: apply a placement (or a single cell value), propagate,
  // probe shallowly, recurse.
  const tryBranch = (
    t: Int8Array,
    ts: Uint8Array,
    initial: number[],
  ): Int8Array | null => {
    const r = propagate(t, pz, ts, initial);
    if (r < 0) return null;
    // Probing after a branch is only affordable when few cells are left;
    // deeper in the search, line solving alone must carry the branch.
    if (depth === 0 && unknowns(t) <= 200) {
      const rp = probe(t, pz, ts);
      if (rp < 0) return null;
    }
    if (unknowns(t) === 0) return t;
    return search(t, pz, ts, depth + 1);
  };
  if (cnt <= 64) {
    const pls = enumPlacements(buf, clues, 64);
    if (typeof pls === 'number') return null;
    const perp: number[] = [];
    if (bestIsRow) {
      for (let x = 0; x < W; x++) perp.push(H + x);
    } else {
      for (let y = 0; y < H; y++) perp.push(y);
    }
    for (const pl of pls) {
      const t = g.slice();
      const ts = settled.slice();
      applyLine(t, ts, pz, bestIsRow, bestId, pl);
      const solved = tryBranch(t, ts, perp);
      if (solved) return solved;
      if (budgetOut) return null;
    }
    return null;
  }
  // Too many placements: branch on the first unknown cell of the line.
  let ci = -1;
  if (bestIsRow) {
    for (let x = 0; x < W; x++) {
      if (g[bestId * W + x] === 0) {
        ci = bestId * W + x;
        break;
      }
    }
  } else {
    for (let y = 0; y < H; y++) {
      if (g[y * W + bestId] === 0) {
        ci = y * W + bestId;
        break;
      }
    }
  }
  if (ci === -1) return null;
  const y = Math.floor(ci / W);
  const x = ci % W;
  for (const v of [1, 2]) {
    const t = g.slice();
    const ts = settled.slice();
    t[ci] = v;
    ts[y] = 0;
    ts[H + x] = 0;
    const solved = tryBranch(t, ts, [y, H + x]);
    if (solved) return solved;
    if (budgetOut) return null;
  }
  return null;
}

function solvePuzzle(pz: Puzzle): Int8Array {
  const { W, H } = pz;
  const g = new Int8Array(W * H);
  const settled = new Uint8Array(H + W);
  const side = Math.max(W, H);
  if (side <= 30) {
    workLimit = 300000;
    nodeLimit = 20000;
  } else if (side <= 50) {
    workLimit = 500000;
    nodeLimit = 20000;
  } else {
    // The 60-70-side puzzles stall line solving (loose clues, ~all cells
    // unknown) and search barely dents them even at 900k work; cap the
    // spend so the whole 10-puzzle run stays well inside the 60 s wall.
    workLimit = 100000;
    nodeLimit = 2000;
  }
  work = 0;
  nodes = 0;
  budgetOut = false;
  let r = propagate(g, pz, settled, null);
  if (r === 0) r = probe(g, pz, settled);
  let solved: Int8Array | null = null;
  if (r === 0 && unknowns(g) === 0) {
    solved = g;
  } else if (r === 0) {
    solved = search(g, pz, settled, 0);
  }
  return solved ?? g;
}

function parsePuzzle(text: string): Puzzle {
  const lines = text.split('\n');
  const [W, H] = lines[0]!.trim().split(/\s+/).map(Number);
  const clue = (s: string | undefined): number[] => {
    const t = (s ?? '').trim();
    if (t === '' || t === '0') return [];
    return t.split(/\s+/).map(Number);
  };
  const rows: number[][] = [];
  for (let y = 0; y < H!; y++) rows.push(clue(lines[1 + y]));
  const cols: number[][] = [];
  for (let x = 0; x < W!; x++) cols.push(clue(lines[1 + H! + x]));
  return { W: W!, H: H!, rows, cols };
}

function clueOfLine(cells: number[]): number[] {
  const out: number[] = [];
  let run = 0;
  for (const c of cells) {
    if (c) run++;
    else if (run > 0) {
      out.push(run);
      run = 0;
    }
  }
  if (run > 0) out.push(run);
  return out;
}

function verify(g: Int8Array, pz: Puzzle): boolean {
  const same = (a: number[], b: number[]) =>
    a.length === b.length && a.every((v, i) => v === b[i]);
  for (let y = 0; y < pz.H; y++) {
    const row: number[] = [];
    for (let x = 0; x < pz.W; x++) row.push(g[y * pz.W + x] === 1 ? 1 : 0);
    if (!same(clueOfLine(row), pz.rows[y]!)) return false;
  }
  for (let x = 0; x < pz.W; x++) {
    const col: number[] = [];
    for (let y = 0; y < pz.H; y++) col.push(g[y * pz.W + x] === 1 ? 1 : 0);
    if (!same(clueOfLine(col), pz.cols[x]!)) return false;
  }
  return true;
}

const I = process.env.MAKEFUN_INPUT_DIR ?? '/input';
const O = process.env.MAKEFUN_OUTPUT_DIR ?? '/output';
for (const id of readdirSync(I).sort()) {
  const pz = parsePuzzle(readFileSync(join(I, id, 'puzzle.txt'), 'utf8'));
  const g = solvePuzzle(pz);
  const lines: string[] = [];
  for (let y = 0; y < pz.H; y++) {
    let s = '';
    for (let x = 0; x < pz.W; x++) s += g[y * pz.W + x] === 1 ? '#' : '.';
    lines.push(s);
  }
  mkdirSync(join(O, id), { recursive: true });
  writeFileSync(join(O, id, 'solution.txt'), lines.join('\n') + '\n');
  const unk = unknowns(g);
  const ok = unk === 0 && verify(g, pz);
  console.error(
    `${id} ${pz.W}x${pz.H} solved=${ok} unknowns=${unk} work=${work} nodes=${nodes}`,
  );
}
