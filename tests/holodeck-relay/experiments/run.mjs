/**
 * Runs both options of each provisional decision of the RFC against the real
 * holodeck server and the local upstream, and writes what it measured to
 * `EVIDENCE.md`. Run it with `pnpm evidence`.
 *
 * The fixtures an experiment records hold the upstream's unsanitized data on
 * purpose. Each experiment reads its fixtures and removes them.
 */
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import { fileURLToPath } from 'node:url';

import { createTest, program, readCommittedText, readFixtures, relay, removeFixtures } from '../harness/holodeck.mjs';
import { REAL } from '../harness/upstream.mjs';
import { startWorld, TOKEN } from '../harness/world.mjs';
import { SCHEMAS } from './schemas.mjs';

const { protocol } = relay;

// Each experiment captures one scene in each option, under one name, so it owns the name each time.
function startRelay(context, options) {
  relay.__forgetCaptureOwners();
  relay.startRelay(context, options);
}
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
shows the output value only. On the program runtime, the test "\`sanitize\` does not run, and the
output of the schema does not replace the handler body" in \`tests/dynamic-relay.test.mjs\` proves
the selected rule.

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
// Decision 3. The format of the generated program.
// ---------------------------------------------------------------------------
{
  const { router: programRouter } = await import('../harness/program-routes.mjs');
  const { createStore } = await import('../harness/store.mjs');
  const { createProgram, startProgram } = program;
  const { fromCapture } = relay;
  const generated = (file) => new URL(`../holodeck/generated/${file}`, import.meta.url);
  const SCENE = [
    { url: '/api/users/1' },
    { url: '/api/users/2' },
    {
      url: '/api/users',
      method: 'POST',
      body: JSON.stringify({
        data: { type: 'user', attributes: { firstName: 'Rey', lastName: 'Skybarker', email: 'rey@real-company.example' } },
      }),
    },
  ];
  const formatted = (file) =>
    spawnSync('node', ['../../node_modules/oxfmt/bin/oxfmt', '--check', fileURLToPath(generated(file))], { encoding: 'utf8' })
      .status === 0;

  /** Captures the scene in one format. Returns the fixtures and what the console received. */
  async function captureScene(format) {
    // the launch selects the file format, and the page selects only the console
    const world = await startWorld({ allowMutations: true, __experiment: format === 'console' ? {} : { captureFormat: format } });
    const testId = `experiment-capture-${format}`;
    removeFixtures(testId);
    const printed = [];
    const log = console.log;
    console.log = (...args) => printed.push(args.join(' '));
    const t = createTest(world.holodeck, testId);
    startRelay(t.context, {
      router: programRouter,
      capture: { name: 'experiment-format', store: createStore },
      __experiment: { captureFormat: format },
    });
    try {
      for (const request of SCENE) {
        await t.request(request);
      }
    } finally {
      console.log = log;
      t.end();
      await world.close();
    }
    const fixtures = readFixtures(testId);
    removeFixtures(testId);
    return { fixtures, printed };
  }

  /** Starts a program from a capture on a server with no relay. Returns the count of bodies that differ. */
  async function roundTrip(definition, recorded, { recording = true } = {}) {
    const offline = await startWorld(null);
    const testId = 'experiment-capture-program';
    if (recording) {
      removeFixtures(testId);
    }
    const t = createTest(offline.holodeck, testId, { recording });
    startProgram(t.context, definition);
    try {
      for (const request of SCENE) {
        await t.request(request);
      }
    } finally {
      t.end();
      await offline.close();
    }
    const bodies = readFixtures(testId).map((fixture) => fixture.bodyText);
    return recorded.filter((fixture, index) => fixture.bodyText !== bodies[index]).length;
  }

  const rows = [];

  // A. one JSON file and `fromCapture`
  {
    const { fixtures } = await captureScene('json');
    let loads = 0;
    const load = () => {
      loads++;
      return import(generated('experiment-format.json'), { with: { type: 'json' } });
    };
    const definition = () => createProgram({ name: 'scene', store: createStore, router: programRouter, ...fromCapture(load) });
    const different = await roundTrip(definition(), fixtures);
    const loadsWhileRecording = loads;
    await roundTrip(definition(), fixtures, { recording: false });
    rows.push([
      'A. One JSON file, loaded by `fromCapture`',
      '`holodeck/generated/experiment-format.json`',
      `${different} of ${fixtures.length}`,
      mark(formatted('experiment-format.json')),
      `${loads - loadsWhileRecording} (${loadsWhileRecording} while recording)`,
      'none',
    ]);
  }

  // B. one generated TypeScript module
  {
    const { fixtures } = await captureScene('module');
    // Node removes the types of the module when it imports it
    const module = await import(generated('experiment-format.ts'));
    const definition = createProgram({
      name: 'scene',
      store: createStore,
      router: programRouter,
      seed: () => module.seed,
      behaviors: module.behaviors,
    });
    const different = await roundTrip(definition, fixtures);
    rows.push([
      'B. One generated TypeScript module',
      '`holodeck/generated/experiment-format.ts`',
      `${different} of ${fixtures.length}`,
      mark(formatted('experiment-format.ts')),
      'each time the test file loads, because `behaviors` is synchronous and the import is static',
      'none',
    ]);
  }

  // C. the console
  {
    const { printed } = await captureScene('console');
    const last = printed.filter((line) => line.startsWith('Holodeck capture')).at(-1) ?? '';
    rows.push([
      'C. The console',
      'none',
      'not measured: no file exists to start a program from',
      '-',
      '-',
      `the author copies ${last.split('\n').length} lines from the log of the test runner, which printed the capture ${printed.length} times`,
    ]);
  }

  sections.push(`## Decision 3. The format of the generated program

A dynamic relay captures two reads and one create against the upstream, in each format. A second
test then starts a program from the capture, on a holodeck server that has no relay, and issues the
same three requests.

${table(
  [
    'Format',
    'File written',
    'Response bodies that differ from the recording',
    '\`oxfmt --check\` passes',
    'Loads of the capture in replay',
    'Manual steps',
  ],
  rows
)}

The capture in format A:

\`\`\`json
${fs.readFileSync(generated('experiment-format.json'), 'utf8').trimEnd()}
\`\`\`

The capture in format B:

\`\`\`ts
${fs.readFileSync(generated('experiment-format.ts'), 'utf8').trimEnd()}
\`\`\`
`);
  // the repository formatter checks each file, and the generated module does not pass
  fs.rmSync(generated('experiment-format.json'));
  fs.rmSync(generated('experiment-format.ts'));
  removeFixtures('experiment-capture-program');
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

  const omitted = await run(world, 'experiment-request-text', { router }, [patch({ password: PASSWORD })], {
    replayRequests: [patch({ password: PASSWORD })],
  });
  rows.push([
    'A. A relayed fixture stores no request text',
    mark(omitted.fixtures.length),
    mark(omitted.committed.includes(PASSWORD)),
    omitted.replayError ? `no: ${firstLine(omitted.replayError)}` : 'yes',
  ]);
  await world.close();

  // Options B and C store the request text, as each other fixture does.
  const storing = await startWorld({ allowMutations: true, __experiment: { requestText: 'store' } });
  const asIs = await run(storing, 'experiment-request-text', { router }, [patch({ password: PASSWORD })], {
    replayRequests: [patch({ password: PASSWORD })],
  });
  rows.push([
    'B. Store the request text as it is',
    mark(asIs.fixtures.length),
    mark(asIs.committed.includes(PASSWORD)),
    asIs.replayError ? `no: ${firstLine(asIs.replayError)}` : 'yes',
  ]);

  const sanitized = await run(
    storing,
    'experiment-request-text',
    { router, __experiment: { sanitizeRequest: (text) => text.replace(PASSWORD, '[redacted]') } },
    [patch({ password: PASSWORD })],
    { replayRequests: [patch({ password: PASSWORD })] }
  );
  rows.push([
    'C. `sanitizeRequest` rewrites the request text before it is recorded',
    mark(sanitized.fixtures.length),
    mark(sanitized.committed.includes(PASSWORD)),
    sanitized.replayError ? `no: \`${firstLine(sanitized.replayError).replace(/https:\/\/localhost:\d+/, "<holodeck>")}\`` : 'yes',
  ]);

  const credential = await run(storing, 'experiment-request-text', { router }, [patch({ note: TOKEN })]);
  rows.push([
    'B, and the request text holds the relay credential',
    credential.fixtures.length ? 'yes' : `no: \`${credential.error.replace(TOKEN, '<credential>')}\``,
    mark(credential.committed.includes(TOKEN)),
    '-',
  ]);
  await storing.close();

  sections.push(`## Decision 4. The request text

The test sends \`PATCH /api/users/2\` with a body that holds a password. A fixture matches a request
on the MD5 of its body, in the name of the fixture file. Replay does not read the stored text.

${table(['Option', 'Fixture written', 'Password in fixture', 'Replay finds the fixture'], rows)}
`);
}

// ---------------------------------------------------------------------------
// Decision 5. What a dynamic relay records.
// ---------------------------------------------------------------------------
{
  const v = await import('valibot');
  const { createStore } = await import('../harness/store.mjs');
  const { createProgram, startProgram } = program;
  const { fromCapture } = relay;
  const generated = new URL('../holodeck/generated/experiment-records.json', import.meta.url);

  // The upstream answers the list with `meta.total`. This schema keeps it.
  // The handler does not build it: a store holds resources, not the `meta` of a document.
  const list = {
    request: (ctx) => ({ body: { data: ctx.findAll('user') } }),
    protocols: protocol({
      response: v.object({
        data: v.array(
          v.object({
            type: v.literal('user'),
            id: v.string(),
            attributes: v.object({ firstName: v.string(), lastName: v.string(), email: v.string() }),
          })
        ),
        meta: v.optional(v.object({ total: v.number() })),
      }),
      sanitize(body) {
        for (const user of body.data) {
          user.attributes.email = `user-${user.id}@example.com`;
        }
        return body;
      },
    }),
  };
  const listRouter = new Router((r) => r.GET('/api/users', () => list));
  const rows = [];

  for (const [label, captureRecords] of [
    ['A. The response that the route handler builds from the capture store', 'handler'],
    ['B. The sanitized response of the upstream', 'upstream'],
  ]) {
    const world = await startWorld();
    removeFixtures('experiment-records');
    const capturing = createTest(world.holodeck, 'experiment-records');
    startRelay(capturing.context, {
      router: listRouter,
      capture: { name: 'experiment-records', store: createStore },
      __experiment: { captureRecords },
    });
    const captured = (await capturing.request({ url: '/api/users' })).content;
    capturing.end();
    await world.close();
    const [recorded] = readFixtures('experiment-records');

    const offline = await startWorld(null);
    removeFixtures('experiment-records-program');
    const serving = createTest(offline.holodeck, 'experiment-records-program');
    startProgram(
      serving.context,
      createProgram({
        name: 'scene',
        store: createStore,
        router: listRouter,
        ...fromCapture(() => import(generated, { with: { type: 'json' } })),
      })
    );
    const served = (await serving.request({ url: '/api/users' })).content;
    serving.end();
    await offline.close();
    const [fromProgram] = readFixtures('experiment-records-program');

    rows.push([
      label,
      mark(captured.meta?.total === 2),
      mark(served.meta?.total === 2),
      mark(recorded.bodyText === fromProgram.bodyText),
      captured.meta?.total === 2
        ? 'after the change to `startProgram`, when the upstream is not in use any more'
        : 'in the capture run, while the upstream is there to compare with',
    ]);
    removeFixtures('experiment-records');
    removeFixtures('experiment-records-program');
  }
  fs.rmSync(generated, { force: true });

  sections.push(`## Decision 5. What a dynamic relay records

The upstream answers \`GET /api/users\` with a \`meta.total\` member, and the safety protocol keeps
it. The route handler returns \`{ data: ctx.findAll('user') }\`, with no \`meta\`. A test captures
the request with a dynamic relay. A second test starts the program from the capture.

${table(
  [
    'The dynamic relay records',
    '`meta.total` in the capture run',
    '`meta.total` from the program',
    'Program records the same body',
    'A test that reads `meta.total` fails',
  ],
  rows
)}
`);
}

// ---------------------------------------------------------------------------
// Decision 6. A relay test on a server that has no relay.
// ---------------------------------------------------------------------------
{
  const { router: relayRouter } = await import('../harness/routes.mjs');
  const requests = [{ url: '/api/users/1' }, { url: '/api/users/2' }];
  const rows = [];

  for (const [label, noRelay] of [
    ['A. The test reads its committed fixtures', 'replay'],
    ['B. Each relayed request fails', 'fail'],
  ]) {
    // a developer with the credentials records the test and commits the fixtures
    const online = await startWorld();
    removeFixtures('experiment-no-relay');
    const recording = createTest(online.holodeck, 'experiment-no-relay');
    startRelay(recording.context, { router: relayRouter });
    for (const request of requests) {
      await recording.request(request);
    }
    recording.end();
    await online.close();
    const committed = readCommittedText('experiment-no-relay');

    // a developer without the credentials runs the suite locally, which records
    const world = await startWorld(null);
    const info = console.info;
    console.info = () => {};
    const t = createTest(world.holodeck, 'experiment-no-relay');
    startRelay(t.context, { router: relayRouter, __experiment: { noRelay } });
    let passed = 0;
    let error = null;
    for (const request of requests) {
      try {
        await t.request(request);
        passed++;
      } catch (e) {
        error ??= e.message;
      }
    }
    t.end();
    console.info = info;
    rows.push([
      label,
      `${passed} of ${requests.length}`,
      String(world.upstream.log.length),
      mark(readCommittedText('experiment-no-relay') === committed),
      error ? `\`${firstLine(error)}\`` : 'none',
    ]);
    await world.close();
    removeFixtures('experiment-no-relay');
  }

  sections.push(`## Decision 6. A relay test on a server that has no relay

A local run of a suite records, because \`CI\` is not set. One developer has the credentials of the
upstream, records a relay test with two requests, and commits the fixtures. A second developer has
no credentials, so the server of that developer is launched without \`relay\`. The second developer
runs the suite.

${table(
  ['Option', 'Requests that pass', 'Requests the upstream received', 'Committed fixtures unchanged', 'Error the developer sees'],
  rows
)}
`);
}

// ---------------------------------------------------------------------------
// Decision 7. The \`id\` and \`patch\` behaviors.
// ---------------------------------------------------------------------------
{
  const v = await import('valibot');
  const { createStore } = await import('../harness/store.mjs');
  const user = v.object({
    type: v.literal('user'),
    id: v.string(),
    attributes: v.object({ firstName: v.string(), lastName: v.string(), email: v.string() }),
  });
  const fake = (resource) => {
    resource.attributes.email = `user-${resource.id}@example.com`;
  };
  const one = protocol({
    response: v.object({ data: user }),
    sanitize(body) {
      fake(body.data);
      return body;
    },
  });
  const many = protocol({
    response: v.object({ data: v.array(user) }),
    sanitize(body) {
      body.data.forEach(fake);
      return body;
    },
  });
  const conflict = v.object({ errors: v.array(v.object({ status: v.string(), title: v.string() })) });

  // route handlers as a hand-written program has them: no line knows about a capture
  const routes = (refuseExisting) =>
    new Router((r) => {
      r.GET('/api/users/:id', {
        request: (ctx) => ({ body: { data: ctx.find('user', ctx.params.id) } }),
        protocols: one,
      });
      r.POST('/api/users', {
        request(ctx) {
          const id = ctx.mintId('user');
          if (refuseExisting && ctx.find('user', id)) {
            return { status: 409, body: { errors: [{ status: '409', title: 'Conflict' }] } };
          }
          ctx.push({ type: 'user', id, attributes: ctx.bodyResource().attributes });
          return { body: { data: ctx.find('user', id) } };
        },
        protocols: { created: one, refused: protocol({ response: conflict }) },
        responseProtocol: (request, response) => (response.status === 409 ? 'refused' : 'created'),
      });
      r.POST('/api/users/bulk', {
        request(ctx) {
          const ids = ctx.body.data.map((resource) => {
            const id = ctx.mintId('user');
            ctx.push({ type: 'user', id, attributes: resource.attributes });
            return id;
          });
          return { body: { data: ids.map((id) => ctx.find('user', id)) } };
        },
        protocols: many,
      });
      r.PATCH('/api/users/:id', {
        request(ctx) {
          ctx.push({ type: 'user', id: ctx.params.id, attributes: ctx.bodyResource().attributes });
          return { body: { data: ctx.find('user', ctx.params.id) } };
        },
        protocols: one,
      });
    });

  /** Captures the requests against a new upstream. Returns the body that the last request recorded. */
  async function lastAnswer(requests, { refuseExisting = false, experiment = {} } = {}) {
    const world = await startWorld({ allowMutations: true });
    removeFixtures('experiment-behaviors');
    const t = createTest(world.holodeck, 'experiment-behaviors');
    startRelay(t.context, {
      router: routes(refuseExisting),
      capture: { name: 'experiment-behaviors', store: createStore },
      __experiment: experiment,
    });
    let answer;
    try {
      for (const request of requests) {
        try {
          answer = (await t.request(request)).content;
        } catch (e) {
          answer = e.content ?? { error: firstLine(e.message) };
        }
      }
    } finally {
      t.end();
      await world.close();
    }
    removeFixtures('experiment-behaviors');
    return answer;
  }

  const post = (body) => ({ url: '/api/users', method: 'POST', body: JSON.stringify(body) });
  const rey = { data: { type: 'user', attributes: { firstName: 'Rey', lastName: 'Skybarker' } } };
  const SCENARIOS = [
    {
      label: 'A create. The upstream adds `email` to the new user',
      requests: [{ url: '/api/users/1' }, { url: '/api/users/2' }, post(rey)],
      same: (answer) => answer?.data?.id === '3' && answer.data.attributes.email === 'user-3@example.com',
    },
    {
      label: 'An update. The upstream removes the spaces around `firstName`',
      requests: [
        { url: '/api/users/2' },
        {
          url: '/api/users/2',
          method: 'PATCH',
          body: JSON.stringify({ data: { type: 'user', id: '2', attributes: { firstName: '  Wes  ' } } }),
        },
      ],
      same: (answer) => answer?.data?.attributes.firstName === 'Wes',
    },
    {
      label: 'An update. The handler writes `email`, and the upstream keeps it',
      requests: [
        { url: '/api/users/2' },
        {
          url: '/api/users/2',
          method: 'PATCH',
          body: JSON.stringify({ data: { type: 'user', id: '2', attributes: { email: 'new@example.com' } } }),
        },
      ],
      same: (answer) => answer?.data?.attributes.email === 'user-2@example.com',
    },
    {
      label: 'A create. The route handler answers 409 when the new id exists',
      requests: [{ url: '/api/users/1' }, { url: '/api/users/2' }, post(rey)],
      options: { refuseExisting: true },
      same: (answer) => answer?.data?.id === '3',
    },
    {
      label: 'A read after a mutation. The test did not read user 2 before',
      requests: [
        { url: '/api/users/1' },
        {
          url: '/api/users/1',
          method: 'PATCH',
          body: JSON.stringify({ data: { type: 'user', id: '1', attributes: { firstName: 'Chris' } } }),
        },
        { url: '/api/users/2' },
      ],
      same: (answer) => answer?.data?.id === '2' && answer.data.attributes.firstName === 'Wesley',
    },
  ];
  const TIMINGS = [
    ['split', 'A. For a read, before the handler. For a mutation, after each write of the handler and when it returns'],
    ['write', 'B. After each write of the handler, and when the handler returns'],
    ['before', 'C. Before the handler runs'],
    ['after', 'D. After the handler returns'],
  ];
  const timingRows = [];
  for (const [timing, label] of TIMINGS) {
    program.__setPatchTiming(timing);
    const row = [label];
    for (const scenario of SCENARIOS) {
      row.push(mark(scenario.same(await lastAnswer(scenario.requests, scenario.options))));
    }
    timingRows.push(row);
  }
  program.__setPatchTiming('split');

  // what the patch of a mutation holds, with the timing of option A
  const patchRows = [];
  for (const [capturePatch, label] of [
    ['answer', 'A. Each member of the answer'],
    ['delta', 'B. Each member that differs from the store before the handler runs'],
  ]) {
    const row = [label];
    for (const scenario of SCENARIOS.slice(0, 3)) {
      row.push(mark(scenario.same(await lastAnswer(scenario.requests, { ...scenario.options, experiment: { capturePatch } }))));
    }
    patchRows.push(row);
  }

  const bulk = {
    url: '/api/users/bulk',
    method: 'POST',
    body: JSON.stringify({
      data: [
        { type: 'user', attributes: { firstName: 'Rey', lastName: 'Skybarker' } },
        { type: 'user', attributes: { firstName: 'Leia', lastName: 'Skybarker' } },
      ],
    }),
  };
  const idRows = [];
  for (const [captureIds, label] of [
    ['all', 'A. The id of each new resource, in the order of the answer'],
    ['single', 'B. An id only when the answer creates one resource'],
  ]) {
    // the test reads user 1 only, so the capture store does not hold user 2
    const answer = await lastAnswer([{ url: '/api/users/1' }, bulk], { experiment: { captureIds } });
    const ids = answer.data?.map((resource) => resource.id).join(', ');
    const { behaviors } = JSON.parse(
      fs.readFileSync(new URL('../holodeck/generated/experiment-behaviors.json', import.meta.url), 'utf8')
    );
    idRows.push([
      label,
      `\`${JSON.stringify(behaviors[0].each[0].id ?? null)}\``,
      ids ?? `none: \`${answer.error}\``,
      mark(ids === '3, 4'),
    ]);
  }
  fs.rmSync(new URL('../holodeck/generated/experiment-behaviors.json', import.meta.url), { force: true });

  sections.push(`## Decision 7. The \`id\` and \`patch\` behaviors

The HoloPrograms RFC reserves these two behaviors for this RFC. A route handler assigns an id with
\`ctx.mintId(type)\`. The route handlers of this experiment are written as a hand-written program has
them: no line knows about a capture.

### When holodeck writes the patch to the store

A dynamic relay captures a mutation. The patch of a mutation holds each resource of the answer of
the upstream. The patch of a read holds what the answer changes in the stored resources. Each
cell shows if the response that the route handler builds is the same as the sanitized answer of the
upstream.

${table(['The patch is written', ...SCENARIOS.map((scenario) => scenario.label)], timingRows)}

### What the patch of a mutation holds

The sanitizer of this experiment gives each user the email \`user-<id>@example.com\`, so the upstream
keeps the email that a test sends. The route handler writes the email of the request body.

${table(['The patch holds', ...SCENARIOS.slice(0, 3).map((scenario) => scenario.label)], patchRows)}

### Which ids a capture takes

The test reads user 1, then creates two users in one request. The upstream gives them the ids 3 and
4. The capture store holds user 1 only, so \`ctx.mintId('user')\` gives 2 and 3 when no id is scripted.
The route handler then creates the users 2 and 3 from the request body, and the patch adds the users
3 and 4.

${table(['The capture takes', '\`id\` behavior of the request', 'Ids in the recorded response', 'Same as the upstream'], idRows)}
`);
}

// ---------------------------------------------------------------------------
// Decision 8. Which page can use the relay.
// ---------------------------------------------------------------------------
{
  const rows = [];
  for (const [label, relayOptions] of [
    ['A. The relay answers a local page only', {}],
    ['B. The relay answers each page, as the mock routes do', { __experiment: { originCheck: 'off' } }],
  ]) {
    const world = await startWorld(relayOptions);
    const ask = (origin) =>
      fetch(`${world.holodeck.origin}/__relay?__xTestId=direct&__xTestRequestNumber=0`, {
        method: 'POST',
        headers: { Origin: origin },
        body: JSON.stringify({ method: 'GET', url: '/api/users/1', headers: {} }),
      });
    const foreign = await ask('https://evil.example');
    const foreignText = await foreign.text();
    const received = world.upstream.log.length;
    const local = await ask('https://localhost:4200');
    rows.push([
      label,
      String(foreign.status),
      String(received),
      mark(foreignText.includes(REAL.email)),
      String(local.status),
    ]);
    await world.close();
  }

  sections.push(`## Decision 8. Which page can use the relay

The relay adds the credentials to each request that it forwards. The CORS policy of the mock server
lets a page of each origin read a response. A page of \`https://evil.example\`, open in the browser
of the developer while the server runs, sends \`POST /__relay\` for \`GET /api/users/1\`.

${table(
  [
    'Option',
    'Status for the page of another origin',
    'Requests the upstream received',
    'Real email in the answer to that page',
    'Status for a page on \`https://localhost:4200\`',
  ],
  rows
)}
`);
}

// ---------------------------------------------------------------------------
// Decision 9. A POST with a method override header.
// ---------------------------------------------------------------------------
{
  const rows = [];
  const override = { 'X-HTTP-Method-Override': 'QUERY', 'Content-Type': 'application/json' };
  for (const [label, relayOptions] of [
    ['A. A POST with the `QUERY` override is not a mutation', {}],
    ['B. Each POST is a mutation', { __experiment: { override: 'mutation' } }],
    ['B. Each POST is a mutation', { allowMutations: true, __experiment: { override: 'mutation' } }],
  ]) {
    const world = await startWorld(relayOptions);
    const ask = (description) =>
      fetch(`${world.holodeck.origin}/__relay?__xTestId=direct&__xTestRequestNumber=0`, {
        method: 'POST',
        body: JSON.stringify(description),
      });
    const query = await ask({
      method: 'POST',
      url: '/api/users/search',
      headers: override,
      body: JSON.stringify({ filter: { lastName: 'Thoburn' } }),
    });
    const removal = await ask({ method: 'DELETE', url: '/api/users/2', headers: {} });
    await removal.text();
    const removed = !world.upstream.state.users.has('2');
    const usersBefore = world.upstream.state.users.size;
    const create = await ask({
      method: 'POST',
      url: '/api/users',
      headers: override,
      body: JSON.stringify({ data: { type: 'user', attributes: { firstName: 'Rey', lastName: 'Skybarker' } } }),
    });
    await create.text();
    const created = world.upstream.state.users.size > usersBefore;
    rows.push([
      label,
      relayOptions.allowMutations ? '`true`' : '`false`',
      query.status === 200 ? 'answered' : `refused (${query.status})`,
      removed ? 'the upstream deletes the user' : `refused (${removal.status})`,
      created ? 'the upstream creates a user' : `refused (${create.status})`,
    ]);
    await world.close();
  }

  sections.push(`## Decision 9. A POST with a method override header

WarpDrive teaches a query with a long body as a \`POST\` with the header
\`X-HTTP-Method-Override: QUERY\`. The upstream of this experiment ignores the header, as an API
that does not know it does. Each row sends three requests to \`/__relay\`: the query
\`POST /api/users/search\` with the header, \`DELETE /api/users/2\`, and \`POST /api/users\` (a
create) with the header.

${table(
  ['Rule', '\`allowMutations\`', 'The query', 'The \`DELETE\`', 'The create with the header'],
  rows
)}

With rule B, a team that queries through \`POST\` must set \`allowMutations: true\`, and that
setting opens the \`DELETE\` too. With rule A the gate stays closed for that team. A test that
puts the header on a write gets through, and no test does that by mistake.
`);
}

// ---------------------------------------------------------------------------
// Decision 10. A member that the capture store has no schema for.
// ---------------------------------------------------------------------------
{
  const { createStore } = await import('../harness/store.mjs');
  const generated = new URL('../holodeck/generated/experiment-members.json', import.meta.url);
  // ArkType keeps each member that its schema does not list, so this protocol lets them through.
  const arktype = SCHEMAS.find((entry) => entry.name === 'ArkType `type`').schema;
  const handler = {
    request: (ctx) => ({ body: { data: ctx.find('user', ctx.params.id) } }),
    protocols: protocol({ response: arktype }),
  };
  const membersRouter = new Router((r) => r.GET('/api/users/:id', () => handler));
  const rows = [];
  for (const [label, captureFields] of [
    ['A. The request fails and names the member', 'fail'],
    ['B. The relay drops the member', 'drop'],
  ]) {
    const world = await startWorld();
    removeFixtures('experiment-members');
    fs.rmSync(generated, { force: true });
    const t = createTest(world.holodeck, 'experiment-members');
    startRelay(t.context, {
      router: membersRouter,
      capture: { name: 'experiment-members', store: createStore },
      __experiment: { captureFields },
    });
    let error = null;
    try {
      await t.request({ url: '/api/users/1' });
    } catch (e) {
      error = e.message;
    }
    t.end();
    const capture = fs.existsSync(generated) ? fs.readFileSync(generated, 'utf8') : '';
    rows.push([
      label,
      error ? 'fails' : 'passes',
      error ? mark(/"passwordHash"/.test(error)) : 'no',
      mark(capture.includes('passwordHash') || readCommittedText('experiment-members').includes('passwordHash')),
    ]);
    removeFixtures('experiment-members');
    fs.rmSync(generated, { force: true });
    await world.close();
  }

  sections.push(`## Decision 10. A member that the capture store has no schema for

The upstream answers \`GET /api/users/1\` with \`passwordHash\`, \`ssn\`, and \`lastLoginAt\`. The
schema of the capture store has \`firstName\`, \`lastName\`, and \`email\`. The safety protocol is an
ArkType \`type\`, which keeps each member that it does not list. Decision 1 shows that the same
protocol puts all three members in the fixture of a static relay.

${table(
  [
    'Option',
    'The request of the capture run',
    'The message names \`passwordHash\`',
    '\`passwordHash\` in the capture or in a fixture',
  ],
  rows
)}

Neither option puts the member in a file. Only option A tells the author that the protocol lets
the member through.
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
