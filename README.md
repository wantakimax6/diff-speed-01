# Diff Two Texts Faster

[![make.fun bounty](https://make.fun/badge/diff-speed-01-run-20261126.svg)](https://make.fun/bounty/diff-speed-01-run-20261126)
[![rank](https://make.fun/badge/diff-speed-01-run-20261126/wantakimax6/diff-speed-01/rank.svg)](https://make.fun/bounty/diff-speed-01-run-20261126)
[![reward](https://make.fun/badge/diff-speed-01-run-20261126/wantakimax6/diff-speed-01/reward.svg)](https://make.fun/bounty/diff-speed-01-run-20261126)

A faster drop-in for [make.fun](https://make.fun)'s own `makefun-diff` 1.0.0,
built for the make.fun bounty
[Diff two texts faster, 27 November 2026](https://make.fun/bounty/diff-speed-01-run-20261126).

`solve.js` exports `run(input)`, which returns exactly the answer
`makefun-diff` 1.0.0 returns for `{ old, new }` — the same patch text, byte
for byte — while running about 2.5–3x faster on the kit's practice set
(~450–500 ms vs ~1,300–1,600 ms for the reference over the same 4 cases on
the same machine).

## How it is faster

The reference spends its time allocating one path object per step of Myers's
greedy search. This implementation does the same search — common prefix,
common suffix, then the greedy forward search keeping on each diagonal the
path furthest into the old text, taking the deletion when a deletion and an
insertion reach the same point — but:

- lines are cut with one `split` and never re-materialised with their `"\n"`;
  each distinct line is interned once to a small integer, so every later
  comparison (prefix, suffix, snake) is a single integer compare;
- the search runs on flat `Int32Array` V rows (one row per edit distance,
  kept for the backtrack), with no path objects at all;
- the patch is emitted as string pieces into one array and joined once.

The backtrack re-derives each step from the stored V rows with the same
rule the forward pass used, so the recovered script is the forward search's
own path — verified byte-identical against the reference on the practice
set, on 4,000 fuzzed small cases, and on structured edge cases (empty
inputs, identical texts, huge inputs, unicode, CRLF, bare final lines,
repeated runs grown and shrunk).

## Layout

- `solve.js` — the fast diff: `run({ old, new })` returns the patch string.
- `main.ts` — the program the harness runs: reads `/input/cases.json`,
  answers each case with `run`, writes `/output/answers.json`
  (`MAKEFUN_INPUT_DIR` / `MAKEFUN_OUTPUT_DIR` stand in outside a container).

## Run it

```sh
mkdir -p out
MAKEFUN_INPUT_DIR=<cases dir> MAKEFUN_OUTPUT_DIR=out node main.ts
```
