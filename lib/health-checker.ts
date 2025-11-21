export interface HealthCheckResult {
  status: 'healthy' | 'degraded' | 'unhealthy';
  component: string;
  timestamp: number;
  responseTime?: number;
  error?: string;
  details?: Record<string, any>;
}

export interface SystemHealth {
  overall: 'healthy' | 'degraded' | 'unhealthy';
  components: HealthCheckResult[];
  timestamp: number;
  uptime: number;
}

export interface HealthCheckConfig {
  timeout: number;
  retries: number;
  interval: number;
  enabled: boolean;
}

export class HealthChecker {
  private static instance: HealthChecker;
  private healthHistory: Map<string, HealthCheckResult[]> = new Map();
  private healthCheckInterval: NodeJS.Timeout | null = null;
  private startTime: number = Date.now();
  private listeners: ((health: SystemHealth) => void)[] = [];
  
  private readonly config: Record<string, HealthCheckConfig> = {
    sandbox: {
      timeout: 5000,
      retries: 2,
      interval: 30000, // 30 seconds
      enabled: true
    },
    database: {
      timeout: 3000,
      retries: 1,
      interval: 60000, // 1 minute
      enabled: true
    },
    memory: {
      timeout: 1000,
      retries: 0,
      interval: 15000, // 15 seconds
      enabled: true
    },
    circuitBreaker: {
      timeout: 1000,
      retries: 0,
      interval: 20000, // 20 seconds
      enabled: true
    }
  };

  static getInstance(): HealthChecker {
    if (!HealthChecker.instance) {
      HealthChecker.instance = new HealthChecker();
    }
    return HealthChecker.instance;
  }

  /**
   * Start continuous health monitoring
   */
  startMonitoring(): void {
    if (this.healthCheckInterval) {
      console.log('[HealthChecker] Monitoring already started');
      return;
    }

    console.log('[HealthChecker] Starting health monitoring...');
    
    // Run initial health check
    this.performHealthCheck();
    
    // Schedule periodic health checks
    this.healthCheckInterval = setInterval(() => {
      this.performHealthCheck();
    }, Math.min(...Object.values(this.config).map(c => c.interval)));
  }

  /**
   * Stop health monitoring
   */
  stopMonitoring(): void {
    if (this.healthCheckInterval) {
      clearInterval(this.healthCheckInterval);
      this.healthCheckInterval = null;
      console.log('[HealthChecker] Health monitoring stopped');
    }
  }

  /**
   * Perform comprehensive health check
   */
  async performHealthCheck(): Promise<SystemHealth> {
    const startTime = Date.now();
    const results: HealthCheckResult[] = [];

    // Run all health checks in parallel
    const checks = [
      this.checkSandboxHealth(),
      this.checkMemoryHealth(),
      this.checkCircuitBreakerHealth()
    ];

    const checkResults = await Promise.allSettled(checks);
    
    checkResults.forEach((result, index) => {
      if (result.status === 'fulfilled') {
        results.push(result.value);
      } else {
        const componentNames = ['sandbox', 'memory', 'circuitBreaker'];
        results.push({
          status: 'unhealthy',
          component: componentNames[index],
          timestamp: Date.now(),
          error: result.reason?.message || 'Health check failed'
        });
      }
    });

    // Store health history
    results.forEach(result => {
      if (!this.healthHistory.has(result.component)) {
        this.healthHistory.set(result.component, []);
      }
      const history = this.healthHistory.get(result.component)!;
      history.push(result);
      
      // Keep only last 100 entries
      if (history.length > 100) {
        history.shift();
      }
    });

    // Determine overall health
    const overall = this.calculateOverallHealth(results);
    
    const systemHealth: SystemHealth = {
      overall,
      components: results,
      timestamp: Date.now(),
      uptime: Date.now() - this.startTime
    };

    // Notify listeners
    this.listeners.forEach(listener => {
      try {
        listener(systemHealth);
      } catch (error) {
        console.error('[HealthChecker] Error notifying listener:', error);
      }
    });

    console.log(`[HealthChecker] Health check completed in ${Date.now() - startTime}ms - Overall: ${overall}`);
    return systemHealth;
  }

  /**
   * Check sandbox health
   */
  private async checkSandboxHealth(): Promise<HealthCheckResult> {
    const startTime = Date.now();
    
    try {
      // Check if sandbox exists and is responsive
      if (!global.activeSandbox) {
        return {
          status: 'unhealthy',
          component: 'sandbox',
          timestamp: Date.now(),
          error: 'No active sandbox found'
        };
      }

      // Try a simple operation to test responsiveness
      const testCode = 'print("health_check_ok")';
      const result = await Promise.race([
        global.activeSandbox.runCode(testCode),
        new Promise((_, reject) => 
          setTimeout(() => reject(new Error('Health check timeout')), this.config.sandbox.timeout)
        )
      ]);

      const responseTime = Date.now() - startTime;
      
      if (result && result.stdout && result.stdout.includes('health_check_ok')) {
        return {
          status: responseTime > 3000 ? 'degraded' : 'healthy',
          component: 'sandbox',
          timestamp: Date.now(),
          responseTime,
          details: {
            sandboxId: global.sandboxData?.id || 'unknown',
            lastActivity: global.sandboxData?.lastActivity
          }
        };
      } else {
        return {
          status: 'degraded',
          component: 'sandbox',
          timestamp: Date.now(),
          responseTime,
          error: 'Sandbox not responding correctly'
        };
      }
    } catch (error: any) {
      return {
        status: 'unhealthy',
        component: 'sandbox',
        timestamp: Date.now(),
        responseTime: Date.now() - startTime,
        error: error.message
      };
    }
  }

  /**
   * Check memory health
   */
  private async checkMemoryHealth(): Promise<HealthCheckResult> {
    try {
      const memUsage = process.memoryUsage();
      const totalMem = memUsage.heapTotal;
      const usedMem = memUsage.heapUsed;
      const memoryUsagePercent = (usedMem / totalMem) * 100;

      let status: 'healthy' | 'degraded' | 'unhealthy' = 'healthy';
      let error: string | undefined;

      if (memoryUsagePercent > 90) {
        status = 'unhealthy';
        error = `Critical memory usage: ${memoryUsagePercent.toFixed(1)}%`;
      } else if (memoryUsagePercent > 75) {
        status = 'degraded';
        error = `High memory usage: ${memoryUsagePercent.toFixed(1)}%`;
      }

      return {
        status,
        component: 'memory',
        timestamp: Date.now(),
        error,
        details: {
          heapUsed: Math.round(usedMem / 1024 / 1024), // MB
          heapTotal: Math.round(totalMem / 1024 / 1024), // MB
          usagePercent: Math.round(memoryUsagePercent),
          external: Math.round(memUsage.external / 1024 / 1024), // MB
          rss: Math.round(memUsage.rss / 1024 / 1024) // MB
        }
      };
    } catch (error: any) {
      return {
        status: 'unhealthy',
        component: 'memory',
        timestamp: Date.now(),
        error: error.message
      };
    }
  }

  /**
   * Check circuit breaker health
   */
  private async checkCircuitBreakerHealth(): Promise<HealthCheckResult> {
    try {
      const { CircuitBreakerManager } = await import('./circuit-breaker');
      const metrics = CircuitBreakerManager.getAllMetrics();
      
      let status: 'healthy' | 'degraded' | 'unhealthy' = 'healthy';
      let error: string | undefined;
      
      const openBreakers = Object.entries(metrics).filter(
        ([_, metric]) => (metric as any).state === 'OPEN'
      );
      
      if (openBreakers.length > 2) {
        status = 'unhealthy';
        error = `Multiple circuit breakers open: ${openBreakers.map(([name]) => name).join(', ')}`;
      } else if (openBreakers.length > 0) {
        status = 'degraded';
        error = `Circuit breakers open: ${openBreakers.map(([name]) => name).join(', ')}`;
      }

      return {
        status,
        component: 'circuitBreaker',
        timestamp: Date.now(),
        error,
        details: {
          totalBreakers: Object.keys(metrics).length,
          openBreakers: openBreakers.length,
          breakerStates: Object.fromEntries(
            Object.entries(metrics).map(([name, metric]) => [name, (metric as any).state])
          )
        }
      };
    } catch (error: any) {
      return {
        status: 'unhealthy',
        component: 'circuitBreaker',
        timestamp: Date.now(),
        error: error.message
      };
    }
  }

  /**
   * Calculate overall system health
   */
  private calculateOverallHealth(results: HealthCheckResult[]): 'healthy' | 'degraded' | 'unhealthy' {
    const unhealthyCount = results.filter(r => r.status === 'unhealthy').length;
    const degradedCount = results.filter(r => r.status === 'degraded').length;
    
    if (unhealthyCount > 0) {
      return 'unhealthy';
    }
    
    if (degradedCount > 1) {
      return 'degraded';
    }
    
    if (degradedCount > 0) {
      return 'degraded';
    }
    
    return 'healthy';
  }

  /**
   * Get health history for a component
   */
  getHealthHistory(component: string, limit: number = 50): HealthCheckResult[] {
    const history = this.healthHistory.get(component) || [];
    return history.slice(-limit);
  }

  /**
   * Get current system health
   */
  async getCurrentHealth(): Promise<SystemHealth> {
    return await this.performHealthCheck();
  }

  /**
   * Add health change listener
   */
  addListener(listener: (health: SystemHealth) => void): void {
    this.listeners.push(listener);
  }

  /**
   * Remove health change listener
   */
  removeListener(listener: (health: SystemHealth) => void): void {
    const index = this.listeners.indexOf(listener);
    if (index > -1) {
      this.listeners.splice(index, 1);
    }
  }

  /**
   * Trigger auto-recovery for unhealthy components
   */
  async triggerAutoRecovery(component: string): Promise<boolean> {
    console.log(`[HealthChecker] Triggering auto-recovery for ${component}...`);
    
    try {
      switch (component) {
        case 'sandbox':
          return await this.recoverSandbox();
        case 'memory':
          return await this.recoverMemory();
        case 'circuitBreaker':
          return await this.recoverCircuitBreakers();
        default:
          console.warn(`[HealthChecker] No recovery strategy for component: ${component}`);
          return false;
      }
    } catch (error: any) {
      console.error(`[HealthChecker] Auto-recovery failed for ${component}:`, error);
      return false;
    }
  }

  /**
   * Recover sandbox
   */
  private async recoverSandbox(): Promise<boolean> {
    try {
      const { SandboxManager } = await import('./sandbox-manager');
      
      // Kill existing sandbox
      if (global.activeSandbox) {
        try {
          await global.activeSandbox.kill();
        } catch (error) {
          console.warn('[HealthChecker] Error killing sandbox during recovery:', error);
        }
        global.activeSandbox = null;
        global.sandboxData = null;
      }
      
      // Create new sandbox connection
      const result = await SandboxManager.ensureSandboxConnection();
      
      if (result.success && result.sandbox) {
        console.log('[HealthChecker] Sandbox recovery successful');
        return true;
      } else {
        console.error('[HealthChecker] Sandbox recovery failed:', result.error);
        return false;
      }
    } catch (error: any) {
      console.error('[HealthChecker] Sandbox recovery error:', error);
      return false;
    }
  }

  /**
   * Recover memory
   */
  private async recoverMemory(): Promise<boolean> {
    try {
      // Force garbage collection if available
      if ((global as any).gc) {
        (global as any).gc();
        console.log('[HealthChecker] Forced garbage collection');
      }
      
      // Clear caches
      this.clearCaches();
      
      console.log('[HealthChecker] Memory recovery completed');
      return true;
    } catch (error: any) {
      console.error('[HealthChecker] Memory recovery error:', error);
      return false;
    }
  }

  /**
   * Recover circuit breakers
   */
  private async recoverCircuitBreakers(): Promise<boolean> {
    try {
      const { CircuitBreakerManager } = await import('./circuit-breaker');
      
      // Reset all circuit breakers
      const metrics = CircuitBreakerManager.getAllMetrics();
      const openBreakers = Object.entries(metrics)
        .filter(([_, metric]) => (metric as any).state === 'OPEN')
        .map(([name]) => name);
      
      for (const breakerName of openBreakers) {
        const breaker = CircuitBreakerManager.getBreaker(breakerName);
        breaker.reset();
        console.log(`[HealthChecker] Reset circuit breaker: ${breakerName}`);
      }
      
      console.log('[HealthChecker] Circuit breaker recovery completed');
      return true;
    } catch (error: any) {
      console.error('[HealthChecker] Circuit breaker recovery error:', error);
      return false;
    }
  }

  /**
   * Clear various caches to free memory
   */
  private clearCaches(): void {
    // Clear health history (keep only recent entries)
    for (const [component, history] of this.healthHistory.entries()) {
      if (history.length > 20) {
        this.healthHistory.set(component, history.slice(-20));
      }
    }
    
    // Clear sandbox files cache
    if ((global as any).sandboxFiles && (global as any).sandboxFiles.length > 100) {
      (global as any).sandboxFiles = (global as any).sandboxFiles.slice(-50);
      console.log('[HealthChecker] Cleared sandbox files cache');
    }
  }
}

// Export singleton instance
export const healthChecker = HealthChecker.getInstance();