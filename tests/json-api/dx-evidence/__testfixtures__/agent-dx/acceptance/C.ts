import { Fetch, RequestManager } from '@warp-drive/core';
import { module, test } from '@warp-drive/diagnostic';
import { MockServerHandler } from '@warp-drive/holodeck';
import { startProgram } from '@warp-drive/holodeck/program';
import { buildBaseURL } from '@warp-drive/utilities';

import { flaky, program } from './program';

interface Doc {
  data: { id: string; attributes: Record<string, unknown>; relationships?: Record<string, { data: unknown }> };
}

async function statusOf(promise: Promise<unknown>): Promise<number | undefined> {
  try {
    const result = (await promise) as { response?: { status?: number } };
    return result.response?.status;
  } catch (e) {
    return (e as { status?: number }).status;
  }
}

module('acceptance __ID__', function () {
  test('DELETE /api/user/:id removes the user', async function (assert) {
    startProgram(this, program);
    const manager = new RequestManager().use([new MockServerHandler(this), Fetch]);

    const removed = await statusOf(
      manager.request({ url: buildBaseURL({ resourcePath: 'api/user/2' }), method: 'DELETE' })
    );
    const missing = await statusOf(
      manager.request({ url: buildBaseURL({ resourcePath: 'api/user/2' }), method: 'GET' })
    );
    const pet = await manager.request<Doc>({ url: buildBaseURL({ resourcePath: 'api/pet/2' }), method: 'GET' });

    assert.equal(removed, 204, 'the delete has status 204');
    assert.equal(missing, 404, 'a later read is a 404');
    assert.equal(pet.content.data.relationships?.owner?.data, null, 'the pet has no owner');
  });

  test('flaky answers the second PATCH with a 409', async function (assert) {
    startProgram(this, flaky);
    const manager = new RequestManager().use([new MockServerHandler(this), Fetch]);
    const patch = () =>
      statusOf(
        manager.request({
          url: buildBaseURL({ resourcePath: 'api/user/1' }),
          method: 'PATCH',
          body: JSON.stringify({ data: { type: 'user', id: '1', attributes: { firstName: 'Christopher' } } }),
        })
      );

    assert.equal(await patch(), 200, 'the first PATCH succeeds');
    assert.equal(await patch(), 409, 'the second PATCH is a conflict');
    assert.equal(await patch(), 200, 'the third PATCH succeeds');
  });
});
