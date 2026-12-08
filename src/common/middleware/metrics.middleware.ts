import { NextFunction, Request, Response } from 'express';
import { collectDefaultMetrics, Histogram, register } from 'prom-client';

const duration = new Histogram({
  name: 'http_request_duration_seconds',
  help: 'HTTP request latency',
  labelNames: ['method', 'route', 'status'],
  buckets: [0.05, 0.1, 0.3, 0.5, 0.8, 1.2, 3],
});

/** Prometheus scrape at GET /metrics. Off unless METRICS_TOKEN is set. */
export function metricsMiddleware(token?: string) {
  if (token) collectDefaultMetrics(); // CPU, memory, event-loop lag

  return async (req: Request, res: Response, next: NextFunction) => {
    if (!token) return next();
    if (req.path === '/metrics') {
      if (req.headers.authorization !== `Bearer ${token}`) return res.status(401).end();
      res.set('Content-Type', register.contentType);
      return res.end(await register.metrics());
    }
    const end = duration.startTimer({ method: req.method });
    // The route pattern, not the URL, keeps label cardinality bounded.
    res.on('finish', () => end({ route: req.route?.path ?? 'unmatched', status: res.statusCode }));
    next();
  };
}
