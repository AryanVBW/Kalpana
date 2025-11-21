import { NextResponse } from 'next/server';
import { SandboxManager, getUserFriendlyErrorMessage } from '@/lib/sandbox-manager';
import { connectionMonitor } from '@/lib/connection-monitor';

declare global {
  var activeSandbox: any;
  var sandboxData: any;
  var existingFiles: Set<string>;
}

export async function GET(request: Request) {
  try {
    const url = new URL(request.url);
    const sandboxId = url.searchParams.get('sandboxId');
    const performHealthCheck = url.searchParams.get('healthCheck') === 'true';
    
    // Get current status without health check first
    const currentStatus = SandboxManager.getSandboxStatus();
    const lifecycleInfo = SandboxManager.getLifecycleInfo();
    
    let sandboxHealthy = false;
    let sandboxInfo = null;
    let healthCheckPerformed = false;
    
    // Perform automatic pool validation if pool has unhealthy entries
    let validationResult = null;
    const hasUnhealthyEntries = lifecycleInfo.poolInfo.entries.some(entry => !entry.isHealthy);
    if (hasUnhealthyEntries) {
      console.log('[sandbox-status] Detected unhealthy entries, performing automatic validation');
      validationResult = await SandboxManager.validateAndCleanPool();
    }
    
    // If we have a sandbox and health check is requested, perform it
    if (currentStatus.active && performHealthCheck) {
      try {
        console.log('[sandbox-status] Performing health check...');
        const connectionResult = await SandboxManager.ensureSandboxConnection(sandboxId || undefined);
        
        if (connectionResult.success) {
          sandboxHealthy = true;
          healthCheckPerformed = true;
          sandboxInfo = {
            sandboxId: global.sandboxData?.sandboxId,
            url: global.sandboxData?.url,
            filesTracked: global.existingFiles ? Array.from(global.existingFiles) : [],
            lastHealthCheck: new Date().toISOString(),
            healthCheckPerformed: true,
            retryCount: connectionResult.retryCount || 0,
            message: connectionResult.retryCount && connectionResult.retryCount > 0 
              ? `Connection restored after ${connectionResult.retryCount} attempts`
              : 'Sandbox is healthy and responsive'
          };
        } else {
          console.log('[sandbox-status] Health check failed, sandbox may be expired');
          sandboxHealthy = false;
          const errorInfo = getUserFriendlyErrorMessage(
            connectionResult.error || 'Health check failed',
            connectionResult.retryCount,
            connectionResult.lastAttemptTime
          );
          sandboxInfo = {
            sandboxId: currentStatus.sandboxId,
            url: currentStatus.url,
            filesTracked: global.existingFiles ? Array.from(global.existingFiles) : [],
            lastHealthCheck: new Date().toISOString(),
            healthCheckPerformed: true,
            healthCheckError: connectionResult.error,
            userMessage: errorInfo.message,
            suggestion: errorInfo.suggestion,
            severity: errorInfo.severity,
            canRetry: errorInfo.canRetry,
            retryCount: connectionResult.retryCount || 0
          };
        }
      } catch (error) {
        console.error('[sandbox-status] Health check failed:', error);
        sandboxHealthy = false;
        const errorMessage = error instanceof Error ? error.message : String(error);
        const errorInfo = getUserFriendlyErrorMessage(errorMessage);
        sandboxInfo = {
          sandboxId: currentStatus.sandboxId,
          url: currentStatus.url,
          filesTracked: global.existingFiles ? Array.from(global.existingFiles) : [],
          lastHealthCheck: new Date().toISOString(),
          healthCheckPerformed: true,
          healthCheckError: errorMessage,
          userMessage: errorInfo.message,
          suggestion: errorInfo.suggestion,
          severity: errorInfo.severity,
          canRetry: errorInfo.canRetry
        };
      }
    } else if (currentStatus.active) {
      // Sandbox exists but no health check requested
      sandboxHealthy = true; // Assume healthy if it exists
      sandboxInfo = {
        sandboxId: currentStatus.sandboxId,
        url: currentStatus.url,
        filesTracked: global.existingFiles ? Array.from(global.existingFiles) : [],
        lastHealthCheck: null,
        healthCheckPerformed: false
      };
    }
    
    const message = sandboxHealthy 
      ? (healthCheckPerformed ? 'Sandbox is active and healthy (verified)' : 'Sandbox is active')
      : currentStatus.active 
        ? 'Sandbox exists but health check failed' 
        : 'No active sandbox';
    
    const poolStats = SandboxManager.getPoolStats();
    
    // Get monitoring status
    const monitoringStatus = connectionMonitor.getMonitoringStatus();
    const activeAlerts = connectionMonitor.getActiveAlerts();
    
    return NextResponse.json({
      success: true,
      active: currentStatus.active,
      healthy: sandboxHealthy,
      sandboxData: sandboxInfo,
      poolStats,
      lifecycleInfo,
      autoValidation: validationResult ? {
        performed: true,
        result: validationResult
      } : { performed: false },
      monitoring: {
        isActive: monitoringStatus.isActive,
        metrics: monitoringStatus.metrics,
        activeAlerts: activeAlerts.length,
        recentAlerts: monitoringStatus.recentAlerts
      },
      message
    });
    
  } catch (error) {
    console.error('[sandbox-status] Error:', error);
    return NextResponse.json({ 
      success: false,
      active: false,
      error: (error as Error).message 
    }, { status: 500 });
  }
}