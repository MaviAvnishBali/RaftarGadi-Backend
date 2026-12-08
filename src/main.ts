import { NestFactory } from '@nestjs/core';
import { ValidationPipe, VersioningType } from '@nestjs/common';
import { SwaggerModule, DocumentBuilder } from '@nestjs/swagger';
import { Logger } from 'nestjs-pino';
import helmet from 'helmet';
import compression from 'compression';
import { AppModule } from './app.module';
import { ConfigService } from '@nestjs/config';
import { RedisIoAdapter } from './config/redis-io.adapter';
import { GlobalExceptionFilter } from './common/filters/global-exception.filter';
import { exitAfterShutdownDeadline } from './common/shutdown-deadline';
import { metricsMiddleware } from './common/middleware/metrics.middleware';

async function bootstrap(): Promise<void> {
  const app = await NestFactory.create(AppModule, {
    bufferLogs: true,
  });

  const configService = app.get(ConfigService);
  const logger = app.get(Logger);

  // Use Pino logger
  app.useLogger(logger);

  // Behind a load balancer, set TRUST_PROXY_HOPS to the number of proxies so rate limits
  // see the real client IP. 0 (default) ignores X-Forwarded-For, which clients can forge.
  const proxyHops = Number(configService.get('TRUST_PROXY_HOPS', 0));
  if (proxyHops > 0) app.getHttpAdapter().getInstance().set('trust proxy', proxyHops);

  // Drain connections and close Postgres/Redis on SIGTERM
  app.enableShutdownHooks();
  exitAfterShutdownDeadline();

  // Security
  app.use(metricsMiddleware(configService.get<string>('METRICS_TOKEN')));
  app.use(helmet());
  app.use(compression());

  // CORS
  const corsOrigins = configService.get<string>('CORS_ORIGINS', 'http://localhost:3000');
  app.enableCors({
    origin: corsOrigins.split(','),
    methods: ['GET', 'POST', 'PUT', 'PATCH', 'DELETE', 'OPTIONS'],
    allowedHeaders: ['Content-Type', 'Authorization', 'Idempotency-Key', 'X-Request-ID'],
    credentials: true,
  });

  // Global prefix and versioning
  app.setGlobalPrefix('api');
  app.enableVersioning({
    type: VersioningType.URI,
    defaultVersion: '1',
  });

  // Global validation pipe
  app.useGlobalPipes(
    new ValidationPipe({
      whitelist: true,
      forbidNonWhitelisted: true,
      transform: true,
      transformOptions: {
        enableImplicitConversion: true,
      },
    }),
  );

  // Swagger/OpenAPI documentation (not served in production)
  const isProduction = process.env.NODE_ENV === 'production';
  if (!isProduction) {
    const swaggerConfig = new DocumentBuilder()
      .setTitle('RaftarGadi API')
      .setDescription('Production-grade logistics and on-demand goods transportation API')
      .setVersion('1.0')
      .addBearerAuth(
        {
          type: 'http',
          scheme: 'bearer',
          bearerFormat: 'JWT',
          name: 'Authorization',
          description: 'Enter JWT access token',
          in: 'header',
        },
        'access-token',
      )
      .addTag('Auth', 'Authentication & authorization')
      .addTag('Customers', 'Customer management')
      .addTag('Drivers', 'Driver management')
      .addTag('Vehicles', 'Vehicle management')
      .addTag('Bookings', 'Booking lifecycle')
      .addTag('Pricing', 'Pricing & fare calculation')
      .addTag('Payments', 'Payment processing')
      .addTag('Wallets', 'Driver wallet & transactions')
      .addTag('Locations', 'Real-time location tracking')
      .addTag('Ratings', 'Trip ratings')
      .addTag('Coupons', 'Coupon management')
      .addTag('Notifications', 'Push, SMS, Email notifications')
      .addTag('Support', 'Support tickets')
      .addTag('Admin', 'Admin dashboard & management')
      .addTag('Health', 'Health check endpoints')
      .build();

    const document = SwaggerModule.createDocument(app, swaggerConfig);
    SwaggerModule.setup('api/docs', app, document, {
      swaggerOptions: {
        persistAuthorization: true,
        tagsSorter: 'alpha',
        operationsSorter: 'alpha',
      },
    });
  }

  // Request body size limit (tightened to 1mb to prevent memory exhaustion / DoS)
  app.use(require('express').json({ limit: '1mb' }));

  // Global Exception Filter
  app.useGlobalFilters(new GlobalExceptionFilter());

  // Clustered Redis WebSocket Adapter
  const redisIoAdapter = new RedisIoAdapter(app);
  const redisHost = configService.get<string>('REDIS_HOST', 'localhost');
  const redisPort = configService.get<number>('REDIS_PORT', 6379);
  const redisPassword = configService.get<string>('REDIS_PASSWORD');
  await redisIoAdapter.connectToRedis(redisHost, redisPort, redisPassword);
  app.useWebSocketAdapter(redisIoAdapter);

  const port = configService.get<number>('PORT', 3000);
  await app.listen(port);

  logger.log(`🚀 RaftarGadi API running on port ${port}`, 'Bootstrap');
  if (!isProduction) logger.log(`📖 Swagger docs at http://localhost:${port}/api/docs`, 'Bootstrap');
}

bootstrap();
