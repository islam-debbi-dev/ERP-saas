import type { INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import { PARAMS_PROVIDER_TOKEN } from 'nestjs-pino';
import request from 'supertest';
import type { App } from 'supertest/types';
import { AppModule } from '../src/app.module';
import { pinoHttpOptions } from '../src/common/http-logger';
import { APP_CONFIG, type AppConfig } from '../src/config/app-config';
import { setupApp } from '../src/setup-app';

/** Audit 02, B-9: what the request log really writes for the routes that carry a token. */
describe('request log', () => {
  let app: INestApplication<App>;
  const lines: string[] = [];
  const stream = { write: (line: string) => void lines.push(line) };

  beforeAll(async () => {
    const moduleRef = await Test.createTestingModule({ imports: [AppModule] })
      .overrideProvider(PARAMS_PROVIDER_TOKEN)
      .useValue({
        pinoHttp: [pinoHttpOptions({ LOG_LEVEL: 'info', NODE_ENV: 'test' }), stream],
      })
      .compile();
    app = moduleRef.createNestApplication<INestApplication<App>>({ bufferLogs: true });
    setupApp(app, app.get<AppConfig>(APP_CONFIG));
    await app.init();
  });
  afterAll(() => app.close());

  const token = 'Zq3vT9_kLm2-Nx8RbY4cWd6HfJ0sPa1uEgI5oV7tQyA';
  const body = { password: 'Password123!' };

  it.each([
    ['get', `/s/${token}`],
    ['get', `/S/${token}`],
    ['get', `/auth/invitations/${token}`],
    ['post', `/auth/invitations/${token}/accept`],
  ] as const)('%s %s is logged without the token', async (method, url) => {
    lines.length = 0;
    await request(app.getHttpServer())
      [method](url)
      .set('Referer', `https://app.example/invitation/${token}`)
      .send(method === 'post' ? body : undefined);
    // The line is written when the response ends.
    await new Promise((resolve) => setImmediate(resolve));
    const log = lines.join('');
    expect(log).toContain('[token]');
    expect(log).toContain('request completed');
    expect(log).not.toContain(token);
  });
});
