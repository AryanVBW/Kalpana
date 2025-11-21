import { Sandbox } from '@e2b/code-interpreter';
import { appConfig } from '@/config/app.config';
import { connectionMonitor } from './connection-monitor';
import { CircuitBreakerManager, CircuitState } from './circuit-breaker';
import { healthChecker } from './health-checker';
import { errorHandler, ErrorCategory, ErrorSeverity } from './error-handler';
import { metricsLogger, MetricType, LogLevel } from './metrics-logger';
import { resourceManager } from './resource-manager';
import { failoverManager } from './failover-manager';

declare global {
  var activeSandbox: any;
  var sandboxData: any;
  var existingFiles: Set<string>;
}

export interface SandboxReconnectionResult {
  success: boolean;
  sandbox?: any;
  error?: string;
  code?: string;
  retryCount?: number;
  lastAttemptTime?: number;
}

export interface ConnectionRetryConfig {
  maxRetries: number;
  baseDelay: number;
  maxDelay: number;
  backoffMultiplier: number;
}

export interface SandboxPoolEntry {
  sandbox: any;
  sandboxId: string;
  lastUsed: number;
  useCount: number;
  isHealthy: boolean;
}

export interface ConnectionPoolConfig {
  maxPoolSize: number;
  maxIdleTime: number; // milliseconds
  healthCheckInterval: number; // milliseconds
  keepAliveInterval: number; // milliseconds
}

interface TimeoutConfig {
  reconnection: number;
  codeExecution: number;
  fileOperations: number;
  packageInstallation: number;
  viteRestart: number;
  healthCheck: number;
}

export class SandboxManager {
  private static readonly DEFAULT_TIMEOUTS: TimeoutConfig = {
    reconnection: 45000, // 45 seconds (increased for better reliability)
    codeExecution: 30000, // 30 seconds
    fileOperations: 20000, // 20 seconds (increased)
    packageInstallation: 120000, // 2 minutes
    viteRestart: 60000, // 1 minute
    healthCheck: 10000 // 10 seconds
  };

  private static readonly RETRY_CONFIG: ConnectionRetryConfig = {
    maxRetries: 3,
    baseDelay: 1000, // 1 second
    maxDelay: 10000, // 10 seconds
    backoffMultiplier: 2
  };

  private static readonly POOL_CONFIG: ConnectionPoolConfig = {
    maxPoolSize: 3,
    maxIdleTime: 300000, // 5 minutes
    healthCheckInterval: 60000, // 1 minute
    keepAliveInterval: 30000 // 30 seconds
  };

  private static lastConnectionAttempt: number = 0;
  private static connectionFailureCount: number = 0;
  private static sandboxPool: Map<string, SandboxPoolEntry> = new Map();
  private static poolCleanupInterval: NodeJS.Timeout | null = null;
  private static keepAliveInterval: NodeJS.Timeout | null = null;

  /**
   * Gets the timeout for a specific operation
   */
  static getTimeout(operation: keyof TimeoutConfig): number {
    return this.DEFAULT_TIMEOUTS[operation];
  }

  /**
   * Initializes the connection pool and starts background tasks
   */
  static initializePool(): void {
    if (this.poolCleanupInterval) return; // Already initialized
    
    // Initialize circuit breakers for different operations
    CircuitBreakerManager.getBreaker('sandbox-creation', {
      failureThreshold: 3,
      recoveryTimeout: 30000, // 30 seconds
      maxConcurrentCalls: 5
    });
    
    CircuitBreakerManager.getBreaker('sandbox-connection', {
      failureThreshold: 5,
      recoveryTimeout: 60000, // 1 minute
      maxConcurrentCalls: 10
    });
    
    CircuitBreakerManager.getBreaker('code-execution', {
      failureThreshold: 10,
      recoveryTimeout: 30000, // 30 seconds
      maxConcurrentCalls: 15
    });
    
    // Start connection monitoring
    connectionMonitor.startMonitoring();
    
    // Start health monitoring
    healthChecker.startMonitoring();
    
    // Start resource monitoring
       resourceManager.startMonitoring();
       
       // Initialize failover system asynchronously
       failoverManager.initializeBackupPool().then(() => {
         metricsLogger.log(LogLevel.INFO, 'Failover system initialized', 'SandboxManager', 'init-failover');
       }).catch((error) => {
         metricsLogger.log(LogLevel.ERROR, 'Failed to initialize failover system', 'SandboxManager', 'init-failover', {}, error);
       });

    // Register with health checker for new sandboxes
    healthChecker.addListener(async (health) => {
      if (health.overall === 'healthy') {
        // Register healthy sandboxes with failover manager
        for (const [sandboxId, entry] of this.sandboxPool) {
          if (entry.isHealthy) {
            failoverManager.registerPrimarySandbox(sandboxId);
          }
        }
      }
    });
    
    // Add health change listener for auto-recovery
    healthChecker.addListener(async (health) => {
      if (health.overall === 'unhealthy') {
        console.log('[SandboxManager] Unhealthy system detected, triggering auto-recovery...');
        
        // Trigger recovery for unhealthy components
        for (const component of health.components) {
          if (component.status === 'unhealthy') {
            await healthChecker.triggerAutoRecovery(component.component);
          }
        }
      }
    });
    
    // Start pool cleanup interval
    this.poolCleanupInterval = setInterval(async () => {
      await this.cleanupIdleSandboxes();
    }, this.POOL_CONFIG.healthCheckInterval);
    
    // Start keep-alive interval
    this.keepAliveInterval = setInterval(() => {
      this.performKeepAlive();
    }, this.POOL_CONFIG.keepAliveInterval);
    
    console.log('[SandboxManager] Connection pool initialized');
  }

  /**
   * Shuts down the connection pool and cleans up resources
   */
  static shutdownPool(): void {
    // Stop connection monitoring
    connectionMonitor.stopMonitoring();
    
    // Stop health monitoring
    healthChecker.stopMonitoring();
    
    if (this.poolCleanupInterval) {
      clearInterval(this.poolCleanupInterval);
      this.poolCleanupInterval = null;
    }
    
    if (this.keepAliveInterval) {
      clearInterval(this.keepAliveInterval);
      this.keepAliveInterval = null;
    }
    
    // Close all pooled sandboxes
    for (const [sandboxId, entry] of this.sandboxPool) {
      try {
        entry.sandbox.kill();
      } catch (error) {
        console.error(`[SandboxManager] Error closing pooled sandbox ${sandboxId}:`, error);
      }
    }
    
    this.sandboxPool.clear();
    console.log('[SandboxManager] Connection pool shut down');
  }

  /**
   * Adds a sandbox to the connection pool
   */
  static addToPool(sandbox: any, sandboxId: string): void {
    const startTime = Date.now();
    
    // Remove oldest entry if pool is full
    if (this.sandboxPool.size >= this.POOL_CONFIG.maxPoolSize) {
      const oldestEntry = Array.from(this.sandboxPool.entries())
        .sort(([, a], [, b]) => a.lastUsed - b.lastUsed)[0];
      
      if (oldestEntry) {
        try {
          oldestEntry[1].sandbox.kill();
          metricsLogger.recordMetric('sandbox.pool.evictions', MetricType.COUNTER, 1, { reason: 'pool_full', evictedId: oldestEntry[0] });
        } catch (error) {
          console.error(`[SandboxManager] Error closing old pooled sandbox:`, error);
          metricsLogger.log(LogLevel.WARN, `Error killing old sandbox during pool eviction`, 'SandboxManager', 'pool-eviction', { sandboxId: oldestEntry[0], error });
        }
        this.sandboxPool.delete(oldestEntry[0]);
      }
    }
    
    this.sandboxPool.set(sandboxId, {
      sandbox,
      sandboxId,
      lastUsed: Date.now(),
      isHealthy: true,
      useCount: 1
    });
    
    metricsLogger.recordMetric('sandbox.pool.size', MetricType.GAUGE, this.sandboxPool.size);
    metricsLogger.recordMetric('sandbox.pool.additions', MetricType.COUNTER, 1, { sandboxId });
    metricsLogger.log(LogLevel.INFO, `Added sandbox to pool`, 'SandboxManager', 'pool-add', { sandboxId, poolSize: this.sandboxPool.size, duration: Date.now() - startTime });
    
    console.log(`[SandboxManager] Added sandbox ${sandboxId} to pool (${this.sandboxPool.size}/${this.POOL_CONFIG.maxPoolSize})`);
  }

  /**
   * Gets a sandbox from the pool if available
   */
  static getFromPool(sandboxId: string): any | null {
    const startTime = Date.now();
    const entry = this.sandboxPool.get(sandboxId);
    
    if (entry && entry.isHealthy) {
      entry.lastUsed = Date.now();
      entry.useCount++;
      
      metricsLogger.recordMetric('sandbox.pool.hits', MetricType.COUNTER, 1, { sandboxId });
      metricsLogger.recordMetric('sandbox.pool.usage_count', MetricType.HISTOGRAM, entry.useCount, { sandboxId });
      metricsLogger.log(LogLevel.INFO, `Retrieved sandbox from pool`, 'SandboxManager', 'pool-get', { sandboxId, useCount: entry.useCount, duration: Date.now() - startTime });
      
      console.log(`[SandboxManager] Retrieved sandbox ${sandboxId} from pool (use count: ${entry.useCount})`);
      return entry.sandbox;
    }
    
    metricsLogger.recordMetric('sandbox.pool.misses', MetricType.COUNTER, 1, { sandboxId, reason: entry ? 'unhealthy' : 'not_found' });
    return null;
  }

  /**
   * Removes idle sandboxes from the pool
   */
  private static async cleanupIdleSandboxes(): Promise<void> {
    const startTime = Date.now();
    const now = Date.now();
    const toRemove: string[] = [];
    
    // Check resource usage before cleanup
     const resourceUsage = resourceManager.getResourceUsage();
     metricsLogger.recordMetric('sandbox.cleanup.pre_memory_usage', MetricType.GAUGE, resourceUsage.memoryUsage.heapUsed / 1024 / 1024, {}, 'MB');
    
    for (const [sandboxId, entry] of this.sandboxPool) {
      if (now - entry.lastUsed > this.POOL_CONFIG.maxIdleTime) {
        toRemove.push(sandboxId);
      }
    }
    
    for (const sandboxId of toRemove) {
      const entry = this.sandboxPool.get(sandboxId);
      if (entry) {
        try {
          entry.sandbox.kill();
          metricsLogger.recordMetric('sandbox.pool.idle_removals', MetricType.COUNTER, 1, { sandboxId, idleTime: (now - entry.lastUsed).toString() });
        } catch (error) {
          console.error(`[SandboxManager] Error closing idle sandbox ${sandboxId}:`, error);
          metricsLogger.log(LogLevel.ERROR, `Error closing idle sandbox`, 'SandboxManager', 'pool-cleanup', { sandboxId, error });
        }
        this.sandboxPool.delete(sandboxId);
        console.log(`[SandboxManager] Removed idle sandbox ${sandboxId} from pool`);
      }
    }
    
    // Check resource usage after cleanup and trigger optimization if needed
     const postResourceUsage = resourceManager.getResourceUsage();
     const postMemoryMB = postResourceUsage.memoryUsage.heapUsed / 1024 / 1024;
     metricsLogger.recordMetric('sandbox.cleanup.post_memory_usage', MetricType.GAUGE, postMemoryMB, {}, 'MB');
     
     if (postMemoryMB > 200) { // 200MB threshold
       const recommendations = resourceManager.getOptimizationRecommendations();
       metricsLogger.log(LogLevel.WARN, `High memory usage detected: ${postMemoryMB.toFixed(2)}MB. Recommendations: ${recommendations.join(', ')}`, 'SandboxManager', 'resource-cleanup', { memoryUsage: postMemoryMB });
     }
    
    if (toRemove.length > 0) {
      metricsLogger.recordMetric('sandbox.pool.size', MetricType.GAUGE, this.sandboxPool.size);
      metricsLogger.log(LogLevel.INFO, `Pool cleanup completed`, 'SandboxManager', 'pool-cleanup', { removedCount: toRemove.length, poolSize: this.sandboxPool.size, duration: Date.now() - startTime });
    }
  }

  /**
   * Performs keep-alive operations on pooled sandboxes
   */
  private static async performKeepAlive(): Promise<void> {
    if (this.sandboxPool.size === 0) return;

    console.log(`[SandboxManager] Performing keep-alive on ${this.sandboxPool.size} pooled sandboxes`);
    
    let healthyCount = 0;
    let unhealthyCount = 0;
    
    for (const [sandboxId, entry] of this.sandboxPool) {
      try {
        const startTime = Date.now();
        // Simple keep-alive operation
        await Promise.race([
          entry.sandbox.runCode('print("keep_alive")', { timeout: 5000 }),
          new Promise((_, reject) => 
            setTimeout(() => reject(new Error('Keep-alive timeout')), 5000)
          )
        ]);
        const responseTime = Date.now() - startTime;
        
        entry.isHealthy = true;
        healthyCount++;
        console.log(`[SandboxManager] Keep-alive successful for ${sandboxId}`);
        connectionMonitor.recordConnectionAttempt(true, responseTime, sandboxId);
      } catch (error) {
        console.log(`[SandboxManager] Keep-alive failed for sandbox ${sandboxId}, marking as unhealthy`);
        entry.isHealthy = false;
        unhealthyCount++;
        connectionMonitor.recordConnectionAttempt(false, undefined, sandboxId);
      }
    }
    
    // Update pool metrics in monitor
    const poolStats = this.getPoolStats();
    connectionMonitor.updatePoolMetrics(poolStats.poolSize, poolStats.maxPoolSize, unhealthyCount);
  }

  /**
   * Calculate delay for exponential backoff
   */
  private static calculateBackoffDelay(retryCount: number): number {
    const delay = Math.min(
      this.RETRY_CONFIG.baseDelay * Math.pow(this.RETRY_CONFIG.backoffMultiplier, retryCount),
      this.RETRY_CONFIG.maxDelay
    );
    // Add jitter to prevent thundering herd
    return delay + Math.random() * 1000;
  }

  /**
   * Sleep for specified milliseconds
   */
  private static sleep(ms: number): Promise<void> {
    return new Promise(resolve => setTimeout(resolve, ms));
  }

  /**
   * Enhanced health check with better error detection
   */
  private static async performHealthCheck(sandbox: any): Promise<boolean> {
    try {
      const healthCheckCode = `
import time
import json

# Comprehensive health check
try:
    # Test basic Python execution
    result = {
        "timestamp": time.time(),
        "python_working": True,
        "filesystem_accessible": False,
        "network_available": False
    }
    
    # Test filesystem access
    import os
    os.listdir('/home/user')
    result["filesystem_accessible"] = True
    
    # Test network (basic check)
    import socket
    socket.create_connection(("8.8.8.8", 53), timeout=3)
    result["network_available"] = True
    
    print(json.dumps(result))
except Exception as e:
    print(json.dumps({"error": str(e), "healthy": False}))
`;

      const result = await Promise.race([
        sandbox.runCode(healthCheckCode, { timeout: this.getTimeout('healthCheck') }),
        new Promise<never>((_, reject) => 
          setTimeout(() => reject(new Error('Health check timeout')), this.getTimeout('healthCheck'))
        )
      ]);

      const output = result.logs?.stdout?.join('') || result.output || '';
      const healthData = JSON.parse(output);
      
      return healthData.python_working && healthData.filesystem_accessible;
    } catch (error) {
      console.log('[SandboxManager] Health check failed:', error);
      return false;
    }
  }

  /**
   * Attempts to reconnect to an existing sandbox or validates the current one with retry logic
   */
  static async ensureSandboxConnection(sandboxId?: string): Promise<SandboxReconnectionResult> {
    return await metricsLogger.timeOperation(async () => {
      const startTime = Date.now();
      
      metricsLogger.recordMetric('sandbox.connection.attempts', MetricType.COUNTER, 1, { sandboxId: sandboxId || 'new' });
      
      const connectionBreaker = CircuitBreakerManager.getBreaker('sandbox-connection');
      
      const result = await connectionBreaker.execute(
        async () => {
          return await this._ensureSandboxConnectionInternal(sandboxId);
        },
        async () => {
          // Fallback: try failover sandbox first
          const failoverSandbox = await failoverManager.getFailoverSandbox();
          if (failoverSandbox) {
            console.log('[SandboxManager] Circuit breaker fallback: using failover sandbox');
            metricsLogger.recordMetric('sandbox.connection.failover', MetricType.COUNTER, 1, { sandboxId: sandboxId || 'new' });
            global.activeSandbox = failoverSandbox;
            return {
              success: true,
              sandbox: failoverSandbox,
              retryCount: 0,
              lastAttemptTime: Date.now()
            };
          }
          
          // Fallback: return cached connection if available
          if (global.activeSandbox && global.sandboxData) {
            console.log('[SandboxManager] Circuit breaker fallback: using cached connection');
            metricsLogger.recordMetric('sandbox.connection.fallback', MetricType.COUNTER, 1, { sandboxId: sandboxId || 'new' });
            return {
              success: true,
              sandbox: global.activeSandbox,
              retryCount: 0,
              lastAttemptTime: Date.now()
            };
          }
          
          // No fallback available
          return {
            success: false,
            error: 'Circuit breaker open and no cached connection available',
            code: 'CIRCUIT_BREAKER_OPEN'
          };
        },
        'sandbox-connection'
      );
      
      if (result.success) {
        this.connectionFailureCount = 0;
        connectionMonitor.recordConnectionAttempt(true, Date.now() - startTime, sandboxId);
        metricsLogger.recordMetric('sandbox.connection.success', MetricType.COUNTER, 1, { sandboxId: sandboxId || 'new' });
        metricsLogger.log(LogLevel.INFO, `Sandbox connection established successfully`, 'SandboxManager', 'connection', { sandboxId, duration: Date.now() - startTime });
      } else {
        this.connectionFailureCount++;
        connectionMonitor.recordConnectionAttempt(false, Date.now() - startTime, sandboxId);
        metricsLogger.recordMetric('sandbox.connection.failures', MetricType.COUNTER, 1, { sandboxId: sandboxId || 'new', reason: result.error || 'unknown' });
        metricsLogger.log(LogLevel.ERROR, `Sandbox connection failed: ${result.error}`, 'SandboxManager', 'connection', { sandboxId, error: result.error });
      }
      
      metricsLogger.recordMetric('sandbox.connection.latency', MetricType.HISTOGRAM, Date.now() - startTime, { sandboxId: sandboxId || 'new' }, 'ms');
      
      return result;
    }, 'sandbox_connection', 'SandboxManager');
  }
  
  private static async _ensureSandboxConnectionInternal(sandboxId?: string): Promise<SandboxReconnectionResult> {
    const result = await errorHandler.handleError(
      async () => {
        const startTime = Date.now();
        let sandbox = global.activeSandbox;
        let retryCount = 0;
        
        // Initialize pool if not already done
        this.initializePool();
        
        // Rate limiting: prevent too frequent connection attempts
        const timeSinceLastAttempt = Date.now() - this.lastConnectionAttempt;
        if (timeSinceLastAttempt < 2000) { // 2 second minimum between attempts
          await this.sleep(2000 - timeSinceLastAttempt);
        }
        this.lastConnectionAttempt = Date.now();
        
        // If we have an active sandbox, try to validate it first
        if (sandbox && !sandboxId) {
          console.log('[SandboxManager] Validating existing sandbox...');
          const isHealthy = await this.performHealthCheck(sandbox);
          
          if (isHealthy) {
            this.connectionFailureCount = 0; // Reset failure count on success
            return { success: true, sandbox, retryCount: 0, lastAttemptTime: startTime };
          } else {
            console.log('[SandboxManager] Current sandbox failed health check, clearing...');
            global.activeSandbox = null;
            sandbox = null;
          }
        }
        
        // Try to get sandbox from pool first
        if (sandboxId) {
          const pooledSandbox = this.getFromPool(sandboxId);
          if (pooledSandbox) {
            console.log(`[SandboxManager] Retrieved sandbox ${sandboxId} from pool`);
            global.activeSandbox = pooledSandbox;
            
            // Update sandbox data if needed
            if (!global.sandboxData || global.sandboxData.sandboxId !== sandboxId) {
              const host = (pooledSandbox as any).getHost?.(appConfig.e2b.vitePort) || `${sandboxId}.e2b.app`;
              global.sandboxData = {
                sandboxId,
                url: `https://${host}`
              };
            }
            
            this.connectionFailureCount = 0;
            return { success: true, sandbox: pooledSandbox, retryCount: 0, lastAttemptTime: startTime };
          }
        }
        
        // If no sandbox but sandboxId provided, try to reconnect with retries
        if (!sandbox && sandboxId) {
          console.log(`[SandboxManager] Attempting to reconnect to sandbox ${sandboxId}...`);
          
          for (retryCount = 0; retryCount <= this.RETRY_CONFIG.maxRetries; retryCount++) {
            try {
              if (retryCount > 0) {
                const delay = this.calculateBackoffDelay(retryCount - 1);
                console.log(`[SandboxManager] Retry ${retryCount}/${this.RETRY_CONFIG.maxRetries} after ${Math.round(delay)}ms delay...`);
                await this.sleep(delay);
              }
              
              // Attempt connection with timeout
              sandbox = await Promise.race([
                Sandbox.connect(sandboxId, { 
                  apiKey: process.env.E2B_API_KEY
                }),
                new Promise<never>((_, reject) => 
                  setTimeout(() => reject(new Error('Connection timeout')), this.getTimeout('reconnection'))
                )
              ]);
              
              // Validate the reconnected sandbox with comprehensive health check
              const isHealthy = await this.performHealthCheck(sandbox);
              
              if (!isHealthy) {
                throw new Error('Sandbox failed health check after connection');
              }
              
              global.activeSandbox = sandbox;
              
              // Add to connection pool for future reuse
              this.addToPool(sandbox, sandboxId);
              
              // Register with failover manager
              failoverManager.registerPrimarySandbox(sandboxId);
              
              // Update sandbox data if needed
              if (!global.sandboxData || global.sandboxData.sandboxId !== sandboxId) {
                const host = (sandbox as any).getHost?.(appConfig.e2b.vitePort) || `${sandboxId}.e2b.app`;
                global.sandboxData = {
                  sandboxId,
                  url: `https://${host}`
                };
              }
              
              this.connectionFailureCount = 0; // Reset failure count on success
              
              // Record successful connection
              connectionMonitor.recordConnectionAttempt(true, Date.now() - startTime, sandboxId);
              
              console.log(`[SandboxManager] Successfully reconnected to sandbox ${sandboxId} after ${retryCount} retries`);
              return { 
                success: true, 
                sandbox, 
                retryCount, 
                lastAttemptTime: startTime 
              };
               
            } catch (reconnectError) {
              this.connectionFailureCount++;
              
              // Record failed connection attempt
              connectionMonitor.recordConnectionAttempt(false, Date.now() - startTime, sandboxId);
              
              console.log(`[SandboxManager] Connection attempt ${retryCount + 1} failed:`, reconnectError);
              
              // If this was the last retry, break out of the loop
              if (retryCount >= this.RETRY_CONFIG.maxRetries) {
                break;
              }
            }
          }
          
          // All retries failed
          console.error(`[SandboxManager] Failed to reconnect to sandbox ${sandboxId} after ${this.RETRY_CONFIG.maxRetries + 1} attempts`);
          return { 
            success: false, 
            error: `Failed to reconnect after ${this.RETRY_CONFIG.maxRetries + 1} attempts`, 
            retryCount, 
            lastAttemptTime: startTime 
          };
        }
         
         // No sandbox available and no sandboxId provided
         return { 
           success: false, 
           error: 'No active sandbox and no sandbox ID provided', 
           retryCount: 0, 
           lastAttemptTime: startTime 
         };
      },
      {
        operation: 'sandbox-connection',
        component: 'SandboxManager',
        timestamp: Date.now()
      },
      {
        fallbackStrategies: [
          {
            name: 'use-cached-sandbox',
            execute: async () => {
              // Try to use any available sandbox from pool
              for (const [poolSandboxId, entry] of this.sandboxPool) {
                try {
                  const isHealthy = await this.performHealthCheck(entry.sandbox);
                  if (isHealthy) {
                    global.activeSandbox = entry.sandbox;
                    return {
                      success: true,
                      sandbox: entry.sandbox,
                      retryCount: 0,
                      lastAttemptTime: Date.now()
                    };
                  }
                } catch {
                  continue;
                }
              }
              throw new Error('No healthy sandbox available in pool');
            }
          }
        ]
      }
    ).catch((error) => {
      console.error('[SandboxManager] All sandbox connection attempts failed:', error);
      return {
        success: false,
        error: error.message || 'Failed to create sandbox connection',
        code: 'SANDBOX_CONNECTION_FAILED',
        retryCount: 0,
        lastAttemptTime: Date.now()
      };
    });
    
    return result || {
      success: false,
      error: 'Connection failed',
      code: 'SANDBOX_CONNECTION_FAILED',
      retryCount: 0,
      lastAttemptTime: Date.now()
    };
   }
  
  /**
   * Executes code with automatic timeout and reconnection handling
   */
  static async executeWithTimeout(
    sandbox: any, 
    code: string, 
    operation: keyof TimeoutConfig = 'codeExecution',
    sandboxId?: string
  ): Promise<any> {
    return await metricsLogger.timeOperation(async () => {
      const startTime = Date.now();
      
      metricsLogger.recordMetric('sandbox.execution.attempts', MetricType.COUNTER, 1, { operation, sandboxId: sandboxId || 'unknown' });
      
      const executionBreaker = CircuitBreakerManager.getBreaker('code-execution');
      
      try {
        const result = await executionBreaker.execute(
          async () => {
            return await this._executeWithTimeoutInternal(sandbox, code, operation, sandboxId);
          },
          async () => {
            // Fallback for code execution - return a safe error response
            console.log('[SandboxManager] Circuit breaker fallback: code execution rejected');
            metricsLogger.recordMetric('sandbox.execution.circuit_breaker', MetricType.COUNTER, 1, { operation, sandboxId: sandboxId || 'unknown' });
            throw new Error(`Code execution circuit breaker is open. System is temporarily unavailable for ${operation}.`);
          },
          `code-execution-${operation}`
        );
        
        metricsLogger.recordMetric('sandbox.execution.success', MetricType.COUNTER, 1, { operation, sandboxId: sandboxId || 'unknown' });
        metricsLogger.recordMetric('sandbox.execution.latency', MetricType.HISTOGRAM, Date.now() - startTime, { operation, sandboxId: sandboxId || 'unknown' }, 'ms');
        metricsLogger.log(LogLevel.INFO, `Code execution completed successfully`, 'SandboxManager', 'execution', { operation, sandboxId, duration: Date.now() - startTime });
        
        return result;
      } catch (error) {
        metricsLogger.recordMetric('sandbox.execution.failures', MetricType.COUNTER, 1, { operation, sandboxId: sandboxId || 'unknown', error: error instanceof Error ? error.message : 'unknown' });
        metricsLogger.log(LogLevel.ERROR, `Code execution failed: ${error instanceof Error ? error.message : 'unknown error'}`, 'SandboxManager', 'execution', { operation, sandboxId, error });
        throw error;
      }
    }, `sandbox_execution_${operation}`, 'SandboxManager');
  }
  
  private static async _executeWithTimeoutInternal(
    sandbox: any, 
    code: string, 
    operation: keyof TimeoutConfig = 'codeExecution',
    sandboxId?: string
  ): Promise<any> {
    return await errorHandler.handleError(
      async () => {
        const timeoutMs = this.getTimeout(operation);
        
        // Circuit breaker: if too many failures, fail fast
        if (this.connectionFailureCount >= 5) {
          throw new Error('Circuit breaker open: too many connection failures. Please wait before retrying.');
        }
        
        const result = await Promise.race([
          sandbox.runCode(code),
          new Promise((_, reject) => 
            setTimeout(() => reject(new Error(`Operation timed out after ${timeoutMs}ms`)), timeoutMs)
          )
        ]);
        
        // Reset failure count on successful operation
        this.connectionFailureCount = Math.max(0, this.connectionFailureCount - 1);
        return result;
      },
      {
        operation: `code-execution-${operation}`,
        component: 'SandboxManager',
        timestamp: Date.now()
      },
      {
        fallbackStrategies: [
          {
            name: 'retry-with-failover-sandbox',
            execute: async () => {
              // Try failover sandbox first
              const failoverSandbox = await failoverManager.getFailoverSandbox();
              if (failoverSandbox) {
                console.log('[SandboxManager] Attempting code execution with failover sandbox');
                return await failoverSandbox.runCode(code);
              }
              
              // Clear the current sandbox and try with a fresh connection
              console.log('[SandboxManager] Attempting code execution with fresh sandbox connection');
              global.activeSandbox = null;
              
              const reconnectResult = await this.ensureSandboxConnection(sandboxId);
              if (reconnectResult.success && reconnectResult.sandbox) {
                return await reconnectResult.sandbox.runCode(code);
              }
              throw new Error('Failed to establish fresh sandbox connection for retry');
            }
          }
        ]
      }
    ).catch((error) => {
      this.connectionFailureCount++;
      const errorMessage = error instanceof Error ? error.message : String(error);
      
      // If it's a timeout or connection error, clear the sandbox
      if (errorMessage.includes('timed out') || errorMessage.includes('connection')) {
        console.log('[SandboxManager] Clearing potentially dead sandbox due to timeout/connection error');
        global.activeSandbox = null;
      }
      
      throw error;
    });
  }
  
  /**
   * Clears the current sandbox connection
   */
  static clearSandbox(): void {
    const currentSandboxId = global.sandboxData?.sandboxId;
    
    global.activeSandbox = null;
    
    // Remove from pool if it exists
    if (currentSandboxId && this.sandboxPool.has(currentSandboxId)) {
      const entry = this.sandboxPool.get(currentSandboxId);
      if (entry) {
        try {
          entry.sandbox.kill();
        } catch (error) {
          console.error(`[SandboxManager] Error killing sandbox ${currentSandboxId}:`, error);
        }
        this.sandboxPool.delete(currentSandboxId);
        console.log(`[SandboxManager] Removed sandbox ${currentSandboxId} from pool`);
      }
    }
    
    console.log('[SandboxManager] Cleared sandbox connection');
  }
  
  /**
   * Gets the current sandbox status
   */
  static getSandboxStatus(): { active: boolean; sandboxId?: string; url?: string } {
    return {
      active: !!global.activeSandbox,
      sandboxId: global.sandboxData?.sandboxId,
      url: global.sandboxData?.url
    };
  }

  /**
   * Gets connection pool statistics
   */
  static getPoolStats(): { poolSize: number; maxPoolSize: number; pooledSandboxes: string[] } {
    return {
      poolSize: this.sandboxPool.size,
      maxPoolSize: this.POOL_CONFIG.maxPoolSize,
      pooledSandboxes: Array.from(this.sandboxPool.keys())
    };
  }

  /**
   * Performs comprehensive cleanup of all sandbox resources
   */
  static async performFullCleanup(): Promise<{ cleaned: number; errors: string[] }> {
    const result = await errorHandler.handleError(
      async () => {
        const errors: string[] = [];
        let cleaned = 0;

        // Record pre-cleanup resource usage
         const preCleanupUsage = resourceManager.getResourceUsage();
         metricsLogger.recordMetric('sandbox.cleanup.pre_cleanup_memory', MetricType.GAUGE, preCleanupUsage.memoryUsage.heapUsed / 1024 / 1024, {}, 'MB');

        // Clear active sandbox
        if (global.activeSandbox) {
          try {
            await global.activeSandbox.close();
            cleaned++;
          } catch (error) {
            errors.push(`Failed to close active sandbox: ${error}`);
          }
          global.activeSandbox = null;
        }

        // Clean up all pooled sandboxes
        for (const [sandboxId, entry] of this.sandboxPool) {
          try {
            await entry.sandbox.close();
            cleaned++;
          } catch (error) {
            errors.push(`Failed to close pooled sandbox ${sandboxId}: ${error}`);
          }
        }
        this.sandboxPool.clear();

        // Clear global state
        global.sandboxData = null;
        if (global.existingFiles) {
          global.existingFiles.clear();
        }

        // Perform resource cleanup
        const resourceCleanup = await resourceManager.performCleanup();
        metricsLogger.recordMetric('sandbox.cleanup.memory_freed', MetricType.GAUGE, resourceCleanup.memoryFreed, {}, 'MB');
        metricsLogger.recordMetric('sandbox.cleanup.resources_cleaned', MetricType.COUNTER, resourceCleanup.resourcesCleaned);

        // Record post-cleanup resource usage
         const postCleanupUsage = resourceManager.getResourceUsage();
         const preMemoryMB = preCleanupUsage.memoryUsage.heapUsed / 1024 / 1024;
         const postMemoryMB = postCleanupUsage.memoryUsage.heapUsed / 1024 / 1024;
         metricsLogger.recordMetric('sandbox.cleanup.post_cleanup_memory', MetricType.GAUGE, postMemoryMB, {}, 'MB');
         metricsLogger.recordMetric('sandbox.cleanup.memory_reduction', MetricType.GAUGE, preMemoryMB - postMemoryMB, {}, 'MB');

        // Stop background intervals
        this.shutdownPool();

        console.log(`[SandboxManager] Full cleanup completed: ${cleaned} sandboxes cleaned, ${errors.length} errors`);
        return { cleaned, errors };
      },
      {
        operation: 'sandbox-cleanup',
        component: 'SandboxManager',
        timestamp: Date.now()
      },
      {
        fallbackStrategies: [
          {
            name: 'force-cleanup',
            execute: async () => {
              // Force cleanup without waiting for graceful shutdown
              console.log('[SandboxManager] Performing force cleanup...');
              global.activeSandbox = null;
              global.sandboxData = null;
              this.sandboxPool.clear();
              if (global.existingFiles) {
                global.existingFiles.clear();
              }
              this.shutdownPool();
              return { cleaned: 0, errors: ['Force cleanup performed'] };
            }
          }
        ]
      }
    ).catch((error) => {
      console.error('[SandboxManager] Cleanup failed:', error);
      return { cleaned: 0, errors: [error.message || 'Cleanup failed'] };
    });
    
    return result || { cleaned: 0, errors: ['Cleanup failed'] };
  }

  /**
   * Validates sandbox health and removes unhealthy ones from pool
   */
  static async validateAndCleanPool(): Promise<{ validated: number; removed: number }> {
    const result = await errorHandler.handleError(
      async () => {
        let validated = 0;
        let removed = 0;
        const toRemove: string[] = [];

        for (const [sandboxId, entry] of this.sandboxPool) {
          try {
            const isHealthy = await this.performHealthCheck(entry.sandbox);
            if (isHealthy) {
              entry.isHealthy = true;
              validated++;
            } else {
              toRemove.push(sandboxId);
            }
          } catch (error) {
            console.log(`[SandboxManager] Health check failed for ${sandboxId}:`, error);
            toRemove.push(sandboxId);
          }
        }

        // Remove unhealthy sandboxes
        for (const sandboxId of toRemove) {
          const entry = this.sandboxPool.get(sandboxId);
          if (entry) {
            try {
              entry.sandbox.kill();
            } catch (error) {
              console.error(`[SandboxManager] Error killing unhealthy sandbox ${sandboxId}:`, error);
            }
            this.sandboxPool.delete(sandboxId);
            removed++;
          }
        }

        console.log(`[SandboxManager] Pool validation completed: ${validated} healthy, ${removed} removed`);
        return { validated, removed };
      },
      {
        operation: 'pool-validation',
        component: 'SandboxManager',
        timestamp: Date.now()
      },
      {
        fallbackStrategies: [
          {
            name: 'clear-all-unhealthy',
            execute: async () => {
              // Clear all sandboxes from pool as a fallback
              console.log('[SandboxManager] Clearing all sandboxes from pool as fallback');
              const poolSize = this.sandboxPool.size;
              this.sandboxPool.clear();
              return { validated: 0, removed: poolSize };
            }
          }
        ]
      }
    ).catch((error) => {
      console.error('[SandboxManager] Pool validation failed:', error);
      return { validated: 0, removed: 0 };
    });
    
    return result || { validated: 0, removed: 0 };
  }

  /**
   * Gets detailed sandbox lifecycle information
   */
  static getLifecycleInfo(): {
    activeConnection: boolean;
    poolInfo: { size: number; entries: Array<{ sandboxId: string; lastUsed: number; useCount: number; isHealthy: boolean }> };
    globalState: { hasActiveSandbox: boolean; hasSandboxData: boolean; existingFilesCount: number };
    backgroundTasks: { poolCleanupActive: boolean; keepAliveActive: boolean };
  } {
    const poolEntries = Array.from(this.sandboxPool.entries()).map(([sandboxId, entry]) => ({
      sandboxId,
      lastUsed: entry.lastUsed,
      useCount: entry.useCount,
      isHealthy: entry.isHealthy
    }));

    const lifecycleInfo = {
      activeConnection: !!global.activeSandbox,
      poolInfo: {
        size: this.sandboxPool.size,
        entries: poolEntries
      },
      globalState: {
        hasActiveSandbox: !!global.activeSandbox,
        hasSandboxData: !!global.sandboxData,
        existingFilesCount: global.existingFiles?.size || 0
      },
      backgroundTasks: {
        poolCleanupActive: !!this.poolCleanupInterval,
        keepAliveActive: !!this.keepAliveInterval
      }
    };

    // Record performance metrics
    metricsLogger.recordMetric('sandbox.lifecycle.active_connections', MetricType.GAUGE, lifecycleInfo.activeConnection ? 1 : 0);
    metricsLogger.recordMetric('sandbox.lifecycle.pool_utilization', MetricType.GAUGE, (lifecycleInfo.poolInfo.size / this.POOL_CONFIG.maxPoolSize) * 100, {}, '%');
    metricsLogger.recordMetric('sandbox.lifecycle.memory_usage', MetricType.GAUGE, process.memoryUsage().heapUsed / 1024 / 1024, {}, 'MB');
    
    const cpuUsage = process.cpuUsage();
    metricsLogger.recordMetric('sandbox.lifecycle.cpu_usage', MetricType.GAUGE, (cpuUsage.user + cpuUsage.system) / 1000, {}, 'ms');

    return lifecycleInfo;
  }
}

/**
   * Creates user-friendly error messages with recovery suggestions
   */
export function getUserFriendlyErrorMessage(error: string, retryCount?: number, lastAttemptTime?: number): {
  message: string;
  suggestion: string;
  severity: ErrorSeverity;
  canRetry: boolean;
} {
  const timeSinceLastAttempt = lastAttemptTime ? Date.now() - lastAttemptTime : 0;
  
  if (error.includes('Circuit breaker open')) {
    return {
      message: 'Sandbox connection temporarily unavailable due to multiple failures',
      suggestion: 'Please wait a few minutes before trying again. The system is protecting against overload.',
      severity: ErrorSeverity.HIGH,
      canRetry: timeSinceLastAttempt > 60000 // Can retry after 1 minute
    };
  }
  
  if (error.includes('timeout') || error.includes('Connection timeout')) {
    return {
      message: 'Sandbox connection timed out',
      suggestion: retryCount && retryCount > 0 
        ? `Connection failed after ${retryCount} attempts. Please check your internet connection and try again.`
        : 'This usually resolves automatically. Please try again in a moment.',
      severity: ErrorSeverity.MEDIUM,
      canRetry: true
    };
  }
  
  if (error.includes('health check') || error.includes('failed health check')) {
    return {
      message: 'Sandbox is not responding properly',
      suggestion: 'The sandbox may be overloaded or experiencing issues. A new sandbox will be created automatically.',
      severity: ErrorSeverity.MEDIUM,
      canRetry: true
    };
  }
  
  if (error.includes('not found') || error.includes('expired')) {
    return {
      message: 'Sandbox session has expired',
      suggestion: 'Please create a new sandbox to continue. Your work may need to be recreated.',
      severity: ErrorSeverity.HIGH,
      canRetry: true
    };
  }
  
  if (error.includes('No active sandbox')) {
    return {
      message: 'No sandbox is currently active',
      suggestion: 'Please create a new sandbox to start coding.',
      severity: ErrorSeverity.LOW,
      canRetry: true
    };
  }
  
  // Generic error
  return {
    message: 'Sandbox connection failed',
    suggestion: retryCount && retryCount > 2 
      ? 'Multiple connection attempts failed. Please refresh the page and try again.'
      : 'Please try again. If the problem persists, refresh the page.',
    severity: ErrorSeverity.MEDIUM,
    canRetry: true
  };
}

/**
 * Utility function to handle common sandbox error responses
 */
export function createSandboxErrorResponse(result: SandboxReconnectionResult, status: number = 404) {
  const errorInfo = getUserFriendlyErrorMessage(
    result.error || 'Connection failed', 
    result.retryCount, 
    result.lastAttemptTime
  );
  
  // Log error for monitoring
  errorHandler.logError({
    code: 'SANDBOX_CONNECTION_FAILED',
    message: result.error || 'Sandbox connection failed',
    category: ErrorCategory.CONNECTION,
    severity: errorInfo.severity,
    retryable: true,
    context: {
      operation: 'sandbox-error-response',
      component: 'SandboxManager',
      timestamp: Date.now(),
      sandboxId: result.code
    }
  });
  
  return {
    success: false,
    error: result.error,
    code: result.code,
    userMessage: errorInfo.message,
    suggestion: errorInfo.suggestion,
    severity: errorInfo.severity,
    canRetry: errorInfo.canRetry,
    retryCount: result.retryCount || 0,
    timestamp: new Date().toISOString()
  };
}