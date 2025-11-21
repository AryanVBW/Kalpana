interface ConnectionAlert {
  id: string;
  type: 'warning' | 'error' | 'info';
  message: string;
  timestamp: number;
  sandboxId?: string;
  resolved: boolean;
}

interface MonitoringMetrics {
  connectionAttempts: number;
  successfulConnections: number;
  failedConnections: number;
  averageResponseTime: number;
  poolUtilization: number;
  unhealthySandboxes: number;
  lastHealthCheck: number;
}

interface MonitoringConfig {
  healthCheckInterval: number;
  alertThresholds: {
    failureRate: number; // percentage
    responseTime: number; // milliseconds
    poolUtilization: number; // percentage
  };
  maxAlerts: number;
  alertRetentionTime: number; // milliseconds
}

export class ConnectionMonitor {
  private static instance: ConnectionMonitor;
  private alerts: ConnectionAlert[] = [];
  private metrics: MonitoringMetrics = {
    connectionAttempts: 0,
    successfulConnections: 0,
    failedConnections: 0,
    averageResponseTime: 0,
    poolUtilization: 0,
    unhealthySandboxes: 0,
    lastHealthCheck: 0
  };
  private responseTimes: number[] = [];
  private monitoringInterval: NodeJS.Timeout | null = null;
  private alertCleanupInterval: NodeJS.Timeout | null = null;

  private readonly config: MonitoringConfig = {
    healthCheckInterval: 30000, // 30 seconds
    alertThresholds: {
      failureRate: 20, // 20% failure rate
      responseTime: 5000, // 5 seconds
      poolUtilization: 90 // 90% pool utilization
    },
    maxAlerts: 100,
    alertRetentionTime: 24 * 60 * 60 * 1000 // 24 hours
  };

  private constructor() {}

  static getInstance(): ConnectionMonitor {
    if (!ConnectionMonitor.instance) {
      ConnectionMonitor.instance = new ConnectionMonitor();
    }
    return ConnectionMonitor.instance;
  }

  /**
   * Starts the connection monitoring service
   */
  startMonitoring(): void {
    if (this.monitoringInterval) {
      console.log('[ConnectionMonitor] Monitoring already started');
      return;
    }

    console.log('[ConnectionMonitor] Starting connection monitoring...');
    
    // Start health check monitoring
    this.monitoringInterval = setInterval(() => {
      this.performHealthMonitoring();
    }, this.config.healthCheckInterval);

    // Start alert cleanup
    this.alertCleanupInterval = setInterval(() => {
      this.cleanupOldAlerts();
    }, 60000); // Clean up every minute

    this.addAlert('info', 'Connection monitoring started');
  }

  /**
   * Stops the connection monitoring service
   */
  stopMonitoring(): void {
    if (this.monitoringInterval) {
      clearInterval(this.monitoringInterval);
      this.monitoringInterval = null;
    }

    if (this.alertCleanupInterval) {
      clearInterval(this.alertCleanupInterval);
      this.alertCleanupInterval = null;
    }

    console.log('[ConnectionMonitor] Connection monitoring stopped');
    this.addAlert('info', 'Connection monitoring stopped');
  }

  /**
   * Records a connection attempt
   */
  recordConnectionAttempt(success: boolean, responseTime?: number, sandboxId?: string): void {
    this.metrics.connectionAttempts++;
    
    if (success) {
      this.metrics.successfulConnections++;
      if (responseTime !== undefined) {
        this.responseTimes.push(responseTime);
        // Keep only last 100 response times for average calculation
        if (this.responseTimes.length > 100) {
          this.responseTimes.shift();
        }
        this.updateAverageResponseTime();
        
        // Check response time threshold
        if (responseTime > this.config.alertThresholds.responseTime) {
          this.addAlert('warning', 
            `Slow connection response: ${responseTime}ms (threshold: ${this.config.alertThresholds.responseTime}ms)`,
            sandboxId
          );
        }
      }
    } else {
      this.metrics.failedConnections++;
      this.addAlert('error', 'Connection attempt failed', sandboxId);
    }

    // Check failure rate
    this.checkFailureRate();
  }

  /**
   * Updates pool utilization metrics
   */
  updatePoolMetrics(poolSize: number, maxPoolSize: number, unhealthyCount: number): void {
    this.metrics.poolUtilization = maxPoolSize > 0 ? (poolSize / maxPoolSize) * 100 : 0;
    this.metrics.unhealthySandboxes = unhealthyCount;

    // Check pool utilization threshold
    if (this.metrics.poolUtilization > this.config.alertThresholds.poolUtilization) {
      this.addAlert('warning', 
        `High pool utilization: ${this.metrics.poolUtilization.toFixed(1)}% (threshold: ${this.config.alertThresholds.poolUtilization}%)`
      );
    }

    // Alert on unhealthy sandboxes
    if (unhealthyCount > 0) {
      this.addAlert('warning', `${unhealthyCount} unhealthy sandbox(es) detected`);
    }
  }

  /**
   * Gets current monitoring status
   */
  getMonitoringStatus(): {
    isActive: boolean;
    metrics: MonitoringMetrics;
    recentAlerts: ConnectionAlert[];
    config: MonitoringConfig;
  } {
    return {
      isActive: !!this.monitoringInterval,
      metrics: { ...this.metrics },
      recentAlerts: this.alerts.slice(-10), // Last 10 alerts
      config: { ...this.config }
    };
  }

  /**
   * Gets all active alerts
   */
  getActiveAlerts(): ConnectionAlert[] {
    return this.alerts.filter(alert => !alert.resolved);
  }

  /**
   * Resolves an alert by ID
   */
  resolveAlert(alertId: string): boolean {
    const alert = this.alerts.find(a => a.id === alertId);
    if (alert) {
      alert.resolved = true;
      console.log(`[ConnectionMonitor] Alert ${alertId} resolved`);
      return true;
    }
    return false;
  }

  /**
   * Clears all alerts
   */
  clearAllAlerts(): void {
    this.alerts = [];
    console.log('[ConnectionMonitor] All alerts cleared');
  }

  /**
   * Resets all metrics
   */
  resetMetrics(): void {
    this.metrics = {
      connectionAttempts: 0,
      successfulConnections: 0,
      failedConnections: 0,
      averageResponseTime: 0,
      poolUtilization: 0,
      unhealthySandboxes: 0,
      lastHealthCheck: 0
    };
    this.responseTimes = [];
    console.log('[ConnectionMonitor] Metrics reset');
  }

  private async performHealthMonitoring(): Promise<void> {
    try {
      // Import SandboxManager dynamically to avoid circular dependency
      const { SandboxManager } = await import('./sandbox-manager');
      
      const poolStats = SandboxManager.getPoolStats();
      const lifecycleInfo = SandboxManager.getLifecycleInfo();
      
      // Update pool metrics
      const unhealthyCount = lifecycleInfo.poolInfo.entries.filter(e => !e.isHealthy).length;
      this.updatePoolMetrics(poolStats.poolSize, poolStats.maxPoolSize, unhealthyCount);
      
      // Update last health check time
      this.metrics.lastHealthCheck = Date.now();
      
      console.log(`[ConnectionMonitor] Health check completed - Pool: ${poolStats.poolSize}/${poolStats.maxPoolSize}, Unhealthy: ${unhealthyCount}`);
    } catch (error) {
      console.error('[ConnectionMonitor] Health monitoring error:', error);
      this.addAlert('error', `Health monitoring failed: ${error}`);
    }
  }

  private addAlert(type: ConnectionAlert['type'], message: string, sandboxId?: string): void {
    const alert: ConnectionAlert = {
      id: `alert_${Date.now()}_${Math.random().toString(36).substr(2, 9)}`,
      type,
      message,
      timestamp: Date.now(),
      sandboxId,
      resolved: false
    };

    this.alerts.push(alert);
    
    // Limit alerts to maxAlerts
    if (this.alerts.length > this.config.maxAlerts) {
      this.alerts.shift();
    }

    console.log(`[ConnectionMonitor] ${type.toUpperCase()}: ${message}`);
  }

  private checkFailureRate(): void {
    if (this.metrics.connectionAttempts >= 10) { // Only check after at least 10 attempts
      const failureRate = (this.metrics.failedConnections / this.metrics.connectionAttempts) * 100;
      if (failureRate > this.config.alertThresholds.failureRate) {
        this.addAlert('error', 
          `High failure rate: ${failureRate.toFixed(1)}% (threshold: ${this.config.alertThresholds.failureRate}%)`
        );
      }
    }
  }

  private updateAverageResponseTime(): void {
    if (this.responseTimes.length > 0) {
      const sum = this.responseTimes.reduce((a, b) => a + b, 0);
      this.metrics.averageResponseTime = sum / this.responseTimes.length;
    }
  }

  private cleanupOldAlerts(): void {
    const cutoffTime = Date.now() - this.config.alertRetentionTime;
    const initialCount = this.alerts.length;
    this.alerts = this.alerts.filter(alert => alert.timestamp > cutoffTime);
    
    if (this.alerts.length < initialCount) {
      console.log(`[ConnectionMonitor] Cleaned up ${initialCount - this.alerts.length} old alerts`);
    }
  }
}

// Export singleton instance
export const connectionMonitor = ConnectionMonitor.getInstance();