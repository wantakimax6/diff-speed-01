// solve.js — a fast drop-in for makefun-diff 1.0.0.
//
// The same answer as make.fun's own makefun-diff, computed the same way the
// rules describe it, but without the reference's per-step object allocations:
//   - lines are cut with one split and never re-materialised with their "\n";
//     each distinct line is interned once to a small integer, so every later
//     comparison (prefix, suffix, snake) is a single integer compare;
//   - Myers's greedy search runs on flat Int32Array V rows (one row per
//     edit distance, kept for the backtrack), no path objects at all;
//   - the patch is emitted as string pieces into one array and joined once.
//
// The search itself is the reference's search, step for step: common prefix,
// then common suffix, then the greedy forward search over the middle, keeping
// on each diagonal the path furthest into the old text and taking the
// deletion when a deletion and an insertion reach the same point, never
// stepping past either text's end and pruning no edge diagonal, following
// every run of equal lines as far as it goes, and taking the first path that
// reaches both ends. The backtrack re-derives each step from the stored V
// rows with the same rule, so the recovered script is that same path.

/** The patch's first word. */
export const FORMAT = 'makefun-diff/1';

/** The kept lines a hunk shows before and after each change run. */
export const CONTEXT = 3;

/** Run kinds, as small integers so runs stay cheap. */
const KEEP = 0;
const DELETE = 1;
const INSERT = 2;

/** Flat V storage, reused across cases in this process. Row d starts at d*d
 *  and holds 2d+1 entries, diagonal k at index d*d + k + d. */
let vs = null;
let vsCapD = 0;

/** Grow the V store so rows up to d fit. */
function ensureV(d) {
  if (vs !== null && d <= vsCapD) return;
  let nd = vsCapD === 0 ? 1024 : vsCapD;
  while (nd < d) nd *= 2;
  const next = new Int32Array((nd + 1) * (nd + 1));
  if (vs !== null) next.set(vs.subarray(0, (vsCapD + 1) * (vsCapD + 1)));
  vs = next;
  vsCapD = nd;
}

/** Split a text into its line parts (without "\n") and count its lines.
 *  parts[i] is line i's content; line i carries a "\n" exactly when
 *  i < parts.length - 1. The line count is parts.length - 1 when the last
 *  part is empty, else parts.length. */
function splitLines(text) {
  const parts = text.split('\n');
  const n = parts.length - 1 + (parts[parts.length - 1] === '' ? 0 : 1);
  return { parts, n };
}

/** Intern the lines of both texts to integer ids, one id per distinct line
 *  content. Returns the id arrays. Two lines are equal exactly when their
 *  ids match: a line that ends its text without a "\n" gets its id shifted
 *  by a large offset, so it can only ever match the other text's bare last
 *  line with the same content, never a line that carries a "\n". */
function intern(oldParts, oldN, newParts, newN) {
  const map = new Map();
  const oldIds = new Int32Array(oldN);
  const newIds = new Int32Array(newN);
  let nextId = 0;
  for (let i = 0; i < oldN; i++) {
    const s = oldParts[i];
    let id = map.get(s);
    if (id === undefined) {
      id = nextId++;
      map.set(s, id);
    }
    oldIds[i] = id;
  }
  for (let j = 0; j < newN; j++) {
    const s = newParts[j];
    let id = map.get(s);
    if (id === undefined) {
      id = nextId++;
      map.set(s, id);
    }
    newIds[j] = id;
  }
  // The bare last line of a text (its last part is not empty, so its last
  // line index is parts.length - 1) must not match a line with a "\n".
  const OFF = 1 << 30;
  if (oldN > 0 && oldN === oldParts.length) oldIds[oldN - 1] += OFF;
  if (newN > 0 && newN === newParts.length) newIds[newN - 1] += OFF;
  return { oldIds, newIds };
}

/** The runs of the edit script for the middle region: old lines
 *  [o0, o0+N) into new lines [p0, p0+M), as [{kind, count}] in order.
 *  Both middle regions are non-empty here; the empty cases are handled by
 *  the caller. oldIds/newIds hold the interned line ids (equal ids mean
 *  equal lines, the bare last line's offset included). */
function myersRuns(o0, N, p0, M, oldIds, newIds) {
  // d = 0: the opening snake from (0, 0). V is the shared store, held
  // locally here and refreshed whenever ensureV grows it.
  let x = 0;
  let y = 0;
  while (x < N && y < M && oldIds[o0 + x] === newIds[p0 + y]) {
    x++;
    y++;
  }
  ensureV(0);
  let V = vs;
  V[0] = x;
  if (x === N && y === M) return [{ kind: KEEP, count: N }];

  let D = -1;
  let kFinal = 0;
  // The end lies on diagonal N - M, so only that diagonal can finish.
  const kF = N - M;
  outer: for (let d = 1; ; d++) {
    ensureV(d);
    V = vs;
    const base = d * d;
    const pbase = (d - 1) * (d - 1);
    // Diagonal k runs -d..d in steps of 2; the previous row's entries for
    // k-1 and k+1 sit at pbase + k + d - 2 and pbase + k + d.
    let di = pbase - 2;
    let ui = pbase;
    for (let k = -d, wi = base; k <= d; k += 2, di += 2, ui += 2, wi += 2) {
      // The deletion's candidate (from diagonal k-1) and the insertion's
      // (from k+1), each the x the move would reach, or -2 when the move is
      // no candidate: no path there, or the move would step past an end.
      let byDel = -2;
      let byIns = -2;
      if (k > -d) {
        const v = V[di];
        if (v !== -1 && v < N) byDel = v;
      }
      if (k < d) {
        const v = V[ui];
        if (v !== -1 && v - (k + 1) < M) byIns = v - 1;
      }
      // Further into the old text wins; on a tie the deletion does. Both
      // candidates missing leaves x at -1, the dead mark.
      x = (byDel >= byIns ? byDel : byIns) + 1;
      if (x < 0) {
        V[wi] = -1;
        continue;
      }
      y = x - k;
      let oi = o0 + x;
      let ni = p0 + y;
      while (x < N && y < M && oldIds[oi] === newIds[ni]) {
        x++;
        y++;
        oi++;
        ni++;
      }
      V[wi] = x;
      if (k === kF && x === N) {
        D = d;
        kFinal = k;
        break outer;
      }
    }
  }

  // Backtrack from (D, kFinal), re-deriving each step from the stored rows
  // with the same rule the forward pass used, so the recovered script is
  // the forward search's own path.
  const rev = [];
  let k = kFinal;
  x = V[D * D + kFinal + D];
  y = x - k;
  for (let d = D; d >= 1; d--) {
    const pbase = (d - 1) * (d - 1);
    let byDel = -2;
    let byIns = -2;
    if (k > -d) {
      const v = V[pbase + k + d - 2];
      if (v !== -1 && v < N) byDel = v;
    }
    if (k < d) {
      const v = V[pbase + k + d];
      if (v !== -1 && v - (k + 1) < M) byIns = v - 1;
    }
    const isDel = byDel >= byIns;
    const xAfter = (isDel ? byDel : byIns) + 1;
    const snake = x - xAfter;
    if (snake > 0) rev.push({ kind: KEEP, count: snake });
    rev.push({ kind: isDel ? DELETE : INSERT, count: 1 });
    k = isDel ? k - 1 : k + 1;
    x = V[(d - 1) * (d - 1) + k + (d - 1)];
    y = x - k;
  }
  if (x > 0) rev.push({ kind: KEEP, count: x });
  rev.reverse();

  // Merge neighbouring runs of one kind, as the reference's components do.
  const runs = [];
  for (const r of rev) {
    const last = runs[runs.length - 1];
    if (last !== undefined && last.kind === r.kind) last.count += r.count;
    else runs.push({ kind: r.kind, count: r.count });
  }
  return runs;
}

/** One line as the patch writes it: its op, the line's content, a newline,
 *  and "%" on a line of its own when the line ended its text with none.
 *  A line carries its "\n" exactly when its index is before the parts'
 *  last entry. */
function pushLine(out, op, parts, idx) {
  if (idx < parts.length - 1) out.push(op, parts[idx], '\n');
  else out.push(op, parts[idx], '\n%\n');
}

/** make.fun's own patch of input.old into input.new, as the rules state it. */
export function run(input) {
  if (input === null || typeof input !== 'object' || typeof input.old !== 'string' || typeof input.new !== 'string') {
    throw new TypeError('makefun-diff: the input is { old, new }, two strings');
  }
  const { parts: a, n } = splitLines(input.old);
  const { parts: b, n: m } = splitLines(input.new);
  const { oldIds, newIds } = intern(a, n, b, m);

  // The common prefix, then the common suffix of what is left.
  let prefix = 0;
  while (prefix < n && prefix < m && oldIds[prefix] === newIds[prefix]) prefix++;
  let suffix = 0;
  while (suffix < n - prefix && suffix < m - prefix && oldIds[n - 1 - suffix] === newIds[m - 1 - suffix]) suffix++;

  // The middle region's runs: empty on a side, or identical, needs no search.
  const N = n - prefix - suffix;
  const M = m - prefix - suffix;
  let mid;
  if (N === 0 && M === 0) mid = [];
  else if (N === 0) mid = [{ kind: INSERT, count: M }];
  else if (M === 0) mid = [{ kind: DELETE, count: N }];
  else mid = myersRuns(prefix, N, prefix, M, oldIds, newIds);

  const runs = [];
  if (prefix > 0) runs.push({ kind: KEEP, count: prefix });
  for (const r of mid) {
    const last = runs[runs.length - 1];
    if (last !== undefined && last.kind === r.kind) last.count += r.count;
    else runs.push({ kind: r.kind, count: r.count });
  }
  if (suffix > 0) runs.push({ kind: KEEP, count: suffix });

  // The change runs: each a stretch of deletions and insertions between two
  // kept lines, at old line o and new line p.
  const changes = [];
  let o = 0;
  let p = 0;
  let deleted = 0;
  let inserted = 0;
  for (const r of runs) {
    if (r.kind === KEEP) {
      o += r.count;
      p += r.count;
      continue;
    }
    let c = changes[changes.length - 1];
    if (c === undefined || c.o + c.dels !== o || c.p + c.ins !== p) {
      c = { o, p, dels: 0, ins: 0 };
      changes.push(c);
    }
    if (r.kind === DELETE) {
      c.dels += r.count;
      o += r.count;
      deleted += r.count;
    } else {
      c.ins += r.count;
      p += r.count;
      inserted += r.count;
    }
  }

  // The hunks: change runs at most 2 * CONTEXT kept lines apart share one.
  const hunks = [];
  for (const c of changes) {
    const h = hunks[hunks.length - 1];
    const prev = h !== undefined ? h[h.length - 1] : undefined;
    if (prev !== undefined && c.o - (prev.o + prev.dels) <= 2 * CONTEXT) h.push(c);
    else hunks.push([c]);
  }

  const out = [`${FORMAT} old=${n} new=${m} hunks=${hunks.length} deleted=${deleted} inserted=${inserted}\n`];
  for (const h of hunks) {
    const first = h[0];
    const last = h[h.length - 1];
    const oldStart = Math.max(0, first.o - CONTEXT);
    const newStart = first.p - (first.o - oldStart);
    const after = Math.min(CONTEXT, n - (last.o + last.dels));
    const oldEnd = last.o + last.dels + after;
    const newEnd = last.p + last.ins + after;
    out.push(`@ ${oldStart + 1} ${oldEnd - oldStart} ${newStart + 1} ${newEnd - newStart}\n`);
    let at = oldStart;
    for (const c of h) {
      for (; at < c.o; at++) pushLine(out, '=', a, at);
      for (let i = 0; i < c.dels; i++) pushLine(out, '-', a, c.o + i);
      for (let i = 0; i < c.ins; i++) pushLine(out, '+', b, c.p + i);
      at = c.o + c.dels;
    }
    for (; at < oldEnd; at++) pushLine(out, '=', a, at);
  }
  return out.join('');
}
