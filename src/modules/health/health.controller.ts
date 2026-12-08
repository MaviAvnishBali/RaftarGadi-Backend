import { Controller, Get } from '@nestjs/common';
import {
  HealthCheck,
  HealthCheckError,
  HealthCheckService,
  HealthIndicatorResult,
} from '@nestjs/terminus';
import { ApiTags } from '@nestjs/swagger';
import { Public } from '../../common/decorators';
import { PrismaService } from '../../database/prisma.service';
import { RedisService } from '../../config/redis.service';

@ApiTags('Health')
@Controller('health')
export class HealthController {
  constructor(
    private health: HealthCheckService,
    private prismaService: PrismaService,
    private redisService: RedisService,
  ) {}

  @Get()
  @Public()
  @HealthCheck()
  check() {
    return this.health.check([() => this.checkDatabase(), () => this.checkRedis()]);
  }

  @Get('live')
  @Public()
  liveness() {
    return { status: 'ok', timestamp: new Date().toISOString() };
  }

  @Get('ready')
  @Public()
  @HealthCheck()
  readiness() {
    return this.health.check([() => this.checkDatabase(), () => this.checkRedis()]);
  }

  private async checkDatabase(): Promise<HealthIndicatorResult> {
    const up = await this.prismaService.$queryRaw`SELECT 1`.then(() => true, () => false);
    return this.report('database', up);
  }

  private async checkRedis(): Promise<HealthIndicatorResult> {
    return this.report('redis', await this.redisService.ping());
  }

  /** Terminus answers 503 only when an indicator throws. */
  private report(name: string, up: boolean): HealthIndicatorResult {
    const result: HealthIndicatorResult = { [name]: { status: up ? 'up' : 'down' } };
    if (!up) throw new HealthCheckError(`${name} is down`, result);
    return result;
  }
}
