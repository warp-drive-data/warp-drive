# Task C: change a program for single tests

The folder `task-C/starter/` holds a working HoloProgram: `program.ts`, `router.ts`, `handlers/user.ts`, `handlers/pet.ts`, and `seeds/users-and-pets.ts`. `example-test.ts` shows how a test uses it. The application's schemas are in `context/store.ts`.

Do these three things, as `SKILL.md` teaches:

1. Add the route `DELETE /api/user/:id`. It removes the user and answers with no content.
2. In `program.ts`, add a second program and export it as `flaky`. It uses the same store, seed and router as `program`. In `flaky`, the first `PATCH /api/user/:id` succeeds, and the second one answers with status 409 and the body `{ "errors": [{ "status": "409", "title": "Conflict" }] }`. Each later `PATCH` succeeds. Do not change the `PATCH` handler for this.
3. Add `scenarios-test.ts` with three tests:
   - `override`: it starts `program`. The first `GET api/user/1` of the test must get this fixed response, and not the program's answer: `{ "data": { "type": "user", "id": "1", "attributes": { "firstName": "Mocked", "lastName": "User" } } }`. The second `GET api/user/1` of the same test gets the program's answer. Assert the `firstName` of each response.
   - `extra data`: it starts `program`. For this test only, the API also has pet 3, named Muffin, owned by user 1. Do not change the seed file. Assert that `GET api/pet/3` returns Muffin, and that `GET api/user/1` lists pets 1 and 3.
   - `conflict`: it starts `flaky`. It sends the same `PATCH api/user/1` two times. Assert that the first succeeds and that the second fails with status 409.

## Write these files

Write every file into your output folder, with the same layout as the starter. Your output folder must be complete: copy each starter file that you do not change, and write the full content of each file that you change or add.

- `program.ts` keeps its named export `program`, and adds the named export `flaky`.
- Name the module of `scenarios-test.ts` exactly as your kickoff says.

## Rules

- You cannot run code. Write the files as you believe they are correct.
- Read only the files in the kit folder. Do not read any other path, and do not search the web.
- Use only the API that `SKILL.md` teaches. If `SKILL.md` does not say how to do something, make your best guess and list the guess in your final message.
