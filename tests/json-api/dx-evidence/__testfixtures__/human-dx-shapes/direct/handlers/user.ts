import type { RouteHandler } from '../api';

export const GET: RouteHandler<'/api/user/:id'> = {
  request(ctx) {
    const user = ctx.find('user', ctx.params.id);
    if (!user) {
      return { status: 404, body: { errors: [{ status: '404', title: 'Not Found' }] } };
    }
    return { body: { data: user } };
  },
};

export const PATCH: RouteHandler<'/api/user/:id'> = {
  request(ctx) {
    const { data } = ctx.body;
    if (!data || Array.isArray(data)) {
      return { status: 400, body: { errors: [{ status: '400', title: 'Expected one resource' }] } };
    }
    ctx.push({ ...data, id: ctx.params.id });
    return { body: { data: ctx.find('user', ctx.params.id) } };
  },
};

export const POST: RouteHandler<'/api/user'> = {
  request(ctx) {
    const { data } = ctx.body;
    if (!data || Array.isArray(data)) {
      return { status: 400, body: { errors: [{ status: '400', title: 'Expected one resource' }] } };
    }
    const id = ctx.mintId('user');
    ctx.push({ ...data, id });
    return { body: { data: ctx.find('user', id) } };
  },
};

// dx:option state-ids
export const POST_FROM_STATE: RouteHandler<'/api/user'> = {
  request(ctx) {
    const { data } = ctx.body;
    if (!data || Array.isArray(data)) {
      return { status: 400, body: { errors: [{ status: '400', title: 'Expected one resource' }] } };
    }
    const id = String(ctx.findAll('user').length + 1);
    ctx.push({ ...data, id });
    return { body: { data: ctx.find('user', id) } };
  },
};
// dx:end-option
