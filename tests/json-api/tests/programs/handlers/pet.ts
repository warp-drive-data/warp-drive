import type { RouteHandler } from '@warp-drive/holodeck/program';

export const GET: RouteHandler = {
  request(ctx) {
    const pet = ctx.find('pet', ctx.params.id);
    if (!pet) {
      return { status: 404, body: { errors: [{ status: '404', title: 'Not Found' }] } };
    }
    return { body: { data: pet } };
  },
};

export const DELETE: RouteHandler = {
  request(ctx) {
    ctx.remove('pet', ctx.params.id);
    return { body: null };
  },
};
