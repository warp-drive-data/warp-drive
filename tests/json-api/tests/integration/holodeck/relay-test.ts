import { Fetch, RequestManager } from '@warp-drive/core';
import { module, test } from '@warp-drive/diagnostic';
import { MockServerHandler } from '@warp-drive/holodeck';
import type { RouteHandler, SeedResource } from '@warp-drive/holodeck/program';
import { createProgram, Router, startProgram } from '@warp-drive/holodeck/program';
import type { StandardSchemaV1 } from '@warp-drive/holodeck/relay';
import { fromCapture, startRelay } from '@warp-drive/holodeck/relay';
import { buildBaseURL } from '@warp-drive/utilities';

import { createStore } from '../../programs/store';

// Proof of concept for the RFC "Recording Holodeck Mocks Against a Real API".
// A local run captures the scene from the upstream that diagnostic.js starts.
// A CI run replays the committed fixtures.

interface UserDocument {
  data: SeedResource;
}

/**
 * A Standard Schema v1 object with no library: a user document that keeps
 * `firstName` and `lastName` and nothing else that the upstream sends.
 */
const userDocument: StandardSchemaV1<unknown, UserDocument> = {
  '~standard': {
    version: 1,
    vendor: 'warp-drive-tests',
    validate(value) {
      const data = (value as { data?: Partial<SeedResource> } | null)?.data;
      const { firstName, lastName } = data?.attributes ?? {};
      if (data?.type !== 'user' || typeof data.id !== 'string') {
        return { issues: [{ message: 'Expected a user resource', path: ['data'] }] };
      }
      if (typeof firstName !== 'string' || typeof lastName !== 'string') {
        return { issues: [{ message: 'Expected firstName and lastName', path: ['data', 'attributes'] }] };
      }
      return { value: { data: { type: 'user', id: data.id, attributes: { firstName, lastName } } } };
    },
  },
};

const readUser: RouteHandler = {
  request: (ctx) => ({ body: { data: ctx.find('user', ctx.params.id) } }),
  protocols: { response: userDocument },
};

const createUser: RouteHandler = {
  request(ctx) {
    const id = ctx.desiredId() ?? 'new';
    const { data } = ctx.body as UserDocument;
    ctx.push({ type: 'user', id, attributes: data.attributes });
    ctx.commitDesiredPatch();
    return { body: { data: ctx.find('user', id) } };
  },
  protocols: { response: userDocument },
};

export const router = new Router((r) => {
  r.GET('/api/users/:id', () => readUser);
  r.POST('/api/users', () => createUser);
});

function scene(manager: RequestManager): Promise<SeedResource[]> {
  const users = buildBaseURL({ resourcePath: 'api/users' });
  const requests = [
    { url: `${users}/1` },
    { url: `${users}/2` },
    {
      url: users,
      method: 'POST' as const,
      body: JSON.stringify({ data: { type: 'user', attributes: { firstName: 'Rey', lastName: 'Skybarker' } } }),
    },
  ];
  return requests.reduce(
    async (earlier, request) => [...(await earlier), (await manager.request<UserDocument>(request)).content.data],
    Promise.resolve<SeedResource[]>([])
  );
}

/**
 * The program that the capture of the first test gives. The capture file loads
 * only when a test boots the program while the suite records.
 */
export const relayUsers = createProgram({
  name: 'relay users',
  store: () => createStore(),
  router,
  ...fromCapture(() => import('../../../holodeck/generated/relay-users.json')),
});

export const SCENE_RESULT: SeedResource[] = [
  { type: 'user', id: '1', attributes: { firstName: 'Chris', lastName: 'Thoburn' } },
  { type: 'user', id: '2', attributes: { firstName: 'Wesley', lastName: 'Thoburn' } },
  { type: 'user', id: '3', attributes: { firstName: 'Rey', lastName: 'Skybarker' } },
];

module('Holodeck | Dynamic relay (proof of concept)', function () {
  test('a dynamic relay captures two reads and one create', async function (assert) {
    const manager = new RequestManager().use([new MockServerHandler(this), Fetch]);
    startRelay(this, { router, capture: { name: 'relay-users', store: createStore } });

    assert.deepEqual(await scene(manager), SCENE_RESULT);
  });

  test('the program from the capture answers the same scene with no upstream', async function (assert) {
    const manager = new RequestManager().use([new MockServerHandler(this), Fetch]);
    startProgram(this, relayUsers);

    assert.deepEqual(await scene(manager), SCENE_RESULT);
  });
});
