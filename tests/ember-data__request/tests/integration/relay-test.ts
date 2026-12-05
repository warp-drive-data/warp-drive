import RequestManager from '@ember-data/request';
import { buildBaseURL } from '@ember-data/request-utils';
import Fetch from '@ember-data/request/fetch';
import { module, test } from '@warp-drive/diagnostic';
import { getIsRecording, MockServerHandler } from '@warp-drive/holodeck';
import { Router } from '@warp-drive/holodeck/program';
import { protocol, startRelay } from '@warp-drive/holodeck/relay';
import * as v from 'valibot';

// Proof of concept for the RFC "Recording Holodeck Mocks Against a Real API".
// These tests run in the browser. A local run relays to the upstream that
// diagnostic.js starts. A CI run replays the committed fixtures.

const user = v.object({
  type: v.literal('user'),
  id: v.string(),
  attributes: v.object({ firstName: v.string(), lastName: v.string(), email: v.string() }),
});

const router = new Router((r) => {
  r.GET('/api/users/:id', () => ({
    protocols: protocol({
      response: v.object({ data: user }),
      sanitize(body) {
        body.data.attributes.email = `user-${body.data.id}@example.com`;
        return body;
      },
    }),
  }));
  r.PATCH('/api/users/:id', () => ({ protocols: protocol({ response: v.object({ data: user }) }) }));
  r.POST('/api/users/search', () => ({
    protocols: protocol({
      response: v.object({ data: v.array(user) }),
      sanitize(body) {
        for (const resource of body.data) {
          resource.attributes.email = `user-${resource.id}@example.com`;
        }
        return body;
      },
    }),
  }));
});

async function messageOf(promise: Promise<unknown>): Promise<string> {
  try {
    await promise;
    return 'the request did not fail';
  } catch (e) {
    return (e as Error).message;
  }
}

module('Holodeck | Relay (proof of concept)', function () {
  test('a relayed GET resolves to the sanitized body', async function (assert) {
    const manager = new RequestManager();
    manager.use([new MockServerHandler(this), Fetch]);
    startRelay(this, { router });

    const doc = await manager.request<{ data: unknown }>({
      url: buildBaseURL({ resourcePath: 'api/users/1' }),
      headers: new Headers({ Accept: 'application/vnd.api+json' }),
    });

    assert.deepEqual(doc.content.data, {
      type: 'user',
      id: '1',
      attributes: { firstName: 'Chris', lastName: 'Thoburn', email: 'user-1@example.com' },
    });
    assert.equal(doc.response?.headers.get('set-cookie'), null, 'no upstream cookie');
    assert.equal(doc.response?.headers.get('x-ratelimit-remaining'), null, 'no upstream rate limit header');
  });

  test('two requests to one url get two fixtures', async function (assert) {
    const manager = new RequestManager();
    manager.use([new MockServerHandler(this), Fetch]);
    startRelay(this, { router });

    const url = buildBaseURL({ resourcePath: 'api/users/2' });
    const first = await manager.request<{ data: { id: string } }>({ url });
    const second = await manager.request<{ data: { id: string } }>({ url });

    assert.equal(first.content.data.id, '2');
    assert.equal(second.content.data.id, '2');
  });

  test('a POST with a QUERY method override is relayed', async function (assert) {
    const manager = new RequestManager();
    manager.use([new MockServerHandler(this), Fetch]);
    startRelay(this, { router });

    const doc = await manager.request<{ data: { id: string }[] }>({
      url: buildBaseURL({ resourcePath: 'api/users/search' }),
      method: 'POST',
      headers: new Headers({ 'X-HTTP-Method-Override': 'QUERY' }),
      body: JSON.stringify({ filter: { lastName: 'Thoburn' } }),
    });

    assert.deepEqual(
      doc.content.data.map((resource) => resource.id),
      ['1', '2']
    );
  });

  test('a mutation is refused while recording', async function (assert) {
    const manager = new RequestManager();
    manager.use([new MockServerHandler(this), Fetch]);
    startRelay(this, { router });

    const message = await messageOf(
      manager.request({
        url: buildBaseURL({ resourcePath: 'api/users/2' }),
        method: 'PATCH',
        body: JSON.stringify({ data: { type: 'user', id: '2', attributes: { firstName: 'Wes' } } }),
      })
    );

    if (getIsRecording()) {
      assert.equal(
        message,
        'Holodeck: The relay refused PATCH /api/users/2 because it is a mutation. Launch the server with `relay.allowMutations: true` to record mutations against the upstream.'
      );
    } else {
      assert.true(message.includes('This test started a relay. A relay runs only while the suite records'), message);
    }
  });

  test('a request with no route fails while recording', async function (assert) {
    const manager = new RequestManager();
    manager.use([new MockServerHandler(this), Fetch]);
    startRelay(this, { router });

    const message = await messageOf(manager.request({ url: buildBaseURL({ resourcePath: 'api/me' }) }));

    if (getIsRecording()) {
      assert.equal(
        message,
        'Holodeck: GET /api/me has no route in this relay, so nothing was sent to the upstream. Add the route to the router with a handler that declares `protocols`, or pass `allowUnguarded: true` to startRelay.'
      );
    } else {
      assert.true(message.includes('This test started a relay. A relay runs only while the suite records'), message);
    }
  });
});
