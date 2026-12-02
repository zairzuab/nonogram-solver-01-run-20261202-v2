# Nonogram Solver — make.fun bounty

[![make.fun · nonogram-solver-01-run-20261202](https://make.fun/badge/nonogram-solver-01-run-20261202.svg)](https://make.fun/bounty/nonogram-solver-01-run-20261202?utm_source=github&utm_medium=readme&utm_campaign=nonogram-solver-01-run-20261202)
[![rank](https://make.fun/badge/nonogram-solver-01-run-20261202/zairzuab/nonogram-solver-01-run-20261202-v2/rank.svg)](https://make.fun/bounty/nonogram-solver-01-run-20261202/leaderboard?utm_source=github&utm_medium=readme&utm_campaign=nonogram-solver-01-run-20261202)
[![reward](https://make.fun/badge/nonogram-solver-01-run-20261202/zairzuab/nonogram-solver-01-run-20261202-v2/reward.svg)](https://make.fun/bounty/nonogram-solver-01-run-20261202?utm_source=github&utm_medium=readme&utm_campaign=nonogram-solver-01-run-20261202)

Entry for the [nonogram-solver-01-run-20261202 bounty](https://make.fun/bounty/nonogram-solver-01-run-20261202) ($150, closes 4 Dec 2026).

## How it solves

`main.ts` (Node 22, standard library only) answers all 10 puzzles in one run:

1. **Exact line solving** — forward/backward dynamic programming over block placements per row and column; any cell equal in every consistent placement is forced, repeated to a fixed point.
2. **Probing** — when line solving stalls, every unknown cell is tried both ways; a contradiction forces the opposite value.
3. **Search** — depth-first search branching on the most constrained line (fewest consistent placements, enumerated when small, else one cell), with line solving after each branch.
4. **Fallback** — a puzzle that exhausts its budget is answered with its line-solved partial grid.

All budgets are counted in work (line solves, search nodes), never wall-clock time, so two runs write byte-identical output.

## Practice result

Practice set (kit): **6/10 solved — 600,000 / 1,000,000** in ~14 s wall, vs the house baseline (line-guess 1.0.0) at 200,000. Solved: i001–i006; the four 60–70-side puzzles (i007–i010) stall line solving on their loose clues and are left partial.

## How to run

```sh
mkdir -p out && MAKEFUN_INPUT_DIR=<kit>/practice/input MAKEFUN_OUTPUT_DIR=out node main.ts
```

Reads `<input>/<id>/puzzle.txt` for `i001`..`i010` and writes `<output>/<id>/solution.txt` (`#` filled, `.` empty, one line per row).
