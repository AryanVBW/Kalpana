import { NextRequest, NextResponse } from 'next/server';
import { metricsLogger } from '@/lib/metrics-logger';
import { SandboxManager } from '@/lib/sandbox-manager';
import { CircuitBreakerManager } from '@/lib/circuit-breaker';
import { healthChecker } from '@/lib/health-checker';
import { connectionMonitor } from '@/lib/connection-monitor';

export async function GET(request: NextRequest) {
  try {
    const { searchParams } = new URL(request.url);
    const format = searchParams.get('format') || 'json';
    const timeRange = searchParams.get('timeRange') ? parseInt(searchParams.get('timeRange')!) : undefined;
    const component = searchParams.get('component');

    // Handle different monitoring endpoints
    if (component === 'metrics') {
      const metrics = metricsLogger.getMetricsSummary(timeRange);
      
      if (format === 'prometheus') {
        return new NextResponse(metricsLogger.exportMetrics('prometheus'), {
          headers: {
            'Content-Type': 'text/plain; version=0.0.4; charset=utf-8'
          }
        });
      }
      
      return NextResponse.json({
        success: true,
        data: metrics,
        timestamp: Date.now()
      });
    }

    if (component === 'health') {
      const systemHealth = metricsLogger.getSystemHealth();
      const sandboxHealth = await healthChecker.performHealthCheck();
      const circuitBreakerStatus = CircuitBreakerManager.getAllMetrics();
      
      return NextResponse.json({
        success: true,
        data: {
          system: systemHealth,
          sandbox: sandboxHealth,
          circuitBreakers: circuitBreakerStatus,
          timestamp: Date.now()
        }
      });
    }

    if (component === 'performance') {
      const performanceTrends = metricsLogger.getPerformanceTrends();
      const lifecycleInfo = SandboxManager.getLifecycleInfo();
      const connectionStats = connectionMonitor.getMonitoringStatus();
      
      return NextResponse.json({
        success: true,
        data: {
          trends: performanceTrends,
          lifecycle: lifecycleInfo,
          connections: connectionStats,
          timestamp: Date.now()
        }
      });
    }

    if (component === 'logs') {
      const level = searchParams.get('level') as any;
      const count = searchParams.get('count') ? parseInt(searchParams.get('count')!) : 100;
      const logs = metricsLogger.getRecentLogs(count, level);
      
      return NextResponse.json({
        success: true,
        data: {
          logs,
          count: logs.length,
          timestamp: Date.now()
        }
      });
    }

    // Default: return comprehensive monitoring dashboard data
    const dashboardData = {
      systemHealth: metricsLogger.getSystemHealth(),
      metrics: metricsLogger.getMetricsSummary(timeRange),
      performance: {
        trends: metricsLogger.getPerformanceTrends().slice(-10), // Last 10 entries
        lifecycle: SandboxManager.getLifecycleInfo(),
        connections: connectionMonitor.getMonitoringStatus()
      },
      circuitBreakers: CircuitBreakerManager.getAllMetrics(),
      recentLogs: metricsLogger.getRecentLogs(50), // Last 50 logs
      timestamp: Date.now()
    };

    return NextResponse.json({
      success: true,
      data: dashboardData
    });

  } catch (error) {
    console.error('Monitoring API error:', error);
    
    return NextResponse.json(
      {
        success: false,
        error: 'Failed to retrieve monitoring data',
        message: error instanceof Error ? error.message : 'Unknown error'
      },
      { status: 500 }
    );
  }
}

export async function POST(request: NextRequest) {
  try {
    const body = await request.json();
    const { action, component, data } = body;

    if (action === 'reset-metrics') {
      // Reset specific component metrics
      if (component === 'circuit-breakers') {
        CircuitBreakerManager.resetAll();
        return NextResponse.json({
          success: true,
          message: 'Circuit breakers reset successfully'
        });
      }
      
      if (component === 'connection-monitor') {
        connectionMonitor.resetMetrics();
        return NextResponse.json({
          success: true,
          message: 'Connection monitor reset successfully'
        });
      }
      
      return NextResponse.json(
        {
          success: false,
          error: 'Invalid component for reset action'
        },
        { status: 400 }
      );
    }

    if (action === 'trigger-cleanup') {
      // Trigger manual cleanup operations
      const cleanupResult = await SandboxManager.performFullCleanup();
      
      return NextResponse.json({
        success: true,
        data: cleanupResult,
        message: 'Cleanup operation completed'
      });
    }

    if (action === 'health-check') {
      // Trigger manual health check
      const healthResult = await healthChecker.performHealthCheck();
      
      return NextResponse.json({
        success: true,
        data: healthResult,
        message: 'Health check completed'
      });
    }

    return NextResponse.json(
      {
        success: false,
        error: 'Invalid action'
      },
      { status: 400 }
    );

  } catch (error) {
    console.error('Monitoring API POST error:', error);
    
    return NextResponse.json(
      {
        success: false,
        error: 'Failed to process monitoring action',
        message: error instanceof Error ? error.message : 'Unknown error'
      },
      { status: 500 }
    );
  }
}