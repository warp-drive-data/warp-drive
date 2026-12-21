import type { RouteHandler } from '@warp-drive/holodeck/program';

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
    ctx.push({ ...ctx.bodyResource(), id: ctx.params.id });
    return { body: { data: ctx.find('user', ctx.params.id) } };
  },
};

export const CREATE: RouteHandler = {
  request(ctx) {
    const id = ctx.mintId('user');
    ctx.push({ ...ctx.bodyResource(), id });
    return { body: { data: ctx.find('user', id) } };
  },
};

export const PETS: RouteHandler = {
  request(ctx) {
    const pets = ctx.findAll('pet').filter((pet) => {
      const owner = pet.relationships?.owner?.data;
      return owner && !Array.isArray(owner) && owner.id === ctx.params.userId;
    });
    return { body: { data: pets } };
  },
};
