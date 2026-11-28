// diff-speed-01: a faster drop-in for makefun-diff 1.0.0.
// It answers exactly as makefun-diff does on every input: the same line
// tokenisation, the same common prefix/suffix trim, the same greedy Myers
// search (furthest-on-diagonal, deletion wins ties, no edge pruning, snake
// after every step), and the same patch layout (CONTEXT 3, hunks merged
// across at most 6 kept lines, "%" after a line with no newline).
//
// Speed comes from representation, not from a different algorithm:
//  - every distinct line is interned once to a small integer id, so the
//    search compares integers instead of strings;
//  - the search keeps one Int32Array of furthest old positions per edit
//    depth d (a snapshot), instead of one linked-list path object per
//    diagonal; the edit script is recovered by backtracking the snapshots
//    with the very same candidate/tie-break rules;
//  - the middle region's ids are copied once into sentinel-terminated
//    Int32Arrays, so the snake loop is a single integer comparison with
//    no bounds checks, and the end of the search is only tested on the
//    one diagonal that can reach it (k = n - m).

/** The patch's first word. */
const FORMAT = 'makefun-diff/1';

/** The kept lines a hunk shows before and after each change run. */
const CONTEXT = 3;

const KEEP = 0;
const DELETE = 1;
const INSERT = 2;

/**
 * Split a text into its lines and intern each line to an integer id.
 * `parts` are text.split('\n'); every part but possibly the last is a line
 * that ends with "\n", the last part is a line only when it is not empty,
 * and then it ends its text with no newline. A line's id is (base << 1) |
 * bare, so a line "a\n" and a bare last line "a" get different ids while
 * equal lines get the same one in either text. Lines are appended to
 * `lines` (the part, without its "\n"), ids to `ids`; `map` is shared by
 * both texts. Returns whether the text's last line is bare.
 */
function tokenize(text, map, lines, ids) {
  const parts = text.split('\n');
  const last = parts.length - 1;
  for (let i = 0; i < last; i++) {
    const part = parts[i];
    let base = map.get(part);
    if (base === undefined) { base = map.size; map.set(part, base); }
    lines.push(part);
    ids.push(base << 1);
  }
  if (parts[last] !== '') {
    const part = parts[last];
    let base = map.get(part);
    if (base === undefined) { base = map.size; map.set(part, base); }
    lines.push(part);
    ids.push((base << 1) | 1);
    return true;
  }
  return false;
}

/**
 * The edit runs of the middle region A[0..n) into B[0..m),
 * [{ kind, count }] in order, kind 0 keep / 1 delete / 2 insert.
 * A and B are Int32Array ids; A[n] is -1 and B[m] is -2, sentinels that
 * differ from every real id and from each other, so a snake stops exactly
 * at either text's end. The search is makefun-diff's greedy Myers,
 * replayed exactly; the snapshots hold the furthest old position (last
 * consumed old index, -1 for none, -2 for no path) per diagonal.
 */
function editRuns(A, B, n, m) {
  if (n === 0 && m === 0) return [];
  if (n === 0) return [{ kind: INSERT, count: m }];
  if (m === 0) return [{ kind: DELETE, count: n }];

  // snaps[d] holds depth d's furthest old positions, at index (k + d) >> 1:
  // the last consumed old index, -1 for none, -2 for no path.
  const snaps = [];
  let x = -1;
  let y = -1;
  while (A[x + 1] === B[y + 1]) { x++; y++; }
  const v0 = new Int32Array(1);
  v0[0] = x;
  snaps.push(v0);
  if (x === n - 1 && y === m - 1) {
    return x >= 0 ? [{ kind: KEEP, count: x + 1 }] : [];
  }

  const endK = n - m;
  const maxD = n + m;
  let D = -1;
  let kFinal = 0;
  let prev = v0;
  for (let d = 1; d <= maxD; d++) {
    const cur = new Int32Array(d + 1);
    let done = false;
    // iD/iI are prev's indices for diagonals k-1 / k+1; they rise by one
    // per step. iD starts -1 (diagonal -d-1 is out of range), iI starts 0.
    let iD = -1;
    let iI = 0;
    for (let k = -d, idx = 0; k <= d; k += 2, idx++, iD++, iI++) {
      let byDel = -2;
      let byIns = -2;
      if (iD >= 0) {
        const rm = prev[iD];
        if (rm !== -2 && rm + 1 < n) byDel = rm + 1;
      }
      if (iI < d) {
        const ad = prev[iI];
        if (ad !== -2 && ad - k < m) byIns = ad;
      }
      if (byDel === -2 && byIns === -2) { cur[idx] = -2; continue; }
      let nx = byDel >= byIns ? byDel : byIns;
      let ny = nx - k;
      while (A[nx + 1] === B[ny + 1]) { nx++; ny++; }
      cur[idx] = nx;
      if (k === endK && nx === n - 1) { D = d; kFinal = k; done = true; break; }
    }
    snaps.push(cur);
    if (done) break;
    prev = cur;
  }
  if (D === -1) throw new Error('makefun-diff: the search ended without reaching both ends');

  // Backtrack the snapshots with the same candidate/tie-break rules the
  // forward search used, collecting runs in reverse and merging neighbours
  // of one kind.
  const rev = [];
  const pushRev = (kind, count) => {
    if (count <= 0) return;
    const last = rev[rev.length - 1];
    if (last !== undefined && last.kind === kind) last.count += count;
    else rev.push({ kind, count });
  };
  let k = kFinal;
  for (let d = D; d >= 1; d--) {
    const curV = snaps[d][(k + d) >> 1];
    const prevArr = snaps[d - 1];
    const pd = d - 1;
    let byDel = -2;
    let byIns = -2;
    if (k - 1 >= -pd) {
      const rm = prevArr[(k + d - 2) >> 1];
      if (rm !== -2 && rm + 1 < n) byDel = rm + 1;
    }
    if (k + 1 <= pd) {
      const ad = prevArr[(k + d) >> 1];
      if (ad !== -2 && ad - k < m) byIns = ad;
    }
    const isDel = byDel >= byIns;
    const landing = isDel ? byDel : byIns;
    pushRev(KEEP, curV - landing);
    pushRev(isDel ? DELETE : INSERT, 1);
    k = isDel ? k - 1 : k + 1;
  }
  pushRev(KEEP, snaps[0][0] + 1);
  rev.reverse();
  return rev;
}

/** A line as the patch writes it: its op, the line, a newline, and "%" on a line of its own when it had none. */
function written(op, line, bare) {
  const ch = op === KEEP ? '=' : op === DELETE ? '-' : '+';
  return bare ? ch + line + '\n%\n' : ch + line + '\n';
}

/** make.fun's own patch of input.old into input.new, as makefun-diff 1.0.0 writes it. */
function diffPatch(oldText, newText) {
  const map = new Map();
  const aLines = [];
  const bLines = [];
  const aIds = [];
  const bIds = [];
  const aBare = tokenize(oldText, map, aLines, aIds);
  const bBare = tokenize(newText, map, bLines, bIds);
  const n = aIds.length;
  const m = bIds.length;
  const aArr = Int32Array.from(aIds);
  const bArr = Int32Array.from(bIds);

  // The common prefix, then the common suffix of what is left.
  let prefix = 0;
  while (prefix < n && prefix < m && aArr[prefix] === bArr[prefix]) prefix++;
  let suffix = 0;
  while (suffix < n - prefix && suffix < m - prefix && aArr[n - 1 - suffix] === bArr[m - 1 - suffix]) suffix++;

  // The middle region, copied once into sentinel-terminated arrays.
  const mn = n - prefix - suffix;
  const mm = m - prefix - suffix;
  const A = new Int32Array(mn + 1);
  const B = new Int32Array(mm + 1);
  A.set(aArr.subarray(prefix, n - suffix));
  B.set(bArr.subarray(prefix, m - suffix));
  A[mn] = -1;
  B[mm] = -2;

  const runs = [];
  if (prefix > 0) runs.push({ kind: KEEP, count: prefix });
  const mid = editRuns(A, B, mn, mm);
  for (let i = 0; i < mid.length; i++) runs.push(mid[i]);
  if (suffix > 0) runs.push({ kind: KEEP, count: suffix });

  // The change runs: each a stretch of deletions and insertions between two kept lines, at old line o and new line p.
  const changes = [];
  let o = 0;
  let p = 0;
  let deleted = 0;
  let inserted = 0;
  for (let i = 0; i < runs.length; i++) {
    const r = runs[i];
    if (r.kind === KEEP) { o += r.count; p += r.count; continue; }
    let c = changes[changes.length - 1];
    if (c === undefined || c.o + c.dels !== o || c.p + c.ins !== p) {
      c = { o, p, dels: 0, ins: 0 };
      changes.push(c);
    }
    if (r.kind === DELETE) { c.dels += r.count; o += r.count; deleted += r.count; }
    else { c.ins += r.count; p += r.count; inserted += r.count; }
  }

  // The hunks: change runs at most 2 * CONTEXT kept lines apart share one.
  const hunks = [];
  for (let i = 0; i < changes.length; i++) {
    const c = changes[i];
    const h = hunks[hunks.length - 1];
    const prev = h !== undefined ? h[h.length - 1] : undefined;
    if (prev !== undefined && c.o - (prev.o + prev.dels) <= 2 * CONTEXT) h.push(c);
    else hunks.push([c]);
  }

  const out = [`${FORMAT} old=${n} new=${m} hunks=${hunks.length} deleted=${deleted} inserted=${inserted}\n`];
  const aLast = n - 1;
  const bLast = m - 1;
  for (let hi = 0; hi < hunks.length; hi++) {
    const h = hunks[hi];
    const first = h[0];
    const last = h[h.length - 1];
    const oldStart = Math.max(0, first.o - CONTEXT);
    const newStart = first.p - (first.o - oldStart);
    const after = Math.min(CONTEXT, n - (last.o + last.dels));
    const oldEnd = last.o + last.dels + after;
    const newEnd = last.p + last.ins + after;
    out.push(`@ ${oldStart + 1} ${oldEnd - oldStart} ${newStart + 1} ${newEnd - newStart}\n`);
    let at = oldStart;
    for (let ci = 0; ci < h.length; ci++) {
      const c = h[ci];
      for (; at < c.o; at++) out.push(written(KEEP, aLines[at], aBare && at === aLast));
      for (let j = 0; j < c.dels; j++) out.push(written(DELETE, aLines[c.o + j], aBare && c.o + j === aLast));
      for (let j = 0; j < c.ins; j++) out.push(written(INSERT, bLines[c.p + j], bBare && c.p + j === bLast));
      at = c.o + c.dels;
    }
    for (; at < oldEnd; at++) out.push(written(KEEP, aLines[at], aBare && at === aLast));
  }
  return out.join('');
}

/** makefun-diff 1.0.0's answer for one case's input. */
export function run(input) {
  if (input === null || typeof input !== 'object' || typeof input.old !== 'string' || typeof input.new !== 'string') {
    throw new TypeError('makefun-diff: the input is { old, new }, two strings');
  }
  return diffPatch(input.old, input.new);
}
