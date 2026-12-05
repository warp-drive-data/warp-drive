import { Router } from '@warp-drive/holodeck/program';

export const router = new Router((r) => {
  r.GET('/api/user/:id', async () => (await import('./handlers/user')).GET);
  r.PATCH('/api/user/:id', async () => (await import('./handlers/user')).PATCH);
  r.POST('/api/user', async () => (await import('./handlers/user')).CREATE);
  r.GET('/api/user/:id/pets', async () => (await import('./handlers/user')).PETS);
  r.GET('/api/pet/:id', async () => (await import('./handlers/pet')).GET);
  r.GET('/api/pet/:id/owner', {
    request(ctx) {
      const owner = ctx.find('pet', ctx.params.id)?.relationships?.owner?.data;
      return { body: { data: owner && !Array.isArray(owner) ? ctx.find('user', owner.id) : null } };
    },
  });
  r.DELETE('/api/pet/:id', async () => (await import('./handlers/pet')).DELETE);
});
