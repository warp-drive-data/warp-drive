/**
 * Route handlers that answer from a store and also declare protocols. A
 * program uses them, and a dynamic relay uses them.
 */
import * as v from 'valibot';

import { program, relay } from './holodeck.mjs';
import { errorsDocument, userDocument, usersDocument } from './routes.mjs';

const { protocol } = relay;
const { Router } = program;

const fakeEmail = (resource) => {
  resource.attributes.email = `user-${resource.id}@example.com`;
};

const sanitizeUser = (body) => {
  fakeEmail(body.data);
  return body;
};

const newUser = v.object({
  data: v.object({
    type: v.literal('user'),
    attributes: v.object({ firstName: v.string(), lastName: v.string(), email: v.string() }),
  }),
});

const userChanges = v.object({
  data: v.object({ type: v.literal('user'), id: v.string(), attributes: v.object({ firstName: v.string() }) }),
});

/** counts what runs, so that a test can assert what a mode skips */
export const calls = { sanitize: 0, request: 0 };

export const handlers = {
  list: {
    request(ctx) {
      calls.request++;
      return { body: { data: ctx.findAll('user') } };
    },
    protocols: protocol({
      response: usersDocument,
      sanitize(body) {
        calls.sanitize++;
        body.data.forEach(fakeEmail);
        return body;
      },
    }),
  },

  read: {
    request(ctx) {
      calls.request++;
      const user = ctx.find('user', ctx.params.id);
      return user
        ? { body: { data: user } }
        : { status: 404, body: { errors: [{ status: '404', title: 'Not Found', detail: `No user ${ctx.params.id}` }] } };
    },
    protocols: {
      found: protocol({
        response: userDocument,
        sanitize(body) {
          calls.sanitize++;
          return sanitizeUser(body);
        },
      }),
      missing: protocol({ response: errorsDocument }),
    },
    responseProtocol: (request, response) => (response.status === 404 ? 'missing' : 'found'),
  },

  create: {
    request(ctx) {
      calls.request++;
      const id = ctx.desiredId() ?? '900';
      ctx.push({ type: 'user', id, attributes: ctx.body.data.attributes });
      // what the real API added to the new user
      ctx.commitDesiredPatch();
      return { body: { data: ctx.find('user', id) } };
    },
    protocols: protocol({ request: newUser, response: userDocument, sanitize: sanitizeUser }),
  },

  update: {
    request(ctx) {
      calls.request++;
      ctx.push({ type: 'user', id: ctx.params.id, attributes: ctx.body.data.attributes });
      ctx.commitDesiredPatch();
      return { body: { data: ctx.find('user', ctx.params.id) } };
    },
    protocols: protocol({ request: userChanges, response: userDocument, sanitize: sanitizeUser }),
  },

  remove: {
    request(ctx) {
      calls.request++;
      ctx.remove('user', ctx.params.id);
      return { body: null };
    },
    protocols: protocol({ response: v.null() }),
  },
};

export const router = new Router((r) => {
  r.GET('/api/users', () => handlers.list);
  r.GET('/api/users/:id', () => handlers.read);
  r.POST('/api/users', () => handlers.create);
  r.PATCH('/api/users/:id', () => handlers.update);
  r.DELETE('/api/users/:id', () => handlers.remove);
});
