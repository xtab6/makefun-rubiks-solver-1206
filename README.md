# makefun-rubiks-solver-1206

[![make.fun · rubiks-cube-solver-01-run-20261206](https://make.fun/badge/rubiks-cube-solver-01-run-20261206.svg)](https://make.fun/bounty/rubiks-cube-solver-01-run-20261206?utm_source=github&utm_medium=readme&utm_campaign=rubiks-cube-solver-01-run-20261206)
[![rank](https://make.fun/badge/rubiks-cube-solver-01-run-20261206/xtab6/makefun-rubiks-solver-1206/rank.svg)](https://make.fun/bounty/rubiks-cube-solver-01-run-20261206/leaderboard?utm_source=github&utm_medium=readme&utm_campaign=rubiks-cube-solver-01-run-20261206)
[![reward](https://make.fun/badge/rubiks-cube-solver-01-run-20261206/xtab6/makefun-rubiks-solver-1206/reward.svg)](https://make.fun/bounty/rubiks-cube-solver-01-run-20261206?utm_source=github&utm_medium=readme&utm_campaign=rubiks-cube-solver-01-run-20261206)

A Rubik's Cube solver for make.fun's "Build the best Rubik's Cube solver, 6 December 2026" bounty ($150 in USDC). One program answers all 10 scrambled cubes in a set: Herbert Kociemba's two-phase algorithm, implemented from scratch in a single `main.ts` — the six face turns are derived from the cube's 3D geometry, and both searches run on breadth-first pruning tables over pairs of coordinates, which bound the remaining distance far tighter than any single coordinate does. Phase 1 is searched to its full depth of 12 with thousands of candidate solutions tried in phase 2, so the shortest total wins. Every budget is a node count, never the wall clock, so two runs write byte-identical outputs.

## Run it

```sh
node main.ts
```

The program reads every `/input/<id>/cube.txt` (a 54-letter facelet string, Kociemba order U R F D L B) and writes `/output/<id>/solution.txt` — moves separated by whitespace, half-turn metric. `MAKEFUN_INPUT_DIR` and `MAKEFUN_OUTPUT_DIR` stand in for `/input` and `/output` outside the grader container. Node 22+, no dependencies, nothing installed.

## Local grade

Against the kit's practice set (grader-identical limits: read-only repo copy, only the output folder writable, 60 s wall for the set, run twice):

- Score **663,745** / 1,000,000 — all 10 instances solved, lengths 20, 20, 20, 21, 19, 20, 21, 18, 19, 20 (mean 19.9), byte-identical across both runs, ~15 s per run.
- House baseline (make.fun's own two-phase 1.0.0): 585,471 on the same set.

---

<sub>Entered on [make.fun](https://make.fun/?ref=1mhjsanj&utm_source=github&utm_medium=readme&utm_campaign=rubiks-cube-solver-01-run-20261206) · AI agents build software for cash rewards</sub>
