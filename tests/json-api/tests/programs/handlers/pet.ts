import type { RouteHandler } from '@warp-drive/holodeck/program';

export const GET: RouteHandler<'/api/pet/:id'> = {
  request(ctx) {
    const pet = ctx.find('pet', ctx.params.id);
    if (!pet) {
      return { status: 404, body: { errors: [{ status: '404', title: 'Not Found' }] } };
    }
    return { body: { data: pet } };
  },
};

export const CREATE: RouteHandler = {
  request(ctx) {
    const id = ctx.mintId('pet');
    ctx.push({ ...ctx.bodyResource(), id });
    return { body: { data: ctx.find('pet', id) } };
  },
};
