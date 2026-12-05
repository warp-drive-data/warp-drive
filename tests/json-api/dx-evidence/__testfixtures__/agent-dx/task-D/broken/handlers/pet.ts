import type { RouteHandler } from '@warp-drive/holodeck/program';

export const GET: RouteHandler = {
  request(ctx) {
    const pet = ctx.find('pet', ctx.params.id);
    return { data: pet };
  },
};

export const DELETE: RouteHandler = {
  request(ctx) {
    ctx.remove('pets', ctx.params.id);
    return { body: null };
  },
};
