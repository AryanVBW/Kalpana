import { NextResponse } from 'next/server';
import { healthChecker } from '@/lib/health-checker';
import { getUserFriendlyErrorMessage } from '@/lib/sandbox-manager';

/**
 * GET /api/health
 * Returns comprehensive system health status
 */
export async function GET() {
  try {
    const health = await healthChecker.performHealthCheck();
    
    return NextResponse.json({
      success: true,
      data: {
        overall: health.overall,
        timestamp: health.timestamp,
        components: health.components.map(component => ({
          name: component.component,
          status: component.status,
          error: component.error,
          details: component.details
        })),
        metrics: {
          uptime: process.uptime(),
          memoryUsage: process.memoryUsage(),
          nodeVersion: process.version
        }
      }
    });
  } catch (error: any) {
    console.error('[Health API] Error getting system health:', error);
    
    return NextResponse.json(
      {
        success: false,
        error: getUserFriendlyErrorMessage(error.message || 'Unknown error'),
        data: {
          overall: 'unhealthy',
          timestamp: Date.now(),
          components: [],
          error: 'Health check system unavailable'
        }
      },
      { status: 500 }
    );
  }
}

/**
 * POST /api/health/recover
 * Triggers manual recovery for specific components
 */
export async function POST(request: Request) {
  try {
    const { component } = await request.json();
    
    if (!component) {
      return NextResponse.json(
        {
          success: false,
          error: 'Component name is required'
        },
        { status: 400 }
      );
    }
    
    const validComponents = ['sandbox', 'memory', 'circuitBreaker'];
    if (!validComponents.includes(component)) {
      return NextResponse.json(
        {
          success: false,
          error: `Invalid component. Valid components: ${validComponents.join(', ')}`
        },
        { status: 400 }
      );
    }
    
    const success = await healthChecker.triggerAutoRecovery(component);
    
    return NextResponse.json({
      success,
      data: {
        component,
        recovered: success,
        timestamp: Date.now()
      }
    });
  } catch (error: any) {
    console.error('[Health API] Error triggering recovery:', error);
    
    return NextResponse.json(
      {
        success: false,
        error: getUserFriendlyErrorMessage(error.message || 'Unknown error')
      },
      { status: 500 }
    );
  }
}