# Task A: convert three mocks to a HoloProgram

The test in `task-A/input-test.ts` declares three mocks for one user. Convert it to a HoloProgram, as `SKILL.md` teaches.

The application's store factory is `createStore` in `context/store.ts`. In your output, import it with `import { createStore } from '../../../programs/store';`.

## Write these files

Write every file into your output folder. Use relative imports between your own files.

1. `program.ts`. It must export the program as a named export called `program`: `export const program = createProgram({ ... })`.
2. Any other file the program needs (seed, handlers, router). You choose the names.
3. `converted-test.ts`. The converted test. It starts the program and declares no mock. Keep each assertion of the input test. Name the module exactly as your kickoff says.

The seed holds user 1 (Chris Thoburn, who owns pet 1) and pet 1 (named Rey, owned by user 1).

## Rules

- You cannot run code. Write the files as you believe they are correct.
- Read only the files in the kit folder. Do not read any other path, and do not search the web.
- Use only the API that `SKILL.md` teaches. If `SKILL.md` does not say how to do something, make your best guess and list the guess in your final message.
