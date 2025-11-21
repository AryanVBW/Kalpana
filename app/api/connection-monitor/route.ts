import { NextRequest, NextResponse } from 'next/server';
import { connectionMonitor } from '@/lib/connection-monitor';

export async function GET(request: NextRequest) {
  try {
    const { searchParams } = new URL(request.url);
    const action = searchParams.get('action');

    switch (action) {
      case 'status':
        const status = connectionMonitor.getMonitoringStatus();
        return NextResponse.json({
          success: true,
          data: status
        });

      case 'alerts':
        const activeAlerts = connectionMonitor.getActiveAlerts();
        return NextResponse.json({
          success: true,
          data: {
            activeAlerts,
            count: activeAlerts.length
          }
        });

      case 'metrics':
        const monitoringStatus = connectionMonitor.getMonitoringStatus();
        return NextResponse.json({
          success: true,
          data: {
            metrics: monitoringStatus.metrics,
            isActive: monitoringStatus.isActive
          }
        });

      default:
        const fullStatus = connectionMonitor.getMonitoringStatus();
        return NextResponse.json({
          success: true,
          data: fullStatus
        });
    }
  } catch (error) {
    console.error('[connection-monitor] Error:', error);
    return NextResponse.json({
      success: false,
      error: 'Failed to get monitoring data',
      details: error instanceof Error ? error.message : 'Unknown error'
    }, { status: 500 });
  }
}

export async function POST(request: NextRequest) {
  try {
    const { action, alertId } = await request.json();

    switch (action) {
      case 'start':
        connectionMonitor.startMonitoring();
        return NextResponse.json({
          success: true,
          message: 'Connection monitoring started'
        });

      case 'stop':
        connectionMonitor.stopMonitoring();
        return NextResponse.json({
          success: true,
          message: 'Connection monitoring stopped'
        });

      case 'resolve-alert':
        if (!alertId) {
          return NextResponse.json({
            success: false,
            error: 'Alert ID is required'
          }, { status: 400 });
        }
        
        const resolved = connectionMonitor.resolveAlert(alertId);
        return NextResponse.json({
          success: resolved,
          message: resolved ? 'Alert resolved' : 'Alert not found'
        });

      case 'clear-alerts':
        connectionMonitor.clearAllAlerts();
        return NextResponse.json({
          success: true,
          message: 'All alerts cleared'
        });

      case 'reset-metrics':
        connectionMonitor.resetMetrics();
        return NextResponse.json({
          success: true,
          message: 'Metrics reset'
        });

      default:
        return NextResponse.json({
          success: false,
          error: 'Invalid action. Use: start, stop, resolve-alert, clear-alerts, or reset-metrics'
        }, { status: 400 });
    }
  } catch (error) {
    console.error('[connection-monitor] Error:', error);
    return NextResponse.json({
      success: false,
      error: 'Failed to process monitoring request',
      details: error instanceof Error ? error.message : 'Unknown error'
    }, { status: 500 });
  }
}