import { Router } from './api';
import * as User from './handlers/user';

export const router = new Router((r) => {
  r.GET('/api/user/:id', User.GET);
  r.PATCH('/api/user/:id', User.PATCH);
  r.POST('/api/user', User.POST);
});

// dx:option state-ids
export const stateIdRouter = new Router((r) => {
  r.GET('/api/user/:id', User.GET);
  r.PATCH('/api/user/:id', User.PATCH);
  r.POST('/api/user', User.POST_FROM_STATE);
});
// dx:end-option
