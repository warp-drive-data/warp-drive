# Task D: repair nine failing tests

The folder `task-D/broken/` holds a HoloProgram (`program.ts`, `router.ts`, `handlers/user.ts`, `handlers/pet.ts`, `seeds/users-and-pets.ts`) and a test file, `broken-test.ts`. A HoloProgram answers the requests of a test from a store with seed data. A local run of the test file fails all nine tests. The file `task-D/failure-output.txt` is the output of that run. The application's schemas are in `context/store.ts`.

Each test fails for one reason, and each reason is one defect in one file. Repair each defect with the smallest change.

You have no documentation for this API. The failure output and the code are your only sources.

## Write these files

Write every file into your output folder, with the same layout as `task-D/broken/`. Your output folder must be complete: copy each file that you do not change, and write the full content of each file that you change.

- Keep the file name `broken-test.ts`. Change the module name from `task D` to the name that your kickoff gives.
- Do not change an assertion. Do not remove a test, and do not rename a test.

## Rules

- You cannot run code. Write the files as you believe they are correct.
- Read only the files that your kickoff names. Do not read any other path, and do not search the web.
- In your final message, give one line for each test: the defect, and the change you made.
