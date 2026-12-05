import { Fetch, RequestManager } from '@warp-drive/core';
import { module, test } from '@warp-drive/diagnostic';
import { MockServerHandler } from '@warp-drive/holodeck';
import { startProgram } from '@warp-drive/holodeck/program';
import { buildBaseURL } from '@warp-drive/utilities';

import { program } from './program';

interface UserDocument {
  data: { type: 'user'; id: string; attributes: { firstName: string; lastName: string } };
}

module('example', function () {
  test('reads a user', async function (assert) {
    startProgram(this, program);
    const manager = new RequestManager().use([new MockServerHandler(this), Fetch]);

    const { content } = await manager.request<UserDocument>({
      url: buildBaseURL({ resourcePath: 'api/user/1' }),
      method: 'GET',
    });

    assert.equal(content.data.attributes.firstName, 'Chris', 'the program answers from its seed');
  });
});
