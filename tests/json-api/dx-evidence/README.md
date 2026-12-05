# DX evidence for the HoloPrograms RFC

This folder holds the measurements behind the API decisions of the HoloPrograms RFC (#11205). It is part of the proof of concept, and it is not for merge.

- [`human-dx.md`](./human-dx.md): three API shapes, the same four tests in each shape, compared on lines, type inference, error text, and failure output.
- [`claims.md`](./claims.md): each rule of the RFC, the test that proves it, and the rules that have no test.
- [`agent-dx.md`](./agent-dx.md): 57 fresh agents in four rounds, each with the teaching text and one task. Their files run against the proof of concept in record mode and in replay mode.
- [`review.md`](./review.md): the measurements that the RFC refers to, and the adversarial review with each correction and each rejected finding.
- `score.sh`: scores the files of one agent for one task.
- `__testfixtures__/agent-dx/`: the tasks, the acceptance tests, and a reference solution for tasks C and D.
- `__testfixtures__/human-dx-shapes/`: the code of the three shapes, as a snapshot.

The teaching text that the last round measures is the draft skill, `warp-drive-packages/memory-alpha/skills/holodeck/use-holoprograms-in-tests.md`.

The tests that prove each claim of the RFC are in `tests/integration/holodeck/program-test.ts` and `tests/integration/holodeck/program-rules-test.ts`.
