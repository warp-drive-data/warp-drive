import { Fetch, RequestManager } from '@warp-drive/core';
import { module, test } from '@warp-drive/diagnostic';
import { MockServerHandler } from '@warp-drive/holodeck';
import { startProgram } from '@warp-drive/holodeck/program';
import { buildBaseURL } from '@warp-drive/utilities';

import { program } from './program';

interface Doc {
  data: {
    id: string;
    attributes: Record<string, unknown>;
    relationships?: Record<string, { data: unknown }>;
  };
}

module('acceptance __ID__', function () {
  test('the program serves the three requests', async function (assert) {
    startProgram(this, program);
    const manager = new RequestManager().use([new MockServerHandler(this), Fetch]);
    const url = buildBaseURL({ resourcePath: 'api/user/1' });
    const body = JSON.stringify({ data: { type: 'user', id: '1', attributes: { firstName: 'Christopher' } } });

    const before = await manager.request<Doc>({ url, method: 'GET' });
    assert.equal(before.content.data.attributes.firstName, 'Chris', 'GET #0 firstName');
    assert.deepEqual(before.content.data.relationships?.pets?.data, [{ type: 'pet', id: '1' }], 'GET #0 pets');

    const renamed = await manager.request<Doc>({ url, method: 'PATCH', body });
    assert.equal(renamed.content.data.attributes.firstName, 'Christopher', 'PATCH firstName');
    assert.equal(renamed.content.data.attributes.lastName, 'Thoburn', 'PATCH lastName');

    const after = await manager.request<Doc>({ url, method: 'GET' });
    assert.equal(after.content.data.attributes.firstName, 'Christopher', 'GET #1 firstName');
  });
});
