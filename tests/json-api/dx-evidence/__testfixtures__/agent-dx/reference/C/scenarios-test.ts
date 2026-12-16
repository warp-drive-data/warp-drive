import { Fetch, RequestManager } from '@warp-drive/core';
import { module, test } from '@warp-drive/diagnostic';
import { MockServerHandler } from '@warp-drive/holodeck';
import { GET } from '@warp-drive/holodeck/mock';
import { startProgram, updateProgram } from '@warp-drive/holodeck/program';
import { buildBaseURL } from '@warp-drive/utilities';

import { flaky, program } from './program';

interface Doc {
  data: { id: string; attributes: Record<string, unknown>; relationships?: Record<string, { data: unknown }> };
}

module('agent-dx r0 C-ref-1', function () {
  test('override', async function (assert) {
    startProgram(this, program);
    const manager = new RequestManager().use([new MockServerHandler(this), Fetch]);
    const url = buildBaseURL({ resourcePath: 'api/user/1' });
    await GET(this, 'api/user/1', () => ({
      data: { type: 'user', id: '1', attributes: { firstName: 'Mocked', lastName: 'User' } },
    }));

    const first = await manager.request<Doc>({ url, method: 'GET' });
    const second = await manager.request<Doc>({ url, method: 'GET' });

    assert.equal(first.content.data.attributes.firstName, 'Mocked', 'the mock answers the first read');
    assert.equal(second.content.data.attributes.firstName, 'Chris', 'the program answers the second read');
  });

  test('extra data', async function (assert) {
    startProgram(this, program);
    const manager = new RequestManager().use([new MockServerHandler(this), Fetch]);
    await updateProgram(this, () => [
      {
        type: 'pet',
        id: '3',
        attributes: { name: 'Muffin' },
        relationships: { owner: { data: { type: 'user', id: '1' } } },
      },
    ]);

    const pet = await manager.request<Doc>({ url: buildBaseURL({ resourcePath: 'api/pet/3' }), method: 'GET' });
    const user = await manager.request<Doc>({ url: buildBaseURL({ resourcePath: 'api/user/1' }), method: 'GET' });

    assert.equal(pet.content.data.attributes.name, 'Muffin', 'pet 3 is Muffin');
    assert.deepEqual(
      user.content.data.relationships?.pets?.data,
      [
        { type: 'pet', id: '1' },
        { type: 'pet', id: '3' },
      ],
      'user 1 lists pets 1 and 3'
    );
  });

  test('conflict', async function (assert) {
    startProgram(this, flaky);
    const manager = new RequestManager().use([new MockServerHandler(this), Fetch]);
    const patch = () =>
      manager.request<Doc>({
        url: buildBaseURL({ resourcePath: 'api/user/1' }),
        method: 'PATCH',
        body: JSON.stringify({ data: { type: 'user', id: '1', attributes: { firstName: 'Christopher' } } }),
      });

    const first = await patch();
    let status: number | undefined;
    try {
      await patch();
    } catch (e) {
      status = (e as { status?: number }).status;
    }

    assert.equal(first.content.data.attributes.firstName, 'Christopher', 'the first PATCH succeeds');
    assert.equal(status, 409, 'the second PATCH is a conflict');
  });
});
