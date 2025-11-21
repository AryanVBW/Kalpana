export enum MetricType {
  COUNTER = 'counter',
  GAUGE = 'gauge',
  HISTOGRAM = 'histogram',
  TIMER = 'timer'
}

export enum LogLevel {
  DEBUG = 'debug',
  INFO = 'info',
  WARN = 'warn',
  ERROR = 'error',
  CRITICAL = 'critical'
}

export interface MetricData {
  name: string;
  type: MetricType;
  value: number;
  timestamp: number;
  tags?: Record<string, string>;
  unit?: string;
}

export interface LogEntry {
  level: LogLevel;
  message: string;
  timestamp: number;
  component: string;
  operation?: string;
  metadata?: Record<string, any>;
  error?: Error;
  duration?: number;
  userId?: string;
  sessionId?: string;
}

export interface PerformanceMetrics {
  sandboxCreationTime: number;
  codeExecutionTime: number;
  connectionLatency: number;
  memoryUsage: number;
  cpuUsage: number;
  activeConnections: number;
  poolUtilization: number;
  errorRate: number;
  successRate: number;
  throughput: number;
}

export interface SystemHealth {
  status: 'healthy' | 'degraded' | 'critical';
  uptime: number;
  lastHealthCheck: number;
  componentStatus: Record<string, boolean>;
  resourceUsage: {
    memory: { used: number; total: number; percentage: number };
    cpu: { percentage: number };
    disk: { used: number; total: number; percentage: number };
  };
}

export class MetricsLogger {
  private static instance: MetricsLogger;
  private metrics: Map<string, MetricData[]> = new Map();
  private logs: LogEntry[] = [];
  private performanceHistory: PerformanceMetrics[] = [];
  private maxLogEntries: number = 10000;
  private maxMetricEntries: number = 1000;
  private maxPerformanceHistory: number = 100;
  private logBuffer: LogEntry[] = [];
  private flushInterval: NodeJS.Timeout | null = null;
  private metricsCollectionInterval: NodeJS.Timeout | null = null;

  private constructor() {
    this.startPeriodicCollection();
    this.startLogFlushing();
  }

  static getInstance(): MetricsLogger {
    if (!MetricsLogger.instance) {
      MetricsLogger.instance = new MetricsLogger();
    }
    return MetricsLogger.instance;
  }

  /**
   * Record a metric value
   */
  recordMetric(name: string, type: MetricType, value: number, tags?: Record<string, string>, unit?: string): void {
    const metric: MetricData = {
      name,
      type,
      value,
      timestamp: Date.now(),
      tags,
      unit
    };

    if (!this.metrics.has(name)) {
      this.metrics.set(name, []);
    }

    const metricArray = this.metrics.get(name)!;
    metricArray.push(metric);

    // Keep only recent metrics
    if (metricArray.length > this.maxMetricEntries) {
      metricArray.splice(0, metricArray.length - this.maxMetricEntries);
    }

    // Log critical metrics
    if (this.isCriticalMetric(name, value)) {
      this.log(LogLevel.WARN, `Critical metric detected: ${name} = ${value}${unit || ''}`, 'MetricsLogger', 'metric-alert', { metric, tags });
    }
  }

  /**
   * Log a message with structured data
   */
  log(level: LogLevel, message: string, component: string, operation?: string, metadata?: Record<string, any>, error?: Error, duration?: number): void {
    const logEntry: LogEntry = {
      level,
      message,
      timestamp: Date.now(),
      component,
      operation,
      metadata,
      error,
      duration
    };

    this.logBuffer.push(logEntry);

    // Immediate console output for critical errors
    if (level === LogLevel.CRITICAL || level === LogLevel.ERROR) {
      console.error(`[${level.toUpperCase()}] [${component}] ${message}`, metadata || '', error || '');
    } else if (level === LogLevel.WARN) {
      console.warn(`[${level.toUpperCase()}] [${component}] ${message}`, metadata || '');
    } else if (process.env.NODE_ENV === 'development') {
      console.log(`[${level.toUpperCase()}] [${component}] ${message}`, metadata || '');
    }
  }

  /**
   * Record performance metrics
   */
  recordPerformanceMetrics(metrics: Partial<PerformanceMetrics>): void {
    const timestamp = Date.now();
    const fullMetrics: PerformanceMetrics = {
      sandboxCreationTime: 0,
      codeExecutionTime: 0,
      connectionLatency: 0,
      memoryUsage: 0,
      cpuUsage: 0,
      activeConnections: 0,
      poolUtilization: 0,
      errorRate: 0,
      successRate: 0,
      throughput: 0,
      ...metrics
    };

    this.performanceHistory.push(fullMetrics);

    // Keep only recent history
    if (this.performanceHistory.length > this.maxPerformanceHistory) {
      this.performanceHistory.splice(0, this.performanceHistory.length - this.maxPerformanceHistory);
    }

    // Record individual metrics
    Object.entries(fullMetrics).forEach(([key, value]) => {
      this.recordMetric(`performance.${key}`, MetricType.GAUGE, value, { timestamp: timestamp.toString() });
    });
  }

  /**
   * Time an operation and log the duration
   */
  async timeOperation<T>(operation: () => Promise<T>, operationName: string, component: string): Promise<T> {
    const startTime = Date.now();
    const startMemory = process.memoryUsage();

    try {
      const result = await operation();
      const duration = Date.now() - startTime;
      const endMemory = process.memoryUsage();
      const memoryDelta = endMemory.heapUsed - startMemory.heapUsed;

      this.recordMetric(`operation.duration.${operationName}`, MetricType.TIMER, duration, { component }, 'ms');
      this.recordMetric(`operation.memory.${operationName}`, MetricType.GAUGE, memoryDelta, { component }, 'bytes');
      
      this.log(LogLevel.INFO, `Operation completed: ${operationName}`, component, operationName, {
        duration,
        memoryDelta,
        success: true
      }, undefined, duration);

      return result;
    } catch (error) {
      const duration = Date.now() - startTime;
      
      this.recordMetric(`operation.error.${operationName}`, MetricType.COUNTER, 1, { component });
      
      this.log(LogLevel.ERROR, `Operation failed: ${operationName}`, component, operationName, {
        duration,
        success: false
      }, error as Error, duration);

      throw error;
    }
  }

  /**
   * Get system health status
   */
  getSystemHealth(): SystemHealth {
    const now = Date.now();
    const memoryUsage = process.memoryUsage();
    const uptime = process.uptime() * 1000; // Convert to milliseconds

    // Calculate component health based on recent errors
    const recentLogs = this.logs.filter(log => now - log.timestamp < 300000); // Last 5 minutes
    const errorLogs = recentLogs.filter(log => log.level === LogLevel.ERROR || log.level === LogLevel.CRITICAL);
    const componentErrors = new Map<string, number>();

    errorLogs.forEach(log => {
      const count = componentErrors.get(log.component) || 0;
      componentErrors.set(log.component, count + 1);
    });

    const componentStatus: Record<string, boolean> = {};
    const components = ['SandboxManager', 'CircuitBreaker', 'HealthChecker', 'ErrorHandler', 'MetricsLogger'];
    
    components.forEach(component => {
      const errorCount = componentErrors.get(component) || 0;
      componentStatus[component] = errorCount < 5; // Healthy if less than 5 errors in 5 minutes
    });

    const healthyComponents = Object.values(componentStatus).filter(Boolean).length;
    const totalComponents = Object.keys(componentStatus).length;
    const healthPercentage = healthyComponents / totalComponents;

    let status: 'healthy' | 'degraded' | 'critical';
    if (healthPercentage >= 0.8) {
      status = 'healthy';
    } else if (healthPercentage >= 0.5) {
      status = 'degraded';
    } else {
      status = 'critical';
    }

    return {
      status,
      uptime,
      lastHealthCheck: now,
      componentStatus,
      resourceUsage: {
        memory: {
          used: memoryUsage.heapUsed,
          total: memoryUsage.heapTotal,
          percentage: (memoryUsage.heapUsed / memoryUsage.heapTotal) * 100
        },
        cpu: {
          percentage: process.cpuUsage().user / 1000000 // Convert microseconds to percentage approximation
        },
        disk: {
          used: 0, // Would need additional library to get disk usage
          total: 0,
          percentage: 0
        }
      }
    };
  }

  /**
   * Get metrics summary
   */
  getMetricsSummary(timeRange?: number): Record<string, any> {
    const now = Date.now();
    const cutoff = timeRange ? now - timeRange : 0;

    const summary: Record<string, any> = {};

    this.metrics.forEach((metricArray, name) => {
      const recentMetrics = metricArray.filter(m => m.timestamp >= cutoff);
      
      if (recentMetrics.length > 0) {
        const values = recentMetrics.map(m => m.value);
        const latest = recentMetrics[recentMetrics.length - 1];
        
        summary[name] = {
          latest: latest.value,
          count: recentMetrics.length,
          min: Math.min(...values),
          max: Math.max(...values),
          avg: values.reduce((a, b) => a + b, 0) / values.length,
          unit: latest.unit,
          tags: latest.tags
        };
      }
    });

    return summary;
  }

  /**
   * Get recent logs
   */
  getRecentLogs(count: number = 100, level?: LogLevel): LogEntry[] {
    let filteredLogs = this.logs;
    
    if (level) {
      filteredLogs = this.logs.filter(log => log.level === level);
    }

    return filteredLogs.slice(-count);
  }

  /**
   * Get performance trends
   */
  getPerformanceTrends(): PerformanceMetrics[] {
    return [...this.performanceHistory];
  }

  /**
   * Export metrics for external monitoring systems
   */
  exportMetrics(format: 'json' | 'prometheus' = 'json'): string {
    if (format === 'prometheus') {
      return this.exportPrometheusFormat();
    }

    return JSON.stringify({
      timestamp: Date.now(),
      metrics: this.getMetricsSummary(),
      systemHealth: this.getSystemHealth(),
      performanceHistory: this.performanceHistory.slice(-10) // Last 10 entries
    }, null, 2);
  }

  /**
   * Clear old data to prevent memory leaks
   */
  cleanup(): void {
    const now = Date.now();
    const maxAge = 24 * 60 * 60 * 1000; // 24 hours

    // Clean old logs
    this.logs = this.logs.filter(log => now - log.timestamp < maxAge);

    // Clean old metrics
    this.metrics.forEach((metricArray, name) => {
      const recentMetrics = metricArray.filter(m => now - m.timestamp < maxAge);
      this.metrics.set(name, recentMetrics);
    });

    this.log(LogLevel.INFO, 'Metrics cleanup completed', 'MetricsLogger', 'cleanup');
  }

  /**
   * Start periodic metrics collection
   */
  private startPeriodicCollection(): void {
    this.metricsCollectionInterval = setInterval(() => {
      try {
        const memoryUsage = process.memoryUsage();
        const cpuUsage = process.cpuUsage();

        this.recordMetric('system.memory.heap_used', MetricType.GAUGE, memoryUsage.heapUsed, {}, 'bytes');
        this.recordMetric('system.memory.heap_total', MetricType.GAUGE, memoryUsage.heapTotal, {}, 'bytes');
        this.recordMetric('system.memory.rss', MetricType.GAUGE, memoryUsage.rss, {}, 'bytes');
        this.recordMetric('system.cpu.user', MetricType.GAUGE, cpuUsage.user, {}, 'microseconds');
        this.recordMetric('system.cpu.system', MetricType.GAUGE, cpuUsage.system, {}, 'microseconds');
        this.recordMetric('system.uptime', MetricType.GAUGE, process.uptime(), {}, 'seconds');

        // Cleanup old data periodically
        if (Math.random() < 0.1) { // 10% chance each interval
          this.cleanup();
        }
      } catch (error) {
        console.error('Error in periodic metrics collection:', error);
      }
    }, 30000); // Every 30 seconds
  }

  /**
   * Start log buffer flushing
   */
  private startLogFlushing(): void {
    this.flushInterval = setInterval(() => {
      if (this.logBuffer.length > 0) {
        this.logs.push(...this.logBuffer);
        this.logBuffer = [];

        // Keep only recent logs
        if (this.logs.length > this.maxLogEntries) {
          this.logs.splice(0, this.logs.length - this.maxLogEntries);
        }
      }
    }, 5000); // Every 5 seconds
  }

  /**
   * Check if a metric value is critical
   */
  private isCriticalMetric(name: string, value: number): boolean {
    const criticalThresholds: Record<string, number> = {
      'system.memory.heap_used': 500 * 1024 * 1024, // 500MB
      'operation.duration.sandbox_creation': 30000, // 30 seconds
      'operation.duration.code_execution': 15000, // 15 seconds
      'performance.errorRate': 0.1, // 10% error rate
      'performance.memoryUsage': 80, // 80% memory usage
      'performance.cpuUsage': 90 // 90% CPU usage
    };

    const threshold = criticalThresholds[name];
    return threshold !== undefined && value > threshold;
  }

  /**
   * Export metrics in Prometheus format
   */
  private exportPrometheusFormat(): string {
    const lines: string[] = [];
    
    this.metrics.forEach((metricArray, name) => {
      if (metricArray.length > 0) {
        const latest = metricArray[metricArray.length - 1];
        const sanitizedName = name.replace(/[^a-zA-Z0-9_]/g, '_');
        
        let tagsStr = '';
        if (latest.tags && Object.keys(latest.tags).length > 0) {
          const tagPairs = Object.entries(latest.tags).map(([k, v]) => `${k}="${v}"`);
          tagsStr = `{${tagPairs.join(',')}}`;
        }
        
        lines.push(`# TYPE ${sanitizedName} ${latest.type}`);
        lines.push(`${sanitizedName}${tagsStr} ${latest.value} ${latest.timestamp}`);
      }
    });

    return lines.join('\n');
  }

  /**
   * Shutdown and cleanup
   */
  shutdown(): void {
    if (this.flushInterval) {
      clearInterval(this.flushInterval);
      this.flushInterval = null;
    }

    if (this.metricsCollectionInterval) {
      clearInterval(this.metricsCollectionInterval);
      this.metricsCollectionInterval = null;
    }

    // Final flush
    if (this.logBuffer.length > 0) {
      this.logs.push(...this.logBuffer);
      this.logBuffer = [];
    }

    this.log(LogLevel.INFO, 'MetricsLogger shutdown completed', 'MetricsLogger', 'shutdown');
  }
}

// Singleton instance
export const metricsLogger = MetricsLogger.getInstance();

// Graceful shutdown handling
process.on('SIGTERM', () => {
  metricsLogger.shutdown();
});

process.on('SIGINT', () => {
  metricsLogger.shutdown();
});