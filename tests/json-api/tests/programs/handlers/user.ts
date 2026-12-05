import type { BodyResource, RouteHandler } from '@warp-drive/holodeck/program';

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
    ctx.push({ ...ctx.bodyResource(), id: ctx.params.id });
    return { body: { data: ctx.find('user', ctx.params.id) } };
  },
};

export const BULK_CREATE: RouteHandler = {
  request(ctx) {
    const { data } = ctx.body as { data: BodyResource[] };
    const created = data.map((resource) => ({ ...resource, id: ctx.mintId('user') }));
    ctx.push(created);
    return { body: { data: created.map((resource) => ctx.find('user', resource.id)) } };
  },
};
