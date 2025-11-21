import { NextRequest, NextResponse } from 'next/server';
import { SandboxManager } from '@/lib/sandbox-manager';

export async function GET(request: NextRequest) {
  try {
    const { searchParams } = new URL(request.url);
    const action = searchParams.get('action');

    switch (action) {
      case 'info':
        const lifecycleInfo = SandboxManager.getLifecycleInfo();
        return NextResponse.json({
          success: true,
          data: lifecycleInfo
        });

      case 'validate':
        const validationResult = await SandboxManager.validateAndCleanPool();
        return NextResponse.json({
          success: true,
          data: validationResult,
          message: `Pool validation completed: ${validationResult.validated} healthy, ${validationResult.removed} removed`
        });

      case 'stats':
        const poolStats = SandboxManager.getPoolStats();
        return NextResponse.json({
          success: true,
          data: poolStats
        });

      default:
        return NextResponse.json({
          success: false,
          error: 'Invalid action. Use: info, validate, or stats'
        }, { status: 400 });
    }
  } catch (error) {
    console.error('[sandbox-lifecycle] Error:', error);
    return NextResponse.json({
      success: false,
      error: 'Failed to process lifecycle request',
      details: error instanceof Error ? error.message : 'Unknown error'
    }, { status: 500 });
  }
}

export async function POST(request: NextRequest) {
  try {
    const { action } = await request.json();

    switch (action) {
      case 'cleanup':
        const cleanupResult = await SandboxManager.performFullCleanup();
        return NextResponse.json({
          success: true,
          data: cleanupResult,
          message: `Full cleanup completed: ${cleanupResult.cleaned} sandboxes cleaned, ${cleanupResult.errors.length} errors`
        });

      case 'validate':
        const validationResult = await SandboxManager.validateAndCleanPool();
        return NextResponse.json({
          success: true,
          data: validationResult,
          message: `Pool validation completed: ${validationResult.validated} healthy, ${validationResult.removed} removed`
        });

      default:
        return NextResponse.json({
          success: false,
          error: 'Invalid action. Use: cleanup or validate'
        }, { status: 400 });
    }
  } catch (error) {
    console.error('[sandbox-lifecycle] Error:', error);
    return NextResponse.json({
      success: false,
      error: 'Failed to process lifecycle request',
      details: error instanceof Error ? error.message : 'Unknown error'
    }, { status: 500 });
  }
}