import { Injectable, Logger } from '@nestjs/common';
import { RedisService } from '../../../config/redis.service';

type Point = { lat: number; lng: number };

/** Highway tolls for a trip, from Google's car toll estimate times the vehicle's multiplier. */
@Injectable()
export class TollService {
  private readonly logger = new Logger(TollService.name);

  constructor(private readonly redisService: RedisService) {}

  /** Whole rupees. 0 for exempt vehicles, toll-free routes and when Google cannot be reached. */
  async tollFor(multiplier: number, from: Point, to: Point): Promise<number> {
    if (!(multiplier > 0)) return 0; // exempt: do not pay for a lookup
    return Math.round((await this.carToll(from, to)) * multiplier);
  }

  private async carToll(from: Point, to: Point): Promise<number> {
    const key = process.env.GOOGLE_ROUTES_API_KEY;
    if (!key) return 0;
    // Cached so that the quote and the booking charge the same, and to limit paid lookups.
    // ponytail: a customer idling past the TTL could see a changed toll; store quotes if that happens.
    const at = (p: Point) => `${p.lat.toFixed(4)},${p.lng.toFixed(4)}`;
    const cacheKey = `toll:${at(from)}:${at(to)}`;
    const cached = await this.redisService.get(cacheKey);
    if (cached !== null) return Number(cached);

    let toll = 0;
    let ttl = 1800;
    try {
      const point = (p: Point) => ({ location: { latLng: { latitude: p.lat, longitude: p.lng } } });
      const res = await fetch('https://routes.googleapis.com/directions/v2:computeRoutes', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'X-Goog-Api-Key': key,
          'X-Goog-FieldMask': 'routes.travelAdvisory.tollInfo',
        },
        body: JSON.stringify({
          origin: point(from),
          destination: point(to),
          travelMode: 'DRIVE',
          extraComputations: ['TOLLS'],
        }),
        signal: AbortSignal.timeout(8000),
      });
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      const body = (await res.json()) as any;
      const price = body.routes?.[0]?.travelAdvisory?.tollInfo?.estimatedPrice?.find(
        (p: any) => p.currencyCode === 'INR',
      );
      toll = Number(price?.units ?? 0) + Number(price?.nanos ?? 0) / 1e9;
    } catch (err) {
      // A booking must not fail because of this; the short TTL retries soon.
      this.logger.error(`Toll lookup failed, charging none: ${err}`);
      ttl = 300;
    }
    await this.redisService.set(cacheKey, String(toll), ttl);
    return toll;
  }
}
