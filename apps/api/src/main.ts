import 'dotenv/config';
import './instrument';
import 'reflect-metadata';
import { NestFactory } from '@nestjs/core';
import { AppModule } from './app.module';
import { APP_CONFIG, type AppConfig } from './config/app-config';
import { PdfRendererService } from './printing/pdf-renderer.service';
import { setupApp } from './setup-app';

async function bootstrap(): Promise<void> {
  const app = await NestFactory.create(AppModule, { bufferLogs: true });
  const config = app.get<AppConfig>(APP_CONFIG);
  setupApp(app, config);
  await app.listen(config.PORT);
  // Not on Vercel: an instance there lives for a few requests and most never print.
  if (config.NODE_ENV === 'production' && config.VERCEL !== '1') {
    void app.get(PdfRendererService).start();
  }
}

void bootstrap();
