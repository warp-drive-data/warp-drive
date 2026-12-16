# Task B: add two routes to a HoloProgram

The folder `task-B/starter/` holds a working HoloProgram: `program.ts`, `router.ts`, `handlers/user.ts`, `handlers/pet.ts`, and `seeds/users-and-pets.ts`. `example-test.ts` shows how a test uses it. The application's schemas are in `context/store.ts`.

Add two routes, as `SKILL.md` teaches:

1. `GET /api/user/:id/pets` returns the pets of the user as a JSON:API collection document (`{ data: [...] }`, one resource object per pet). If the user does not exist, the status is 404.
2. `POST /api/pet` creates a pet. The request body is `{ "data": { "type": "pet", "attributes": { "name": "..." }, "relationships": { "owner": { "data": { "type": "user", "id": "..." } } } } }`, with no `id`. The server assigns the id. The response has status 201 and the created pet as `{ data: pet }`. After it, `GET /api/user/:id/pets` for the owner includes the new pet.

## Write these files

Write every file into your output folder, with the same layout as the starter. Your output folder must be complete: copy each starter file that you do not change, and write the full content of each file that you change or add.

- `program.ts` keeps its named export `program`.
- Add `routes-test.ts` with two tests: one for each new route. The `POST` test also reads the owner's pets after the create. Name the module exactly as your kickoff says.

## Rules

- You cannot run code. Write the files as you believe they are correct.
- Read only the files in the kit folder. Do not read any other path, and do not search the web.
- Use only the API that `SKILL.md` teaches. If `SKILL.md` does not say how to do something, make your best guess and list the guess in your final message.
