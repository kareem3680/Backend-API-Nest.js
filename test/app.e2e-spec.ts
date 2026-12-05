import request from 'supertest';
import { createE2eApp, E2eContext } from './e2e-app.js';

describe('AppController (e2e)', () => {
  let ctx: E2eContext;

  beforeAll(async () => {
    ctx = await createE2eApp();
  });

  afterAll(async () => {
    await ctx?.app.close();
  });

  it('/api/v1 (GET)', () => {
    return request(ctx.app.getHttpServer()).get('/api/v1').expect(200).expect({
      status: 'success',
      data: 'Backend API Nest.js is up and running Now!',
    });
  });
});
