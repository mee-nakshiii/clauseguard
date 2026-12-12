class MetricsRegistry {
  private readonly startedAt = Date.now();
  private totalRequests = 0;
  private statusCounts: Record<string, number> = {};
  private cacheHits = 0;
  private cacheMisses = 0;
  private eventsPublished = 0;

  recordRequest(statusCode: number): void {
    this.totalRequests += 1;
    const key = String(statusCode);
    this.statusCounts[key] = (this.statusCounts[key] ?? 0) + 1;
  }

  recordCacheHit(): void {
    this.cacheHits += 1;
  }

  recordCacheMiss(): void {
    this.cacheMisses += 1;
  }

  recordEventPublished(): void {
    this.eventsPublished += 1;
  }

  snapshot() {
    return {
      uptimeSeconds: Math.round((Date.now() - this.startedAt) / 1000),
      totalRequests: this.totalRequests,
      statusCounts: { ...this.statusCounts },
      cache: {
        hits: this.cacheHits,
        misses: this.cacheMisses,
      },
      eventsPublished: this.eventsPublished,
      timestamp: new Date().toISOString(),
    };
  }
}

export const metrics = new MetricsRegistry();
