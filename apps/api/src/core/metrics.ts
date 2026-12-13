import { NextFunction, Request, Response } from "express";

export class MetricsTracker {
  private readonly startedAtMs = Date.now();
  private totalRequests = 0;
  private totalErrors = 0;
  private totalLatencyMs = 0;
  private readonly statusCounts = new Map<number, number>();

  middleware() {
    return (_req: Request, res: Response, next: NextFunction): void => {
      const startNs = process.hrtime.bigint();
      res.on("finish", () => {
        const latencyMs = Number(process.hrtime.bigint() - startNs) / 1_000_000;
        this.totalRequests += 1;
        this.totalLatencyMs += latencyMs;
        if (res.statusCode >= 500) {
          this.totalErrors += 1;
        }
        this.statusCounts.set(res.statusCode, (this.statusCounts.get(res.statusCode) ?? 0) + 1);
      });
      next();
    };
  }

  snapshot() {
    const avgLatencyMs =
      this.totalRequests > 0 ? Number((this.totalLatencyMs / this.totalRequests).toFixed(2)) : 0;
    return {
      service: "fincore-api",
      uptimeSeconds: Math.floor((Date.now() - this.startedAtMs) / 1000),
      totalRequests: this.totalRequests,
      serverErrorCount: this.totalErrors,
      averageLatencyMs: avgLatencyMs,
      statusCodeDistribution: Object.fromEntries(this.statusCounts.entries()),
      timestamp: new Date().toISOString(),
    };
  }
}
