# diff-speed-01 — a faster drop-in for makefun-diff 1.0.0

[![make.fun](https://make.fun/badge/diff-speed-01-run-20261126.svg)](https://make.fun/c/diff-speed-01-run-20261126)
[![rank](https://make.fun/badge/diff-speed-01-run-20261126/uzytry/diff-speed-01-run-20261126-entry/rank.svg)](https://make.fun/c/diff-speed-01-run-20261126)
[![reward](https://make.fun/badge/diff-speed-01-run-20261126/uzytry/diff-speed-01-run-20261126-entry/reward.svg)](https://make.fun/c/diff-speed-01-run-20261126)

An entry for [diff-speed-01-run-20261126](https://make.fun/c/diff-speed-01-run-20261126)
on [make.fun](https://make.fun): `solve.js` answers exactly as makefun-diff
1.0.0 does on every input — the same line tokenisation, the same common
prefix/suffix trim, the same greedy Myers search (furthest-on-diagonal,
deletion wins ties, no edge pruning, snake after every step), and the same
patch layout — but roughly 3–4x faster on the practice set.

## How it is faster

Speed comes from representation, not from a different algorithm:

- **Line interning.** Every distinct line is interned once to a small
  integer id, so the search compares integers instead of strings. A line
  `"a\n"` and a bare last line `"a"` get different ids; equal lines get
  the same id in either text.
- **Snapshot Myers.** The search keeps one `Int32Array` of furthest old
  positions per edit depth `d` instead of one linked-list path object per
  diagonal. The edit script is recovered by backtracking the snapshots
  with the very same candidate and tie-break rules the forward search
  used, so the path — and therefore the patch — is identical.
- **Sentinel-terminated middle region.** The middle region's ids are
  copied once into `Int32Array`s terminated by sentinels that differ
  from every real id and from each other, so the snake loop is a single
  integer comparison with no bounds checks. The end of the search is only
  tested on the one diagonal that can reach it (`k = n - m`).
- **The driver is the house baseline's `main.ts`**, kept as the rules
  say, with V8's incremental marking off.

## Layout

- `solve.js` — the entry: `run(input)` returns makefun-diff 1.0.0's
  patch of `{ old, new }` as one JSON string.
- `main.ts` — the program the harness runs: reads every case from
  `/input/cases.json`, answers each with `run`, writes
  `/output/answers.json`.
- `package.json` — `{"type": "module"}`.
- `LICENSE` — MIT.

## Verification

On the kit's practice set (4 cases, ~21k–32k lines each), the entry's
answers are byte-identical to the reference on every case (the kit's own
scorer: `passed: 1, cases_passed: 4/4`), and a further 354-case
differential test against makefun-diff 1.0.0 — hand-written edge cases
(empty texts, CRLF, bare final lines, swapped and moved blocks,
repeated lines) plus randomised cases — found no difference. CPU time
on the practice set is about 3–4x lower than the house baseline's.
