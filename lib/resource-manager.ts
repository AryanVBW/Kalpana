/**
 * Resource Management System for E2B Sandbox Operations
 * Optimizes memory usage, manages resource cleanup, and prevents memory leaks
 */

export interface ResourceUsage {
  memoryUsage: {
    heapUsed: number;
    heapTotal: number;
    external: number;
    rss: number;
  };
  cpuUsage: {
    user: number;
    system: number;
  };
  processUptime: number;
  activeHandles: number;
  activeRequests: number;
}

export interface ResourceThresholds {
  maxMemoryUsage: number; // MB
  maxHeapUsage: number; // MB
  maxCpuUsage: number; // percentage
  gcTriggerThreshold: number; // MB
  cleanupInterval: number; // ms
}

export interface ResourceCleanupResult {
  memoryFreed: number;
  resourcesCleaned: number;
  gcTriggered: boolean;
  timestamp: number;
}

export class ResourceManager {
  private static instance: ResourceManager;
  private cleanupInterval: NodeJS.Timeout | null = null;
  private memoryMonitorInterval: NodeJS.Timeout | null = null;
  private resourceCache: Map<string, any> = new Map();
  private weakRefs: Set<WeakRef<any>> = new Set();
  private lastGcTime: number = 0;
  private resourceUsageHistory: ResourceUsage[] = [];
  
  private readonly thresholds: ResourceThresholds = {
    maxMemoryUsage: 512, // 512 MB
    maxHeapUsage: 256, // 256 MB
    maxCpuUsage: 80, // 80%
    gcTriggerThreshold: 200, // 200 MB
    cleanupInterval: 30000 // 30 seconds
  };

  private constructor() {}

  static getInstance(): ResourceManager {
    if (!ResourceManager.instance) {
      ResourceManager.instance = new ResourceManager();
    }
    return ResourceManager.instance;
  }

  /**
   * Start resource monitoring and cleanup
   */
  startMonitoring(): void {
    if (this.cleanupInterval) {
      console.log('[ResourceManager] Monitoring already started');
      return;
    }

    console.log('[ResourceManager] Starting resource monitoring...');

    // Start periodic cleanup
    this.cleanupInterval = setInterval(() => {
      this.performCleanup();
    }, this.thresholds.cleanupInterval);

    // Start memory monitoring
    this.memoryMonitorInterval = setInterval(() => {
      this.monitorMemoryUsage();
    }, 10000); // Every 10 seconds

    // Set up process event listeners
    this.setupProcessListeners();
  }

  /**
   * Stop resource monitoring
   */
  stopMonitoring(): void {
    if (this.cleanupInterval) {
      clearInterval(this.cleanupInterval);
      this.cleanupInterval = null;
    }

    if (this.memoryMonitorInterval) {
      clearInterval(this.memoryMonitorInterval);
      this.memoryMonitorInterval = null;
    }

    console.log('[ResourceManager] Resource monitoring stopped');
  }

  /**
   * Get current resource usage
   */
  getResourceUsage(): ResourceUsage {
    const memoryUsage = process.memoryUsage();
    const cpuUsage = process.cpuUsage();
    
    return {
      memoryUsage: {
        heapUsed: Math.round(memoryUsage.heapUsed / 1024 / 1024), // MB
        heapTotal: Math.round(memoryUsage.heapTotal / 1024 / 1024), // MB
        external: Math.round(memoryUsage.external / 1024 / 1024), // MB
        rss: Math.round(memoryUsage.rss / 1024 / 1024) // MB
      },
      cpuUsage: {
        user: cpuUsage.user,
        system: cpuUsage.system
      },
      processUptime: Math.round(process.uptime()),
      activeHandles: (process as any)._getActiveHandles?.()?.length || 0,
      activeRequests: (process as any)._getActiveRequests?.()?.length || 0
    };
  }

  /**
   * Check if resource usage is within acceptable limits
   */
  isResourceUsageHealthy(): boolean {
    const usage = this.getResourceUsage();
    
    return (
      usage.memoryUsage.rss < this.thresholds.maxMemoryUsage &&
      usage.memoryUsage.heapUsed < this.thresholds.maxHeapUsage
    );
  }

  /**
   * Perform comprehensive resource cleanup
   */
  async performCleanup(): Promise<ResourceCleanupResult> {
    const startTime = Date.now();
    const initialMemory = this.getResourceUsage().memoryUsage.heapUsed;
    let resourcesCleaned = 0;
    let gcTriggered = false;

    try {
      // Clean up weak references
      this.cleanupWeakRefs();
      resourcesCleaned++;

      // Clean up resource cache
      this.cleanupResourceCache();
      resourcesCleaned++;

      // Clean up global sandbox data if needed
      this.cleanupGlobalSandboxData();
      resourcesCleaned++;

      // Trigger garbage collection if memory usage is high
      const currentUsage = this.getResourceUsage();
      if (currentUsage.memoryUsage.heapUsed > this.thresholds.gcTriggerThreshold) {
        this.triggerGarbageCollection();
        gcTriggered = true;
        resourcesCleaned++;
      }

      // Clean up old resource usage history
      this.cleanupResourceHistory();
      resourcesCleaned++;

      const finalMemory = this.getResourceUsage().memoryUsage.heapUsed;
      const memoryFreed = Math.max(0, initialMemory - finalMemory);

      const result: ResourceCleanupResult = {
        memoryFreed,
        resourcesCleaned,
        gcTriggered,
        timestamp: Date.now()
      };

      console.log('[ResourceManager] Cleanup completed:', {
        memoryFreed: `${memoryFreed}MB`,
        resourcesCleaned,
        gcTriggered,
        duration: `${Date.now() - startTime}ms`
      });

      return result;
    } catch (error) {
      console.error('[ResourceManager] Cleanup error:', error);
      return {
        memoryFreed: 0,
        resourcesCleaned,
        gcTriggered,
        timestamp: Date.now()
      };
    }
  }

  /**
   * Register a resource for automatic cleanup
   */
  registerResource(key: string, resource: any): void {
    this.resourceCache.set(key, resource);
    
    // Also create a weak reference for additional cleanup
    if (typeof resource === 'object' && resource !== null) {
      this.weakRefs.add(new WeakRef(resource));
    }
  }

  /**
   * Unregister a resource
   */
  unregisterResource(key: string): boolean {
    return this.resourceCache.delete(key);
  }

  /**
   * Get resource usage trends
   */
  getResourceTrends(): ResourceUsage[] {
    return [...this.resourceUsageHistory];
  }

  /**
   * Force garbage collection (if available)
   */
  triggerGarbageCollection(): void {
    const now = Date.now();
    
    // Prevent too frequent GC calls
    if (now - this.lastGcTime < 5000) {
      return;
    }

    try {
      if (global.gc) {
        console.log('[ResourceManager] Triggering garbage collection...');
        global.gc();
        this.lastGcTime = now;
      } else {
        console.warn('[ResourceManager] Garbage collection not available. Start Node.js with --expose-gc flag.');
      }
    } catch (error) {
      console.error('[ResourceManager] Error triggering garbage collection:', error);
    }
  }

  /**
   * Get memory optimization recommendations
   */
  getOptimizationRecommendations(): string[] {
    const usage = this.getResourceUsage();
    const recommendations: string[] = [];

    if (usage.memoryUsage.heapUsed > this.thresholds.maxHeapUsage * 0.8) {
      recommendations.push('High heap usage detected. Consider reducing cache sizes or triggering cleanup.');
    }

    if (usage.memoryUsage.rss > this.thresholds.maxMemoryUsage * 0.8) {
      recommendations.push('High RSS memory usage. Consider restarting the process or reducing memory-intensive operations.');
    }

    if (usage.activeHandles > 50) {
      recommendations.push('High number of active handles. Check for unclosed resources or event listeners.');
    }

    if (usage.activeRequests > 20) {
      recommendations.push('High number of active requests. Consider implementing request queuing or rate limiting.');
    }

    if (this.resourceCache.size > 100) {
      recommendations.push('Large resource cache detected. Consider implementing cache eviction policies.');
    }

    return recommendations;
  }

  private monitorMemoryUsage(): void {
    const usage = this.getResourceUsage();
    
    // Store usage history (keep last 100 entries)
    this.resourceUsageHistory.push(usage);
    if (this.resourceUsageHistory.length > 100) {
      this.resourceUsageHistory.shift();
    }

    // Check for memory leaks or high usage
    if (usage.memoryUsage.heapUsed > this.thresholds.maxHeapUsage) {
      console.warn('[ResourceManager] High heap usage detected:', {
        heapUsed: `${usage.memoryUsage.heapUsed}MB`,
        threshold: `${this.thresholds.maxHeapUsage}MB`
      });
      
      // Trigger immediate cleanup
      this.performCleanup();
    }

    if (usage.memoryUsage.rss > this.thresholds.maxMemoryUsage) {
      console.warn('[ResourceManager] High RSS memory usage detected:', {
        rss: `${usage.memoryUsage.rss}MB`,
        threshold: `${this.thresholds.maxMemoryUsage}MB`
      });
    }
  }

  private cleanupWeakRefs(): void {
    const initialSize = this.weakRefs.size;
    const toDelete: WeakRef<any>[] = [];
    
    for (const ref of this.weakRefs) {
      if (ref.deref() === undefined) {
        toDelete.push(ref);
      }
    }
    
    for (const ref of toDelete) {
      this.weakRefs.delete(ref);
    }
    
    if (toDelete.length > 0) {
      console.log(`[ResourceManager] Cleaned up ${toDelete.length} weak references`);
    }
  }

  private cleanupResourceCache(): void {
    const initialSize = this.resourceCache.size;
    
    // Remove old or unused resources (simple LRU-like cleanup)
    if (this.resourceCache.size > 50) {
      const keysToDelete = Array.from(this.resourceCache.keys()).slice(0, 10);
      for (const key of keysToDelete) {
        this.resourceCache.delete(key);
      }
      console.log(`[ResourceManager] Cleaned up ${keysToDelete.length} cached resources`);
    }
  }

  private cleanupGlobalSandboxData(): void {
    try {
      // Clean up global sandbox files if they exist and are too large
      if ((global as any).sandboxFiles && Array.isArray((global as any).sandboxFiles)) {
        const files = (global as any).sandboxFiles;
        if (files.length > 50) {
          (global as any).sandboxFiles = files.slice(-25); // Keep only last 25
          console.log('[ResourceManager] Cleaned up global sandbox files');
        }
      }

      // Clean up other global sandbox data
      if ((global as any).sandboxData && typeof (global as any).sandboxData === 'object') {
        const data = (global as any).sandboxData;
        if (Object.keys(data).length > 20) {
          // Keep only essential data
          const essential = ['id', 'url', 'status', 'lastUsed'];
          const cleaned: any = {};
          for (const key of essential) {
            if (key in data) {
              cleaned[key] = data[key];
            }
          }
          (global as any).sandboxData = cleaned;
          console.log('[ResourceManager] Cleaned up global sandbox data');
        }
      }
    } catch (error) {
      console.error('[ResourceManager] Error cleaning global sandbox data:', error);
    }
  }

  private cleanupResourceHistory(): void {
    // Keep only last 50 resource usage entries
    if (this.resourceUsageHistory.length > 50) {
      this.resourceUsageHistory = this.resourceUsageHistory.slice(-50);
    }
  }

  private setupProcessListeners(): void {
    // Handle process warnings
    process.on('warning', (warning) => {
      if (warning.name === 'MaxListenersExceededWarning') {
        console.warn('[ResourceManager] Memory leak detected - too many event listeners:', warning.message);
        // Trigger cleanup
        this.performCleanup();
      }
    });

    // Handle uncaught exceptions
    process.on('uncaughtException', (error) => {
      console.error('[ResourceManager] Uncaught exception detected:', error);
      // Perform emergency cleanup
      this.performCleanup();
    });

    // Handle unhandled promise rejections
    process.on('unhandledRejection', (reason, promise) => {
      console.error('[ResourceManager] Unhandled promise rejection:', reason);
      // Perform cleanup to prevent memory leaks
      this.performCleanup();
    });
  }
}

// Export singleton instance
export const resourceManager = ResourceManager.getInstance();