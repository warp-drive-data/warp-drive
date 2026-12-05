import { Router } from '@warp-drive/holodeck/program';

export const router = new Router((r) => {
  r.GET('/api/user/:id', async () => (await import('./handlers/user')).GET);
  r.PATCH('/api/user/:id', async () => (await import('./handlers/user')).PATCH);
  r.POST('/api/user/ops/bulk.create', async () => (await import('./handlers/user')).BULK_CREATE);
  r.DELETE('/api/user/:id', {
    request(ctx) {
      ctx.remove('user', ctx.params.id);
      return { body: null };
    },
  });
  r.GET('/api/pet/:id', async () => (await import('./handlers/pet')).GET);
  r.POST('/api/pet', async () => (await import('./handlers/pet')).CREATE);
  // A short handler can sit in the router. Its params are typed from the pattern.
  r.DELETE('/api/pet/:id', {
    request(ctx) {
      ctx.remove('pet', ctx.params.id);
      return { body: null };
    },
  });
});
