import { Router } from './api';

export const router = new Router((r) => {
  r.GET('/api/user/:id', (request, ctx) => {
    const user = ctx.find('user', ctx.params.id);
    if (!user) {
      return Response.json({ errors: [{ status: '404', title: 'Not Found' }] }, { status: 404 });
    }
    return Response.json({ data: user });
  });
  r.PATCH('/api/user/:id', async (request, ctx) => {
    const { data } = await request.json();
    ctx.push({ ...data, id: ctx.params.id });
    return Response.json({ data: ctx.find('user', ctx.params.id) });
  });
  r.POST('/api/user', async (request, ctx) => {
    const { data } = await request.json();
    const id = String(ctx.findAll('user').length + 1);
    ctx.push({ ...data, id });
    return Response.json({ data: ctx.find('user', id) }, { status: 201 });
  });
});
