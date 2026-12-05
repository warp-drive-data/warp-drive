/**
 * The router and the safety protocols the tests share, written the way a test
 * app writes them.
 */
import * as v from 'valibot';

import { program, relay } from './holodeck.mjs';

const { protocol } = relay;
const { Router } = program;

const userResource = v.object({
  type: v.literal('user'),
  id: v.string(),
  attributes: v.object({ firstName: v.string(), lastName: v.string(), email: v.string() }),
});

export const userDocument = v.object({ data: userResource });
export const usersDocument = v.object({ data: v.array(userResource) });
export const errorsDocument = v.object({
  errors: v.array(v.object({ status: v.string(), title: v.string(), detail: v.optional(v.string()) })),
});

const fakeEmail = (resource) => {
  resource.attributes.email = `user-${resource.id}@example.com`;
};

export const userHandler = {
  // one endpoint, two shapes: the protocol depends on the status
  protocols: {
    found: protocol({
      response: userDocument,
      sanitize(body) {
        fakeEmail(body.data);
        return body;
      },
    }),
    missing: protocol({ response: errorsDocument }),
  },
  responseProtocol: (request, response) => (response.status === 404 ? 'missing' : 'found'),
};

export const usersHandler = {
  protocols: protocol({
    response: usersDocument,
    sanitize(body) {
      body.data.forEach(fakeEmail);
      return body;
    },
  }),
};

export const patchUserHandler = {
  protocols: protocol({
    request: v.object({
      data: v.object({ type: v.literal('user'), id: v.string(), attributes: v.object({ firstName: v.string() }) }),
    }),
    response: userDocument,
    sanitize(body) {
      fakeEmail(body.data);
      return body;
    },
  }),
};

const session = v.object({
  data: v.object({
    type: v.literal('session'),
    id: v.string(),
    attributes: v.object({ apiToken: v.string(), userId: v.string() }),
  }),
});

/** a guard whose author forgot that the API returns the caller's token */
export const leakySessionHandler = { protocols: protocol({ response: session }) };

export const sessionHandler = {
  protocols: protocol({
    response: session,
    sanitize(body) {
      body.data.attributes.apiToken = 'tok_test_placeholder';
      return body;
    },
  }),
};

export const router = new Router((r) => {
  r.GET('/api/users', () => usersHandler);
  r.GET('/api/users/:id', () => userHandler);
  r.GET('/api/old-users/:id', () => userHandler);
  r.PATCH('/api/users/:id', () => patchUserHandler);
  r.DELETE('/api/users/:id', () => ({ protocols: protocol({ response: v.null() }) }));
  r.POST('/api/users/search', () => usersHandler);
  r.GET('/api/me', () => sessionHandler);
  r.GET('/api/report.csv', () => usersHandler);
  r.GET('/api/gateway-error', () => usersHandler);
});
