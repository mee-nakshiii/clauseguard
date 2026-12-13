const DURATION_BUCKETS = [0.01, 0.025, 0.05, 0.1, 0.25, 0.5, 1, 2.5, 5, 15, 30, 60] as const;

interface HistogramSample {
  buckets: number[];
  sum: number;
  count: number;
}

function escapeLabelValue(value: string): string {
  return value.replace(/\\/g, '\\\\').replace(/"/g, '\\"').replace(/\n/g, '\\n');
}

function formatLabels(labels: Record<string, string>): string {
  const entries = Object.entries(labels);
  if (entries.length === 0) return '';
  const pairs = entries.map(([k, v]) => `${k}="${escapeLabelValue(v)}"`);
  return `{${pairs.join(',')}}`;
}

function makeSeriesKey(labels: Record<string, string>): string {
  return Object.entries(labels)
    .sort(([a], [b]) => a.localeCompare(b))
    .map(([k, v]) => `${k}=${v}`)
    .join('|');
}

class LabeledCounter {
  private readonly series = new Map<string, { labels: Record<string, string>; value: number }>();

  constructor(
    public readonly name: string,
    public readonly help: string
  ) {}

  inc(labels: Record<string, string>, amount = 1): void {
    const key = makeSeriesKey(labels);
    const existing = this.series.get(key);
    if (existing) {
      existing.value += amount;
      return;
    }
    this.series.set(key, { labels: { ...labels }, value: amount });
  }

  toPrometheusLines(): string[] {
    const lines = [`# HELP ${this.name} ${this.help}`, `# TYPE ${this.name} counter`];
    for (const entry of this.series.values()) {
      lines.push(`${this.name}${formatLabels(entry.labels)} ${entry.value}`);
    }
    return lines;
  }
}

class LabeledHistogram {
  private readonly series = new Map<
    string,
    { labels: Record<string, string>; sample: HistogramSample }
  >();

  constructor(
    public readonly name: string,
    public readonly help: string
  ) {}

  observe(labels: Record<string, string>, valueSeconds: number): void {
    const key = makeSeriesKey(labels);
    let entry = this.series.get(key);
    if (!entry) {
      entry = {
        labels: { ...labels },
        sample: {
          buckets: new Array(DURATION_BUCKETS.length).fill(0) as number[],
          sum: 0,
          count: 0,
        },
      };
      this.series.set(key, entry);
    }

    entry.sample.sum += valueSeconds;
    entry.sample.count += 1;
    for (let i = 0; i < DURATION_BUCKETS.length; i += 1) {
      if (valueSeconds <= DURATION_BUCKETS[i]!) {
        entry.sample.buckets[i] = (entry.sample.buckets[i] ?? 0) + 1;
      }
    }
  }

  toPrometheusLines(): string[] {
    const lines = [`# HELP ${this.name} ${this.help}`, `# TYPE ${this.name} histogram`];
    for (const { labels, sample } of this.series.values()) {
      for (let i = 0; i < DURATION_BUCKETS.length; i += 1) {
        lines.push(
          `${this.name}_bucket${formatLabels({ ...labels, le: String(DURATION_BUCKETS[i]) })} ${sample.buckets[i]}`
        );
      }
      lines.push(`${this.name}_bucket${formatLabels({ ...labels, le: '+Inf' })} ${sample.count}`);
      lines.push(`${this.name}_sum${formatLabels(labels)} ${sample.sum}`);
      lines.push(`${this.name}_count${formatLabels(labels)} ${sample.count}`);
    }
    return lines;
  }
}

class MetricsRegistry {
  private readonly startedAt = Date.now();
  private totalRequests = 0;
  private statusCounts: Record<string, number> = {};
  private cacheHits = 0;
  private cacheMisses = 0;
  private eventsPublished = 0;

  private readonly httpRequestsTotal = new LabeledCounter(
    'clauseguard_http_requests_total',
    'Total HTTP requests handled by ClauseGuard BFF partitioned by method, normalized route, and status class.'
  );
  private readonly httpRequestDurationSeconds = new LabeledHistogram(
    'clauseguard_http_request_duration_seconds',
    'HTTP request duration in seconds partitioned by method and normalized route.'
  );
  private readonly httpErrorsTotal = new LabeledCounter(
    'clauseguard_http_errors_total',
    'Total HTTP 4xx and 5xx responses returned by ClauseGuard BFF.'
  );
  private readonly authFailuresTotal = new LabeledCounter(
    'clauseguard_auth_failures_total',
    'Authentication, RBAC, organization membership, and personal ownership rejection counts.'
  );
  private readonly redisCacheRequestsTotal = new LabeledCounter(
    'clauseguard_redis_cache_requests_total',
    'Redis cache lookups partitioned by cache bucket and outcome (hit/miss).'
  );
  private readonly pdfUploadsTotal = new LabeledCounter(
    'clauseguard_pdf_uploads_total',
    'Protected PDF upload and text extraction outcomes partitioned by workspace and outcome.'
  );
  private readonly aiRequestsTotal = new LabeledCounter(
    'clauseguard_ai_requests_total',
    'AI analysis and Q&A request counts partitioned by workspace, operation, origin, and outcome.'
  );
  private readonly aiRetriesTotal = new LabeledCounter(
    'clauseguard_ai_retries_total',
    'AI provider retry attempts partitioned by provider and failure reason.'
  );
  private readonly aiFallbacksTotal = new LabeledCounter(
    'clauseguard_ai_fallbacks_total',
    'AI provider model fallback transitions partitioned by primary and fallback model.'
  );
  private readonly rabbitmqPublishedTotal = new LabeledCounter(
    'clauseguard_rabbitmq_events_published_total',
    'Events published from the BFF to RabbitMQ partitioned by outcome.'
  );

  recordRequest(statusCode: number): void {
    this.totalRequests += 1;
    const key = String(statusCode);
    this.statusCounts[key] = (this.statusCounts[key] ?? 0) + 1;
  }

  recordHttpRequest(
    method: string,
    route: string,
    statusCode: number,
    durationSeconds: number
  ): void {
    this.recordRequest(statusCode);
    const statusClass = `${Math.floor(statusCode / 100)}xx`;
    const cleanMethod = method.toUpperCase();
    this.httpRequestsTotal.inc({ method: cleanMethod, route, status_class: statusClass });
    this.httpRequestDurationSeconds.observe({ method: cleanMethod, route }, durationSeconds);
    if (statusCode >= 400) {
      this.httpErrorsTotal.inc({
        status_class: statusClass,
        status_code: String(statusCode),
      });
    }
  }

  recordAuthFailure(reason: string): void {
    this.authFailuresTotal.inc({ reason });
  }

  recordCacheHit(cache: 'dashboard_summary' | 'upcoming_deadlines' | 'general' = 'general'): void {
    this.cacheHits += 1;
    this.redisCacheRequestsTotal.inc({ cache, outcome: 'hit' });
  }

  recordCacheMiss(cache: 'dashboard_summary' | 'upcoming_deadlines' | 'general' = 'general'): void {
    this.cacheMisses += 1;
    this.redisCacheRequestsTotal.inc({ cache, outcome: 'miss' });
  }

  recordPdfUpload(
    workspace: 'enterprise' | 'clauselens',
    outcome: 'extracted' | 'scanned_or_failed' | 'rejected'
  ): void {
    this.pdfUploadsTotal.inc({ workspace, outcome });
  }

  recordAiRequest(
    workspace: 'enterprise' | 'clauselens',
    operation: 'contract_analysis' | 'doc_analysis' | 'qa',
    origin: 'LIVE_AI' | 'FALLBACK_DETERMINISTIC' | 'ERROR',
    outcome: 'success' | 'failure'
  ): void {
    this.aiRequestsTotal.inc({ workspace, operation, origin, outcome });
  }

  recordAiRetry(provider: string, reason: string): void {
    this.aiRetriesTotal.inc({ provider, reason });
  }

  recordAiFallback(fromModel: string, toModel: string): void {
    this.aiFallbacksTotal.inc({ from_model: fromModel, to_model: toModel });
  }

  recordEventPublished(outcome: 'success' | 'failure' = 'success'): void {
    if (outcome === 'success') {
      this.eventsPublished += 1;
    }
    this.rabbitmqPublishedTotal.inc({ source: 'bff', outcome });
  }

  toPrometheusText(): string {
    const uptimeSeconds = Math.max(0, (Date.now() - this.startedAt) / 1000);
    const lines = [
      '# HELP clauseguard_service_up Service availability gauge (1 = up).',
      '# TYPE clauseguard_service_up gauge',
      'clauseguard_service_up{service="bff"} 1',
      '# HELP clauseguard_process_uptime_seconds Process uptime in seconds.',
      '# TYPE clauseguard_process_uptime_seconds gauge',
      `clauseguard_process_uptime_seconds{service="bff"} ${uptimeSeconds.toFixed(3)}`,
      ...this.httpRequestsTotal.toPrometheusLines(),
      ...this.httpRequestDurationSeconds.toPrometheusLines(),
      ...this.httpErrorsTotal.toPrometheusLines(),
      ...this.authFailuresTotal.toPrometheusLines(),
      ...this.redisCacheRequestsTotal.toPrometheusLines(),
      ...this.pdfUploadsTotal.toPrometheusLines(),
      ...this.aiRequestsTotal.toPrometheusLines(),
      ...this.aiRetriesTotal.toPrometheusLines(),
      ...this.aiFallbacksTotal.toPrometheusLines(),
      ...this.rabbitmqPublishedTotal.toPrometheusLines(),
    ];
    return `${lines.join('\n')}\n`;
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
