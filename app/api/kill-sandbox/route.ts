import { NextResponse } from 'next/server';
import { SandboxManager } from '@/lib/sandbox-manager';

declare global {
  var activeSandbox: any;
  var sandboxData: any;
  var existingFiles: Set<string>;
}

export async function POST() {
  try {
    console.log('[kill-sandbox] Killing active sandbox...');
    
    const currentSandboxId = global.sandboxData?.sandboxId;
    let sandboxKilled = false;
    
    // Get pool stats before cleanup
    const poolStatsBefore = SandboxManager.getPoolStats();
    
    // Kill existing sandbox if any
    if (global.activeSandbox) {
      try {
        await global.activeSandbox.close();
        sandboxKilled = true;
        console.log('[kill-sandbox] Sandbox closed successfully');
      } catch (e) {
        console.error('[kill-sandbox] Failed to close sandbox:', e);
        // Still mark as killed since we're clearing it anyway
        sandboxKilled = true;
      }
    }
    
    // Use SandboxManager to clear sandbox state and pool
    SandboxManager.clearSandbox();
    
    // Clear existing files tracking
    if (global.existingFiles) {
      global.existingFiles.clear();
    }
    
    // Clear sandbox data
    global.sandboxData = null;
    
    // Get pool stats after cleanup
    const poolStatsAfter = SandboxManager.getPoolStats();
    
    return NextResponse.json({
      success: true,
      sandboxKilled,
      sandboxId: currentSandboxId,
      poolStatsBefore,
      poolStatsAfter,
      message: 'Sandbox and connection pool cleaned up successfully'
    });
    
  } catch (error) {
    console.error('[kill-sandbox] Error:', error);
    return NextResponse.json(
      { 
        success: false, 
        error: (error as Error).message 
      }, 
      { status: 500 }
    );
  }
}