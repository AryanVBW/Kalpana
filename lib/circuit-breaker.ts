/**
 * Circuit Breaker Pattern Implementation for E2B Sandbox Operations
 * Prevents cascade failures and provides graceful degradation
 */

export enum CircuitState {
  CLOSED = 'CLOSED',     // Normal operation
  OPEN = 'OPEN',         // Circuit is open, failing fast
  HALF_OPEN = 'HALF_OPEN' // Testing if service has recovered
}

export interface CircuitBreakerConfig {
  failureThreshold: number;     // Number of failures before opening
  recoveryTimeout: number;      // Time to wait before trying again (ms)
  monitoringPeriod: number;     // Time window for failure counting (ms)
  successThreshold: number;     // Successes needed to close from half-open
  maxConcurrentCalls: number;   // Max concurrent operations
}

export interface CircuitBreakerMetrics {
  state: CircuitState;
  failureCount: number;
  successCount: number;
  lastFailureTime: number;
  lastSuccessTime: number;
  totalCalls: number;
  rejectedCalls: number;
  averageResponseTime: number;
  concurrentCalls: number;
}

export class CircuitBreaker {
  private state: CircuitState = CircuitState.CLOSED;
  private failureCount: number = 0;
  private successCount: number = 0;
  private lastFailureTime: number = 0;
  private lastSuccessTime: number = 0;
  private totalCalls: number = 0;
  private rejectedCalls: number = 0;
  private concurrentCalls: number = 0;
  private responseTimes: number[] = [];
  private stateChangeListeners: Array<(state: CircuitState, metrics: CircuitBreakerMetrics) => void> = [];

  private readonly config: CircuitBreakerConfig;

  constructor(config: Partial<CircuitBreakerConfig> = {}) {
    this.config = {
      failureThreshold: 5,
      recoveryTimeout: 60000, // 1 minute
      monitoringPeriod: 300000, // 5 minutes
      successThreshold: 3,
      maxConcurrentCalls: 10,
      ...config
    };
  }

  /**
   * Execute an operation through the circuit breaker
   */
  async execute<T>(
    operation: () => Promise<T>,
    fallback?: () => Promise<T> | T,
    operationName?: string
  ): Promise<T> {
    // Check if we should reject the call
    if (this.shouldRejectCall()) {
      this.rejectedCalls++;
      const error = new Error(`Circuit breaker is ${this.state}. Operation rejected: ${operationName || 'unknown'}`);
      (error as any).circuitBreakerRejection = true;
      
      if (fallback) {
        console.log(`[CircuitBreaker] Using fallback for ${operationName || 'operation'}`);
        return await Promise.resolve(fallback());
      }
      
      throw error;
    }

    this.concurrentCalls++;
    this.totalCalls++;
    const startTime = Date.now();

    try {
      const result = await operation();
      const responseTime = Date.now() - startTime;
      
      this.onSuccess(responseTime, operationName);
      return result;
    } catch (error) {
      this.onFailure(error, operationName);
      
      if (fallback) {
        console.log(`[CircuitBreaker] Operation failed, using fallback for ${operationName || 'operation'}`);
        return await Promise.resolve(fallback());
      }
      
      throw error;
    } finally {
      this.concurrentCalls--;
    }
  }

  /**
   * Check if the call should be rejected
   */
  private shouldRejectCall(): boolean {
    // Check concurrent call limit
    if (this.concurrentCalls >= this.config.maxConcurrentCalls) {
      return true;
    }

    const now = Date.now();

    switch (this.state) {
      case CircuitState.CLOSED:
        return false;
      
      case CircuitState.OPEN:
        // Check if recovery timeout has passed
        if (now - this.lastFailureTime >= this.config.recoveryTimeout) {
          this.setState(CircuitState.HALF_OPEN);
          this.successCount = 0; // Reset success count for half-open state
          return false;
        }
        return true;
      
      case CircuitState.HALF_OPEN:
        return false;
      
      default:
        return false;
    }
  }

  /**
   * Handle successful operation
   */
  private onSuccess(responseTime: number, operationName?: string): void {
    this.lastSuccessTime = Date.now();
    this.responseTimes.push(responseTime);
    
    // Keep only last 100 response times
    if (this.responseTimes.length > 100) {
      this.responseTimes.shift();
    }

    switch (this.state) {
      case CircuitState.HALF_OPEN:
        this.successCount++;
        if (this.successCount >= this.config.successThreshold) {
          this.setState(CircuitState.CLOSED);
          this.failureCount = 0;
          console.log(`[CircuitBreaker] Circuit closed after ${this.successCount} successful operations`);
        }
        break;
      
      case CircuitState.CLOSED:
        // Reset failure count on success in closed state
        this.failureCount = Math.max(0, this.failureCount - 1);
        break;
    }
  }

  /**
   * Handle failed operation
   */
  private onFailure(error: any, operationName?: string): void {
    this.lastFailureTime = Date.now();
    this.failureCount++;

    console.error(`[CircuitBreaker] Operation failed: ${operationName || 'unknown'}`, {
      error: error.message,
      failureCount: this.failureCount,
      state: this.state
    });

    switch (this.state) {
      case CircuitState.CLOSED:
        if (this.failureCount >= this.config.failureThreshold) {
          this.setState(CircuitState.OPEN);
          console.warn(`[CircuitBreaker] Circuit opened after ${this.failureCount} failures`);
        }
        break;
      
      case CircuitState.HALF_OPEN:
        this.setState(CircuitState.OPEN);
        console.warn(`[CircuitBreaker] Circuit reopened due to failure in half-open state`);
        break;
    }
  }

  /**
   * Set circuit breaker state and notify listeners
   */
  private setState(newState: CircuitState): void {
    const oldState = this.state;
    this.state = newState;
    
    if (oldState !== newState) {
      const metrics = this.getMetrics();
      this.stateChangeListeners.forEach(listener => {
        try {
          listener(newState, metrics);
        } catch (error) {
          console.error('[CircuitBreaker] Error in state change listener:', error);
        }
      });
    }
  }

  /**
   * Add a state change listener
   */
  onStateChange(listener: (state: CircuitState, metrics: CircuitBreakerMetrics) => void): void {
    this.stateChangeListeners.push(listener);
  }

  /**
   * Remove a state change listener
   */
  removeStateChangeListener(listener: (state: CircuitState, metrics: CircuitBreakerMetrics) => void): void {
    const index = this.stateChangeListeners.indexOf(listener);
    if (index > -1) {
      this.stateChangeListeners.splice(index, 1);
    }
  }

  /**
   * Get current metrics
   */
  getMetrics(): CircuitBreakerMetrics {
    const averageResponseTime = this.responseTimes.length > 0
      ? this.responseTimes.reduce((sum, time) => sum + time, 0) / this.responseTimes.length
      : 0;

    return {
      state: this.state,
      failureCount: this.failureCount,
      successCount: this.successCount,
      lastFailureTime: this.lastFailureTime,
      lastSuccessTime: this.lastSuccessTime,
      totalCalls: this.totalCalls,
      rejectedCalls: this.rejectedCalls,
      averageResponseTime,
      concurrentCalls: this.concurrentCalls
    };
  }

  /**
   * Reset the circuit breaker to closed state
   */
  reset(): void {
    this.setState(CircuitState.CLOSED);
    this.failureCount = 0;
    this.successCount = 0;
    this.totalCalls = 0;
    this.rejectedCalls = 0;
    this.responseTimes = [];
    console.log('[CircuitBreaker] Circuit breaker reset to closed state');
  }

  /**
   * Force the circuit breaker to open state
   */
  forceOpen(): void {
    this.setState(CircuitState.OPEN);
    this.lastFailureTime = Date.now();
    console.log('[CircuitBreaker] Circuit breaker forced to open state');
  }

  /**
   * Force the circuit breaker to closed state
   */
  forceClosed(): void {
    this.setState(CircuitState.CLOSED);
    this.failureCount = 0;
    console.log('[CircuitBreaker] Circuit breaker forced to closed state');
  }

  /**
   * Get current state
   */
  getState(): CircuitState {
    return this.state;
  }

  /**
   * Check if circuit breaker is healthy
   */
  isHealthy(): boolean {
    return this.state === CircuitState.CLOSED || this.state === CircuitState.HALF_OPEN;
  }
}

/**
 * Circuit breaker instances for different operations
 */
export class CircuitBreakerManager {
  private static breakers: Map<string, CircuitBreaker> = new Map();

  /**
   * Get or create a circuit breaker for a specific operation
   */
  static getBreaker(name: string, config?: Partial<CircuitBreakerConfig>): CircuitBreaker {
    if (!this.breakers.has(name)) {
      const breaker = new CircuitBreaker(config);
      this.breakers.set(name, breaker);
      
      // Log state changes
      breaker.onStateChange((state, metrics) => {
        console.log(`[CircuitBreakerManager] ${name} state changed to ${state}`, {
          failureCount: metrics.failureCount,
          totalCalls: metrics.totalCalls,
          rejectedCalls: metrics.rejectedCalls
        });
      });
    }
    return this.breakers.get(name)!;
  }

  /**
   * Get all circuit breakers
   */
  static getAllBreakers(): Map<string, CircuitBreaker> {
    return new Map(this.breakers);
  }

  /**
   * Get metrics for all circuit breakers
   */
  static getAllMetrics(): Record<string, CircuitBreakerMetrics> {
    const metrics: Record<string, CircuitBreakerMetrics> = {};
    for (const [name, breaker] of this.breakers) {
      metrics[name] = breaker.getMetrics();
    }
    return metrics;
  }

  /**
   * Reset all circuit breakers
   */
  static resetAll(): void {
    for (const breaker of this.breakers.values()) {
      breaker.reset();
    }
    console.log('[CircuitBreakerManager] All circuit breakers reset');
  }

  /**
   * Check if all circuit breakers are healthy
   */
  static areAllHealthy(): boolean {
    for (const breaker of this.breakers.values()) {
      if (!breaker.isHealthy()) {
        return false;
      }
    }
    return true;
  }
}