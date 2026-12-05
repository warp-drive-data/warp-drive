import { Router } from '@warp-drive/holodeck/program';

export const router = new Router((r) => {
  r.GET('/api/user/:id', async () => (await import('./handlers/user')).GET);
  r.PATCH('/api/user/:id', async () => (await import('./handlers/user')).PATCH);
  r.POST('/api/user/ops/bulk.create', async () => (await import('./handlers/user')).BULK_CREATE);
  r.GET('/api/pet/:id', async () => (await import('./handlers/pet')).GET);
  r.DELETE('/api/pet/:id', async () => (await import('./handlers/pet')).DELETE);
});
