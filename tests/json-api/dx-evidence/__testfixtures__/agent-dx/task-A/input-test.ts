import { Fetch, RequestManager } from '@warp-drive/core';
import { module, test } from '@warp-drive/diagnostic';
import { MockServerHandler } from '@warp-drive/holodeck';
import { GET, PATCH } from '@warp-drive/holodeck/mock';
import { buildBaseURL } from '@warp-drive/utilities';

interface UserDocument {
  data: {
    type: 'user';
    id: string;
    attributes: { firstName: string; lastName: string };
    relationships: { pets: { links: { related: string }; data: { type: 'pet'; id: string }[] } };
  };
}

function userResponse(firstName: string): UserDocument {
  return {
    data: {
      type: 'user',
      id: '1',
      attributes: { firstName, lastName: 'Thoburn' },
      relationships: {
        pets: { links: { related: '/api/user/1/pets' }, data: [{ type: 'pet', id: '1' }] },
      },
    },
  };
}

module('user rename', function () {
  test('reads a user, renames it, and reads it again', async function (assert) {
    const manager = new RequestManager().use([new MockServerHandler(this), Fetch]);
    const url = buildBaseURL({ resourcePath: 'api/user/1' });
    const body = JSON.stringify({ data: { type: 'user', id: '1', attributes: { firstName: 'Christopher' } } });

    await GET(this, 'api/user/1', () => userResponse('Chris'));
    await PATCH(this, 'api/user/1', () => userResponse('Christopher'), { body });
    await GET(this, 'api/user/1', () => userResponse('Christopher'));

    const before = await manager.request<UserDocument>({ url, method: 'GET' });
    assert.equal(before.content.data.attributes.firstName, 'Chris', 'the user starts as Chris');
    assert.deepEqual(before.content.data.relationships.pets.data, [{ type: 'pet', id: '1' }], 'the user has one pet');

    const renamed = await manager.request<UserDocument>({ url, method: 'PATCH', body });
    assert.equal(renamed.content.data.attributes.firstName, 'Christopher', 'the rename response has the new name');
    assert.equal(renamed.content.data.attributes.lastName, 'Thoburn', 'the rename response keeps the last name');

    const after = await manager.request<UserDocument>({ url, method: 'GET' });
    assert.equal(after.content.data.attributes.firstName, 'Christopher', 'a later read has the new name');
  });
});
