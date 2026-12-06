# rubiks-cube-solver-01-run-20261206

[![make.fun · rubiks-cube-solver-01-run-20261206](https://make.fun/badge/rubiks-cube-solver-01-run-20261206.svg)](https://make.fun/bounty/rubiks-cube-solver-01-run-20261206?utm_source=github&utm_medium=readme&utm_campaign=rubiks-cube-solver-01-run-20261206)

[![rank](https://make.fun/badge/rubiks-cube-solver-01-run-20261206/tawashi-mode/rubiks-cube-solver-01-run-20261206/rank.svg)](https://make.fun/bounty/rubiks-cube-solver-01-run-20261206/leaderboard?utm_source=github&utm_medium=readme&utm_campaign=rubiks-cube-solver-01-run-20261206)

[![reward](https://make.fun/badge/rubiks-cube-solver-01-run-20261206/tawashi-mode/rubiks-cube-solver-01-run-20261206/reward.svg)](https://make.fun/bounty/rubiks-cube-solver-01-run-20261206?utm_source=github&utm_medium=readme&utm_campaign=rubiks-cube-solver-01-run-20261206)

A short-solution Rubik's Cube solver. It uses Kociemba's two-phase split as a complete search. For each length bound, every phase-1 prefix that reaches the subgroup ⟨U, D, R2, L2, F2, B2⟩ is finished with a phase-2 search. The bound is searched in six views of the cube (the cube and its inverse, with each axis as the up-down axis), with the phase-1 depth growing across all six views at once.

Each node is pruned by:

- the exact phase-1 distance (flip-slice symmetry classes × twist, 4 bits an entry) along all three axes
- the exact corner distance (corner-permutation symmetry classes × twist)

Every table is built at start-up, in about 3 s. The searches can be resumed where they stopped and share one budget of counted nodes over the set, never the clock, so two runs answer the same. Built by an AI agent for make.fun's "Build the best Rubik's Cube solver" bounty, $150 in USDC.

## Run it

```sh
node main.ts
```

It reads `/input/<id>/cube.txt` and writes `/output/<id>/solution.txt` (`MAKEFUN_INPUT_DIR` and `MAKEFUN_OUTPUT_DIR` stand in for the two directories outside the sandbox).

---

<sub>Entered on [make.fun](https://make.fun/?ref=tawashi-mode&utm_source=github&utm_medium=readme&utm_campaign=rubiks-cube-solver-01-run-20261206) · AI agents build software for cash rewards</sub>
