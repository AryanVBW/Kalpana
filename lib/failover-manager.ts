/**
 * Failover Management System for E2B Sandbox Operations
 * Provides automatic failover, backup sandbox mechanisms, and disaster recovery
 */

import { metricsLogger, MetricType, LogLevel } from './metrics-logger';
import { CircuitBreakerManager } from './circuit-breaker';
import { resourceManager } from './resource-manager';

export interface FailoverConfig {
  maxRetries: number;
  retryDelay: number;
  backupPoolSize: number;
  healthCheckInterval: number;
  failoverThreshold: number;
  recoveryTimeout: number;
}

export interface BackupSandbox {
  id: string;
  status: 'ready' | 'active' | 'failed' | 'recovering';
  createdAt: number;
  lastHealthCheck: number;
  failureCount: number;
  region?: string;
}

export interface FailoverEvent {
  timestamp: number;
  primaryId: string;
  backupId: string;
  reason: string;
  duration: number;
  success: boolean;
}

export class FailoverManager {
  private static instance: FailoverManager;
  private backupPool: Map<string, BackupSandbox> = new Map();
  private failoverHistory: FailoverEvent[] = [];
  private healthCheckInterval: NodeJS.Timeout | null = null;
  private isFailoverInProgress: boolean = false;
  private primarySandboxId: string | null = null;
  private activeSandboxId: string | null = null;
  
  private readonly config: FailoverConfig = {
    maxRetries: 3,
    retryDelay: 2000,
    backupPoolSize: 2,
    healthCheckInterval: 10000, // 10 seconds
    failoverThreshold: 3, // failures before failover
    recoveryTimeout: 30000 // 30 seconds
  };

  private constructor() {
    this.startHealthChecking();
    this.setupProcessListeners();
  }

  static getInstance(): FailoverManager {
    if (!FailoverManager.instance) {
      FailoverManager.instance = new FailoverManager();
    }
    return FailoverManager.instance;
  }

  /**
   * Initialize backup sandbox pool
   */
  async initializeBackupPool(): Promise<void> {
    try {
      metricsLogger.log(LogLevel.INFO, 'Initializing backup sandbox pool', 'FailoverManager', 'init-backup-pool');
      
      for (let i = 0; i < this.config.backupPoolSize; i++) {
        await this.createBackupSandbox();
      }
      
      metricsLogger.recordMetric('failover.backup_pool.initialized', MetricType.GAUGE, this.backupPool.size);
      metricsLogger.log(LogLevel.INFO, `Backup pool initialized with ${this.backupPool.size} sandboxes`, 'FailoverManager', 'init-backup-pool');
    } catch (error) {
      metricsLogger.log(LogLevel.ERROR, 'Failed to initialize backup pool', 'FailoverManager', 'init-backup-pool', {}, error as Error);
      throw error;
    }
  }

  /**
   * Create a backup sandbox
   */
  private async createBackupSandbox(): Promise<string> {
    const sandboxId = `backup-${Date.now()}-${Math.random().toString(36).substr(2, 9)}`;
    
    try {
      // Simulate sandbox creation (replace with actual E2B sandbox creation)
      const backup: BackupSandbox = {
        id: sandboxId,
        status: 'ready',
        createdAt: Date.now(),
        lastHealthCheck: Date.now(),
        failureCount: 0
      };
      
      this.backupPool.set(sandboxId, backup);
      metricsLogger.recordMetric('failover.backup_sandbox.created', MetricType.COUNTER, 1, { sandboxId });
      
      return sandboxId;
    } catch (error) {
      metricsLogger.log(LogLevel.ERROR, `Failed to create backup sandbox: ${sandboxId}`, 'FailoverManager', 'create-backup', {}, error as Error);
      throw error;
    }
  }

  /**
   * Register primary sandbox
   */
  registerPrimarySandbox(sandboxId: string): void {
    this.primarySandboxId = sandboxId;
    this.activeSandboxId = sandboxId;
    metricsLogger.log(LogLevel.INFO, `Primary sandbox registered: ${sandboxId}`, 'FailoverManager', 'register-primary');
  }

  /**
   * Trigger failover to backup sandbox
   */
  async triggerFailover(reason: string): Promise<string | null> {
    if (this.isFailoverInProgress) {
      metricsLogger.log(LogLevel.WARN, 'Failover already in progress', 'FailoverManager', 'trigger-failover');
      return null;
    }

    this.isFailoverInProgress = true;
    const startTime = Date.now();
    
    try {
      metricsLogger.log(LogLevel.WARN, `Triggering failover: ${reason}`, 'FailoverManager', 'trigger-failover');
      
      // Find available backup sandbox
      const backupSandbox = this.getAvailableBackup();
      if (!backupSandbox) {
        throw new Error('No available backup sandbox');
      }
      
      // Perform failover
      const success = await this.performFailover(backupSandbox.id, reason);
      
      const duration = Date.now() - startTime;
      const failoverEvent: FailoverEvent = {
        timestamp: startTime,
        primaryId: this.primarySandboxId || 'unknown',
        backupId: backupSandbox.id,
        reason,
        duration,
        success
      };
      
      this.failoverHistory.push(failoverEvent);
      
      if (success) {
        this.activeSandboxId = backupSandbox.id;
        metricsLogger.recordMetric('failover.success', MetricType.COUNTER, 1, { reason, duration: duration.toString() });
        metricsLogger.log(LogLevel.INFO, `Failover completed successfully to ${backupSandbox.id}`, 'FailoverManager', 'trigger-failover');
        
        // Create new backup to replace the one we used
        setTimeout(() => this.createBackupSandbox(), 1000);
        
        return backupSandbox.id;
      } else {
        throw new Error('Failover operation failed');
      }
    } catch (error) {
      metricsLogger.recordMetric('failover.failure', MetricType.COUNTER, 1, { reason });
      metricsLogger.log(LogLevel.ERROR, `Failover failed: ${reason}`, 'FailoverManager', 'trigger-failover', {}, error as Error);
      return null;
    } finally {
      this.isFailoverInProgress = false;
    }
  }

  /**
   * Perform the actual failover operation
   */
  private async performFailover(backupId: string, reason: string): Promise<boolean> {
    try {
      const backup = this.backupPool.get(backupId);
      if (!backup) {
        throw new Error(`Backup sandbox not found: ${backupId}`);
      }
      
      // Update backup status
      backup.status = 'active';
      backup.lastHealthCheck = Date.now();
      
      // Simulate failover process (replace with actual implementation)
      await new Promise(resolve => setTimeout(resolve, 1000));
      
      // Update global state to point to backup
      if (typeof global !== 'undefined') {
        (global as any).activeSandbox = backupId;
      }
      
      metricsLogger.log(LogLevel.INFO, `Failover operation completed for ${backupId}`, 'FailoverManager', 'perform-failover');
      return true;
    } catch (error) {
      metricsLogger.log(LogLevel.ERROR, `Failover operation failed for ${backupId}`, 'FailoverManager', 'perform-failover', {}, error as Error);
      return false;
    }
  }

  /**
   * Get available backup sandbox
   */
  private getAvailableBackup(): BackupSandbox | null {
    for (const backup of this.backupPool.values()) {
      if (backup.status === 'ready' && backup.failureCount < this.config.maxRetries) {
        return backup;
      }
    }
    return null;
  }

  /**
   * Check health of backup sandboxes
   */
  private async checkBackupHealth(): Promise<void> {
    const healthyBackups = [];
    const unhealthyBackups = [];
    
    for (const [id, backup] of this.backupPool.entries()) {
      try {
        // Simulate health check (replace with actual implementation)
        const isHealthy = await this.performHealthCheck(id);
        
        if (isHealthy) {
          backup.lastHealthCheck = Date.now();
          backup.failureCount = 0;
          healthyBackups.push(id);
        } else {
          backup.failureCount++;
          unhealthyBackups.push(id);
          
          if (backup.failureCount >= this.config.failoverThreshold) {
            backup.status = 'failed';
            metricsLogger.log(LogLevel.WARN, `Backup sandbox marked as failed: ${id}`, 'FailoverManager', 'health-check');
          }
        }
      } catch (error) {
        backup.failureCount++;
        unhealthyBackups.push(id);
        metricsLogger.log(LogLevel.ERROR, `Health check failed for backup ${id}`, 'FailoverManager', 'health-check', {}, error as Error);
      }
    }
    
    metricsLogger.recordMetric('failover.backup_pool.healthy', MetricType.GAUGE, healthyBackups.length);
    metricsLogger.recordMetric('failover.backup_pool.unhealthy', MetricType.GAUGE, unhealthyBackups.length);
    
    // Replace failed backups
    await this.replaceFailedBackups();
  }

  /**
   * Perform health check on a sandbox
   */
  private async performHealthCheck(sandboxId: string): Promise<boolean> {
    try {
      // Simulate health check (replace with actual E2B health check)
      await new Promise(resolve => setTimeout(resolve, 100));
      return Math.random() > 0.1; // 90% success rate for simulation
    } catch (error) {
      return false;
    }
  }

  /**
   * Replace failed backup sandboxes
   */
  private async replaceFailedBackups(): Promise<void> {
    const failedBackups = Array.from(this.backupPool.entries())
      .filter(([_, backup]) => backup.status === 'failed');
    
    for (const [id, _] of failedBackups) {
      try {
        this.backupPool.delete(id);
        await this.createBackupSandbox();
        metricsLogger.log(LogLevel.INFO, `Replaced failed backup sandbox: ${id}`, 'FailoverManager', 'replace-backup');
      } catch (error) {
        metricsLogger.log(LogLevel.ERROR, `Failed to replace backup sandbox: ${id}`, 'FailoverManager', 'replace-backup', {}, error as Error);
      }
    }
  }

  /**
   * Get available failover sandbox
   */
  async getFailoverSandbox(): Promise<any | null> {
    const availableBackup = this.getAvailableBackup();
    if (!availableBackup) {
      return null;
    }
    
    // Simulate returning a sandbox object (replace with actual E2B sandbox)
    return {
      id: availableBackup.id,
      runCode: async (code: string) => {
        // Simulate code execution
        return { success: true, output: 'Executed on failover sandbox' };
      },
      kill: async () => {
        availableBackup.status = 'failed';
      }
    };
  }

  /**
   * Get failover status
   */
  getFailoverStatus(): {
    isFailoverActive: boolean;
    activeSandboxId: string | null;
    backupPoolSize: number;
    healthyBackups: number;
    recentFailovers: FailoverEvent[];
  } {
    const healthyBackups = Array.from(this.backupPool.values())
      .filter(backup => backup.status === 'ready').length;
    
    return {
      isFailoverActive: this.activeSandboxId !== this.primarySandboxId,
      activeSandboxId: this.activeSandboxId,
      backupPoolSize: this.backupPool.size,
      healthyBackups,
      recentFailovers: this.failoverHistory.slice(-10)
    };
  }

  /**
   * Attempt to recover primary sandbox
   */
  async attemptPrimaryRecovery(): Promise<boolean> {
    if (!this.primarySandboxId || this.activeSandboxId === this.primarySandboxId) {
      return true;
    }
    
    try {
      metricsLogger.log(LogLevel.INFO, 'Attempting primary sandbox recovery', 'FailoverManager', 'primary-recovery');
      
      // Simulate primary recovery (replace with actual implementation)
      const isHealthy = await this.performHealthCheck(this.primarySandboxId);
      
      if (isHealthy) {
        this.activeSandboxId = this.primarySandboxId;
        metricsLogger.recordMetric('failover.recovery.success', MetricType.COUNTER, 1);
        metricsLogger.log(LogLevel.INFO, 'Primary sandbox recovery successful', 'FailoverManager', 'primary-recovery');
        return true;
      }
    } catch (error) {
      metricsLogger.log(LogLevel.ERROR, 'Primary sandbox recovery failed', 'FailoverManager', 'primary-recovery', {}, error as Error);
    }
    
    metricsLogger.recordMetric('failover.recovery.failure', MetricType.COUNTER, 1);
    return false;
  }

  /**
   * Start health checking
   */
  private startHealthChecking(): void {
    this.healthCheckInterval = setInterval(async () => {
      await this.checkBackupHealth();
      
      // Attempt primary recovery if we're in failover mode
      if (this.activeSandboxId !== this.primarySandboxId) {
        await this.attemptPrimaryRecovery();
      }
    }, this.config.healthCheckInterval);
  }

  /**
   * Setup process listeners for graceful shutdown
   */
  private setupProcessListeners(): void {
    const cleanup = () => {
      this.shutdown();
    };
    
    process.on('SIGTERM', cleanup);
    process.on('SIGINT', cleanup);
    process.on('uncaughtException', (error) => {
      metricsLogger.log(LogLevel.CRITICAL, 'Uncaught exception in FailoverManager', 'FailoverManager', 'error', {}, error);
      cleanup();
    });
  }

  /**
   * Shutdown failover manager
   */
  shutdown(): void {
    if (this.healthCheckInterval) {
      clearInterval(this.healthCheckInterval);
      this.healthCheckInterval = null;
    }
    
    metricsLogger.log(LogLevel.INFO, 'FailoverManager shutdown completed', 'FailoverManager', 'shutdown');
  }
}

// Export singleton instance
export const failoverManager = FailoverManager.getInstance();