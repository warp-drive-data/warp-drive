import type { RouteHandler, SeedResource } from '@warp-drive/holodeck/program';

export const GET: RouteHandler = {
  request(ctx) {
    const user = ctx.find('user', ctx.params.id);
    if (!user) {
      return { status: 404, body: { errors: [{ status: '404', title: 'Not Found' }] } };
    }
    return { body: { data: user } };
  },
};

export const PATCH: RouteHandler = {
  request(ctx) {
    const { data } = ctx.body as { data: SeedResource };
    ctx.push({ ...data, id: ctx.params.id });
    return { body: { data: ctx.find('user', ctx.params.id) } };
  },
};

export const BULK_CREATE: RouteHandler = {
  request(ctx) {
    const { data } = ctx.body as { data: Omit<SeedResource, 'id'>[] };
    const firstId = ctx.findAll('user').length + 1;
    const created = data.map((resource, index) => ({ ...resource, id: String(firstId + index) }));
    ctx.push(created);
    return { body: { data: created.map((resource) => ctx.find('user', resource.id)) } };
  },
};
