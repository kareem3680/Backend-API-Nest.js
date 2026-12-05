import request from 'supertest';
import { CacheService } from '../src/shared/cache/cache.service.js';
import { createE2eApp, E2eContext } from './e2e-app.js';

describe('Health (e2e)', () => {
  let ctx: E2eContext;

  beforeAll(async () => {
    ctx = await createE2eApp();
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  afterAll(async () => {
    await ctx?.app.close();
  });

  const get = (path: string) => request(ctx.app.getHttpServer()).get(path);

  it('answers liveness without checking dependencies', async () => {
    const query = vi.spyOn(ctx.dataSource, 'query');

    const res = await get('/health').expect(200);

    expect(res.body).toEqual({
      status: 'success',
      data: { status: 'ok', checks: {} },
    });
    expect(query).not.toHaveBeenCalled();
  });

  it('is ready when the database and the cache answer', async () => {
    const res = await get('/ready').expect(200);

    expect(res.body.data).toEqual({
      status: 'ok',
      checks: { database: 'up', cache: 'up' },
    });
  });

  it('stays ready, degraded, without the cache and does not expose the error', async () => {
    vi.spyOn(ctx.app.get(CacheService), 'ping').mockRejectedValue(
      new Error('connect ECONNREFUSED 10.1.2.3:6379'),
    );

    const res = await get('/ready').expect(200);

    expect(res.body.data).toEqual({
      status: 'degraded',
      checks: { database: 'up', cache: 'degraded' },
    });
    expect(JSON.stringify(res.body)).not.toContain('10.1.2.3');
  });

  it('is not ready without the database and does not expose the error', async () => {
    vi.spyOn(ctx.dataSource, 'query').mockRejectedValue(
      new Error('connect ECONNREFUSED 10.1.2.3:5432'),
    );

    const res = await get('/ready').expect(503);

    expect(JSON.stringify(res.body)).not.toContain('10.1.2.3');
  });

  it('serves the probes outside the versioned API', async () => {
    await get('/api/v1/health').expect(404);
    await get('/api/v1/ready').expect(404);
  });
});
