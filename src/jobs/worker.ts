import { NestFactory } from '@nestjs/core';
import { Logger } from '@nestjs/common';
import { AppModule } from '../app.module';
import { exitAfterShutdownDeadline } from '../common/shutdown-deadline';

async function bootstrap() {
  const app = await NestFactory.createApplicationContext(AppModule);
  const logger = new Logger('Worker');
  logger.log('BullMQ Worker started');

  app.enableShutdownHooks(); // closes the app on SIGTERM/SIGINT
  exitAfterShutdownDeadline();
}

bootstrap();
