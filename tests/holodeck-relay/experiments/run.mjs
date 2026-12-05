/**
 * Runs both options of each provisional decision of the RFC against the real
 * holodeck server and the local upstream, and writes what it measured to
 * `EVIDENCE.md`. Run it with `pnpm evidence`.
 *
 * The fixtures an experiment records hold the upstream's unsanitized data on
 * purpose. Each experiment reads its fixtures and removes them.
 */
import fs from 'node:fs';

import { createTest, program, readCommittedText, readFixtures, relay, removeFixtures } from '../harness/holodeck.mjs';
import { REAL } from '../harness/upstream.mjs';
import { startWorld, TOKEN } from '../harness/world.mjs';
import { SCHEMAS } from './schemas.mjs';

const { protocol, startRelay } = relay;
const { Router } = program;
const version = (name) =>
  JSON.parse(fs.readFileSync(new URL(`../node_modules/${name}/package.json`, import.meta.url), 'utf8')).version;

const mark = (value) => (value ? 'yes' : 'no');
const firstLine = (text) => text.split('\n')[0];
const table = (head, rows) =>
  [`| ${head.join(' | ')} |`, `| ${head.map(() => '---').join(' | ')} |`, ...rows.map((row) => `| ${row.join(' | ')} |`)].join('\n');

/** Records one relayed test. Returns its fixtures, the text git would get, and the error. */
async function run(world, testId, options, requests, { replayRequests = null } = {}) {
  removeFixtures(testId);
  const outcome = { error: null, replayError: null, fixtures: [], committed: '', upstreamRequests: 0 };
  const before = world.upstream.log.length;

  const recording = createTest(world.holodeck, testId);
  startRelay(recording.context, options);
  try {
    for (const request of requests) {
      await recording.request(request);
    }
  } catch (e) {
    outcome.error = e.message;
  }
  recording.end();
  outcome.upstreamRequests = world.upstream.log.length - before;
  outcome.fixtures = readFixtures(testId);
  outcome.committed = readCommittedText(testId);

  if (replayRequests) {
    const replaying = createTest(world.holodeck, testId, { recording: false });
    startRelay(replaying.context, options);
    try {
      for (const request of replayRequests) {
        await replaying.request(request);
      }
    } catch (e) {
      outcome.replayError = e.message;
    }
    replaying.end();
  }

  removeFixtures(testId);
  return outcome;
}

const sections = [];

// ---------------------------------------------------------------------------
// Decision 1. What happens to the output value of a `response` schema.
// ---------------------------------------------------------------------------
{
  const world = await startWorld();
  const rows = [];
  for (const { name, schema } of SCHEMAS) {
    for (const schemaOutput of ['relay', 'discard']) {
      const router = new Router((r) => r.GET('/api/users/:id', () => ({ protocols: protocol({ response: schema }) })));
      const { error, fixtures, committed } = await run(
        world,
        'experiment-schema-output',
        { router, __experiment: { schemaOutput } },
        [{ url: '/api/users/1' }]
      );
      const attributes = fixtures[0]?.body.data.attributes ?? {};
      rows.push([
        name,
        schemaOutput === 'relay' ? 'A. output proceeds' : 'B. validate only',
        fixtures.length ? 'yes' : `no: ${firstLine(error).replace(/^Holodeck: /, '').slice(0, 60)}…`,
        fixtures.length ? mark(committed.includes(REAL.email)) : '-',
        fixtures.length ? mark('passwordHash' in attributes) : '-',
        fixtures.length ? mark('ssn' in attributes) : '-',
        fixtures.length ? mark('lastLoginAt' in attributes) : '-',
      ]);
    }
  }
  await world.close();

  // The same schema on a body a route handler built, which is what a program
  // serves. No program runtime exists in this branch, so this part calls the
  // schema the way the relay calls it. It is a simulation of the program path.
  const handlerBody = {
    data: {
      type: 'user',
      id: '1',
      attributes: { firstName: 'Chris', lastName: 'Thoburn', email: 'chris@example.com' },
      relationships: { pets: { data: [{ type: 'pet', id: '1' }] } },
    },
  };
  const programRows = [];
  for (const { name, schema } of SCHEMAS.filter((entry) => !entry.name.includes('strict'))) {
    const result = await schema['~standard'].validate(structuredClone(handlerBody));
    programRows.push([
      name,
      mark(!result.issues),
      mark(result.value && 'relationships' in result.value.data),
      result.value?.data.attributes.email ?? '-',
    ]);
  }

  sections.push(`## Decision 1. The output value of a \`response\` schema

The upstream answers \`GET /api/users/1\` with the attributes \`firstName\`, \`lastName\`, \`email\`,
\`passwordHash\`, \`ssn\`, and \`lastLoginAt\`. Each schema lists \`firstName\`, \`lastName\`, and \`email\`. The
route has no \`sanitize\` function, so each row shows what the schema alone does.

- Option A: the output value of the schema replaces the relayed body.
- Option B: the schema validates only. The upstream body proceeds.

${table(
  ['Schema', 'Option', 'Fixture written', 'Real `email` in fixture', '`passwordHash` in fixture', '`ssn` in fixture', '`lastLoginAt` in fixture'],
  rows
)}

What a schema does to a body that a route handler built. The handler returns a user with a
\`relationships\` member that the schema does not list. This table calls each schema directly. It
simulates the program path, because this branch has no program runtime.

${table(['Schema', 'Valid', '`relationships` in the output value', '`email` in the output value'], programRows)}
`);
}

// ---------------------------------------------------------------------------
// Decision 2. A request whose route has no guard.
// ---------------------------------------------------------------------------
{
  const world = await startWorld();
  const rows = [];
  for (const [label, experiment] of [
    ['A. fail', { unguarded: 'fail' }],
    ['B. relay and record', { unguarded: 'relay' }],
  ]) {
    const { error, fixtures, committed, upstreamRequests } = await run(
      world,
      'experiment-unguarded',
      { router: new Router(() => {}), __experiment: experiment },
      [{ url: '/api/users/1' }]
    );
    rows.push([
      label,
      String(upstreamRequests),
      mark(fixtures.length),
      mark(committed.includes(REAL.email)),
      mark(committed.includes(REAL.passwordHash)),
      mark(committed.includes(REAL.ssn)),
      mark(committed.includes(TOKEN)),
      error ? `\`${error}\`` : 'none',
    ]);
  }
  await world.close();

  sections.push(`## Decision 2. A request whose route has no guard

The test relays \`GET /api/users/1\` with a router that has no route for it.

${table(
  ['Default', 'Requests the upstream received', 'Fixture written', 'Real `email` in fixture', '`passwordHash` in fixture', '`ssn` in fixture', 'Credential in fixture', 'Error the test author sees'],
  rows
)}
`);
}

// ---------------------------------------------------------------------------
// Decision 4. The request text.
// ---------------------------------------------------------------------------
{
  const world = await startWorld({ allowMutations: true });
  const PASSWORD = 'hunter2-REAL-PASSWORD';
  const { patchUserHandler } = await import('../harness/routes.mjs');
  const router = new Router((r) => r.PATCH('/api/users/:id', () => patchUserHandler));
  const patch = (extra) => ({
    url: '/api/users/2',
    method: 'PATCH',
    body: JSON.stringify({ data: { type: 'user', id: '2', attributes: { firstName: 'Wes', ...extra } } }),
  });
  const rows = [];

  const asIs = await run(world, 'experiment-request-text', { router }, [patch({ password: PASSWORD })], {
    replayRequests: [patch({ password: PASSWORD })],
  });
  rows.push([
    'A. Store the request text as it is',
    mark(asIs.fixtures.length),
    mark(asIs.committed.includes(PASSWORD)),
    asIs.replayError ? `no: ${firstLine(asIs.replayError)}` : 'yes',
  ]);

  const sanitized = await run(
    world,
    'experiment-request-text',
    { router, __experiment: { sanitizeRequest: (text) => text.replace(PASSWORD, '[redacted]') } },
    [patch({ password: PASSWORD })],
    { replayRequests: [patch({ password: PASSWORD })] }
  );
  rows.push([
    'B. `sanitizeRequest` rewrites the request text before it is recorded',
    mark(sanitized.fixtures.length),
    mark(sanitized.committed.includes(PASSWORD)),
    sanitized.replayError ? `no: \`${firstLine(sanitized.replayError).replace(/https:\/\/localhost:\d+/, "<holodeck>")}\`` : 'yes',
  ]);

  const credential = await run(world, 'experiment-request-text', { router }, [patch({ note: TOKEN })]);
  rows.push([
    'A, and the request text holds the relay credential',
    credential.fixtures.length ? 'yes' : `no: \`${credential.error.replace(TOKEN, '<credential>')}\``,
    mark(credential.committed.includes(TOKEN)),
    '-',
  ]);
  await world.close();

  sections.push(`## Decision 4. The request text

The test sends \`PATCH /api/users/2\` with a body that holds a password. A fixture matches a request
on the text of its body, in the name of the fixture file.

${table(['Option', 'Fixture written', 'Password in fixture', 'Replay finds the fixture'], rows)}
`);
}

const header = `# Evidence for the provisional decisions

\`pnpm evidence\` in \`tests/holodeck-relay\` writes this file. Do not edit it.

Each table is a measurement. The real holodeck server of this branch runs in a worker, the built
holodeck client runs in Node with Node's \`fetch\`, and the upstream is the local JSON:API server in
\`harness/upstream.mjs\`.

- Node ${process.version}
- valibot ${version('valibot')}, zod ${version('zod')}, arktype ${version('arktype')}
`;

fs.writeFileSync(new URL('../EVIDENCE.md', import.meta.url), `${header}\n${sections.join('\n')}`);
console.log(`${header}\n${sections.join('\n')}`);
process.exit(0);
