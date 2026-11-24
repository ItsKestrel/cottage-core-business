import { GET } from '../../src/routes/health/+server';
it('health returns ok', async () => {
  const res = await GET({} as any);
  expect(res.status).toBe(200);
  expect(await res.json()).toEqual({ ok: true });
});
