import { NextResponse } from 'next/server';
import { SandboxFactory } from '@/lib/sandbox/factory';
import type { SandboxState } from '@/types/sandbox';
import { appConfig } from '@/config/app.config';
import { SandboxManager, getUserFriendlyErrorMessage } from '@/lib/sandbox-manager';
import { CircuitBreakerManager } from '@/lib/circuit-breaker';

// Store active sandbox globally
declare global {
  var activeSandbox: any;
  var sandboxData: any;
  var existingFiles: Set<string>;
  var sandboxState: SandboxState;
}

export async function POST() {
  const creationBreaker = CircuitBreakerManager.getBreaker('sandbox-creation');

  try {
    return await creationBreaker.execute(
      async () => {
        return await createSandboxInternal();
      },
      async () => {
        // Fallback: return cached sandbox if available and healthy
        if (global.activeSandbox && global.sandboxData) {
          console.log('[create-ai-sandbox] Circuit breaker fallback: using existing sandbox');
          return NextResponse.json({
            success: true,
            sandboxId: global.sandboxData.sandboxId,
            url: global.sandboxData.url,
            message: 'Using existing sandbox (circuit breaker active)',
            cached: true
          });
        }

        // No fallback available - provide empty string for sandboxId to satisfy types
        return NextResponse.json({
          success: false,
          sandboxId: '',  // Changed from null to empty string for type compatibility
          url: '',
          message: 'Sandbox creation temporarily unavailable. Please try again later.',
          error: 'Sandbox creation temporarily unavailable. Please try again later.',
          code: 'CIRCUIT_BREAKER_OPEN'
        }, { status: 503 });
      },
      'sandbox-creation'
    );
  } catch (error: any) {
    console.error('[create-ai-sandbox] Circuit breaker error:', error);
    return NextResponse.json({
      success: false,
      error: 'Service temporarily unavailable',
      details: error.message
    }, { status: 503 });
  }
}

async function createSandboxInternal() {
  let sandbox: any = null;

  try {
    console.log('[create-ai-sandbox] Creating base sandbox...');

    // Kill existing sandbox if any
    if (global.activeSandbox) {
      console.log('[create-ai-sandbox] Killing existing sandbox...');
      try {
        await global.activeSandbox.kill();
      } catch (e) {
        console.error('Failed to close existing sandbox:', e);
      }
      global.activeSandbox = null;
    }

    // Clear existing files tracking
    if (global.existingFiles) {
      global.existingFiles.clear();
    } else {
      global.existingFiles = new Set<string>();
    }

    // Create sandbox using provider factory (supports E2B and Vercel)
    console.log(`[create-ai-sandbox] Creating sandbox with provider...`);
    const provider = SandboxFactory.create();
    const sandboxInfo = await provider.createSandbox();

    const sandboxId = sandboxInfo.sandboxId;
    const host = sandboxInfo.url.replace('https://', '');

    console.log(`[create-ai-sandbox] Sandbox created: ${sandboxId}`);
    console.log(`[create-ai-sandbox] Sandbox host: ${host}`);

    // Set up Vite React app using provider
    console.log('[create-ai-sandbox] Setting up Vite React app...');
    await provider.setupViteApp();

    // Store provider globally (sandbox accessible via provider)
    global.activeSandbox = (provider as any).sandbox;  // Access internal sandbox for backward compatibility
    global.sandboxData = {
      sandboxId,
      url: `https://${host}`
    };

    // Add to connection pool for future reuse
    SandboxManager.addToPool((provider as any).sandbox, sandboxId);

    // Set extended timeout on the sandbox instance if method available
    if (typeof (provider as any).sandbox.setTimeout === 'function') {
      (provider as any).sandbox.setTimeout(appConfig.e2b.timeoutMs);
      console.log(`[create-ai-sandbox] Set sandbox timeout to ${appConfig.e2b.timeoutMinutes} minutes`);
    }

    // Initialize sandbox state
    global.sandboxState = {
      fileCache: {
        files: {},
        lastSync: Date.now(),
        sandboxId
      },
      sandbox: (provider as any).sandbox,
      sandboxData: {
        sandboxId,
        url: `https://${host}`
      }
    };

    // Track initial files
    global.existingFiles.add('src/App.jsx');
    global.existingFiles.add('src/main.jsx');
    global.existingFiles.add('src/index.css');
    global.existingFiles.add('index.html');
    global.existingFiles.add('package.json');
    global.existingFiles.add('vite.config.js');
    global.existingFiles.add('tailwind.config.js');
    global.existingFiles.add('postcss.config.js');

    console.log('[create-ai-sandbox] Sandbox ready at:', `https://${host}`);

    return NextResponse.json({
      success: true,
      sandboxId,
      url: `https://${host}`,
      message: 'Sandbox created and Vite React app initialized'
    });

  } catch (error) {
    console.error('[create-ai-sandbox] Error:', error);

    // Clean up on error via provider if available
    try {
      const provider = SandboxFactory.create();
      await provider.terminate();
    } catch (e) {
      console.error('Failed to cleanup provider on error:', e);
    }

    const errorMessage = error instanceof Error ? error.message : 'Failed to create sandbox';
    const errorInfo = getUserFriendlyErrorMessage(errorMessage);

    throw new Error(errorMessage);
  }
}