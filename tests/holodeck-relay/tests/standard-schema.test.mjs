/**
 * The copied Standard Schema v1 interface, at run time, with three libraries.
 * `types/standard-schema.ts` is the same proof at the type level.
 */
import assert from 'node:assert/strict';
import { after, before, describe, test } from 'node:test';

import { type } from 'arktype';
import * as v from 'valibot';
import * as z from 'zod';

import { createTest, program, readFixtures, relay, removeFixtures } from '../harness/holodeck.mjs';
import { startWorld } from '../harness/world.mjs';

const { protocol, startRelay } = relay;
const { Router } = program;

const LIBRARIES = {
  valibot: {
    user: v.object({
      data: v.object({
        type: v.literal('user'),
        id: v.string(),
        attributes: v.object({ firstName: v.string(), lastName: v.string(), email: v.string() }),
      }),
    }),
    // validation that needs a promise
    asyncUser: v.objectAsync({
      data: v.objectAsync({
        type: v.literal('user'),
        id: v.pipeAsync(
          v.string(),
          v.checkAsync(async (id) => id.length > 0)
        ),
        attributes: v.object({ firstName: v.string(), lastName: v.string(), email: v.string() }),
      }),
    }),
    issue: '  data.type: Invalid key: Expected "type" but received undefined',
  },
  zod: {
    user: z.object({
      data: z.object({
        type: z.literal('user'),
        id: z.string(),
        attributes: z.object({ firstName: z.string(), lastName: z.string(), email: z.string() }),
      }),
    }),
    asyncUser: z.object({
      data: z.object({
        type: z.literal('user'),
        id: z.string().refine(async (id) => id.length > 0),
        attributes: z.object({ firstName: z.string(), lastName: z.string(), email: z.string() }),
      }),
    }),
    issue: '  data: Invalid input: expected object, received array',
  },
  arktype: {
    user: type({
      '+': 'delete',
      data: {
        '+': 'delete',
        type: "'user'",
        id: 'string',
        attributes: { '+': 'delete', firstName: 'string', lastName: 'string', email: 'string' },
      },
    }),
    asyncUser: null, // ArkType validates synchronously
    issue: '  data.type: must be "user" (was missing)',
  },
};

describe('Standard Schema v1', () => {
  let world;
  before(async () => (world = await startWorld()));
  after(() => world.close());

  for (const [vendor, library] of Object.entries(LIBRARIES)) {
    const guard = (schema) =>
      new Router((r) => {
        const handler = {
          protocols: protocol({
            response: schema,
            sanitize(body) {
              body.data.attributes.email = `user-${body.data.id}@example.com`;
              return body;
            },
          }),
        };
        r.GET('/api/users/:id', () => handler);
        r.GET('/api/users', () => handler);
      });

    async function record(testId, router, url) {
      removeFixtures(testId);
      const t = createTest(world.holodeck, testId);
      startRelay(t.context, { router });
      try {
        return await t.request({ url });
      } finally {
        t.end();
      }
    }

    test(`${vendor}: the schema declares version 1 and its vendor`, () => {
      assert.equal(library.user['~standard'].version, 1);
      assert.equal(library.user['~standard'].vendor, vendor);
      assert.equal(typeof library.user['~standard'].validate, 'function');
    });

    test(`${vendor}: a relayed response is validated, reduced to the schema, sanitized, and recorded`, async () => {
      const testId = `standard-schema-${vendor}`;
      const { content } = await record(testId, guard(library.user), '/api/users/1');

      const expected = {
        data: { type: 'user', id: '1', attributes: { firstName: 'Chris', lastName: 'Thoburn', email: 'user-1@example.com' } },
      };
      assert.deepEqual(content, expected);
      assert.deepEqual(readFixtures(testId)[0].body, expected);
    });

    test(`${vendor}: a failed validation reports each issue as a path and a message, and records nothing`, async () => {
      const testId = `standard-schema-${vendor}-invalid`;
      // the list endpoint, guarded with the schema of one user
      await assert.rejects(record(testId, guard(library.user), '/api/users'), (e) => {
        const [first, ...issues] = e.message.split('\n');
        assert.equal(
          first,
          'Holodeck: the response to GET /api/users (status 200) failed its safety protocol and was not recorded.'
        );
        assert.equal(issues[0], library.issue);
        return true;
      });
      assert.deepEqual(readFixtures(testId), []);
    });

    if (library.asyncUser) {
      test(`${vendor}: a schema that validates with a promise works`, async () => {
        const result = library.asyncUser['~standard'].validate({
          data: { type: 'user', id: '2', attributes: { firstName: 'a', lastName: 'b', email: 'c' } },
        });
        assert.ok(result instanceof Promise, 'the schema returns a promise');
        await result;

        const testId = `standard-schema-${vendor}-async`;
        const { content } = await record(testId, guard(library.asyncUser), '/api/users/2');
        assert.equal(content.data.attributes.email, 'user-2@example.com');
      });
    }
  }
});
