/**
 * Comprehensive error handling system with graceful degradation
 * Provides centralized error management, retry logic, and fallback mechanisms
 */

export enum ErrorSeverity {
  LOW = 'low',
  MEDIUM = 'medium',
  HIGH = 'high',
  CRITICAL = 'critical'
}

export enum ErrorCategory {
  NETWORK = 'network',
  SANDBOX = 'sandbox',
  VALIDATION = 'validation',
  SYSTEM = 'system',
  USER = 'user',
  CONNECTION = 'connection'
}

export interface ErrorContext {
  operation: string;
  component: string;
  userId?: string;
  sessionId?: string;
  timestamp: number;
  attempt?: number;
  sandboxId?: string;
  metadata?: Record<string, any>;
}

export interface ErrorInfo {
  code: string;
  message: string;
  severity: ErrorSeverity;
  category: ErrorCategory;
  context: ErrorContext;
  stack?: string;
  cause?: Error;
  retryable: boolean;
  maxRetries?: number;
  retryDelay?: number;
}

export interface RetryConfig {
  maxAttempts: number;
  baseDelay: number;
  maxDelay: number;
  backoffMultiplier: number;
  retryableErrors: string[];
}

export interface FallbackStrategy {
  name: string;
  execute: () => Promise<any>;
  condition?: (error: ErrorInfo) => boolean;
}

export class EnhancedError extends Error {
  public readonly code: string;
  public readonly severity: ErrorSeverity;
  public readonly category: ErrorCategory;
  public readonly context: ErrorContext;
  public readonly retryable: boolean;
  public readonly maxRetries?: number;
  public readonly retryDelay?: number;

  constructor(errorInfo: ErrorInfo) {
    super(errorInfo.message);
    this.name = 'EnhancedError';
    this.code = errorInfo.code;
    this.severity = errorInfo.severity;
    this.category = errorInfo.category;
    this.context = errorInfo.context;
    this.retryable = errorInfo.retryable;
    this.maxRetries = errorInfo.maxRetries;
    this.retryDelay = errorInfo.retryDelay;
    
    if (errorInfo.stack) {
      this.stack = errorInfo.stack;
    }
    
    if (errorInfo.cause) {
      this.cause = errorInfo.cause;
    }
  }

  toJSON() {
    return {
      name: this.name,
      code: this.code,
      message: this.message,
      severity: this.severity,
      category: this.category,
      context: this.context,
      retryable: this.retryable,
      maxRetries: this.maxRetries,
      retryDelay: this.retryDelay,
      stack: this.stack
    };
  }
}

export class ErrorHandler {
  private static instance: ErrorHandler;
  private errorHistory: Map<string, ErrorInfo[]> = new Map();
  private retryConfigs: Map<string, RetryConfig> = new Map();
  private fallbackStrategies: Map<string, FallbackStrategy[]> = new Map();
  private errorListeners: ((error: ErrorInfo) => void)[] = [];

  private readonly defaultRetryConfig: RetryConfig = {
    maxAttempts: 3,
    baseDelay: 1000,
    maxDelay: 10000,
    backoffMultiplier: 2,
    retryableErrors: [
      'NETWORK_ERROR',
      'TIMEOUT_ERROR',
      'SANDBOX_CONNECTION_ERROR',
      'TEMPORARY_FAILURE'
    ]
  };

  static getInstance(): ErrorHandler {
    if (!ErrorHandler.instance) {
      ErrorHandler.instance = new ErrorHandler();
    }
    return ErrorHandler.instance;
  }

  /**
   * Register retry configuration for specific operations
   */
  registerRetryConfig(operation: string, config: Partial<RetryConfig>): void {
    this.retryConfigs.set(operation, {
      ...this.defaultRetryConfig,
      ...config
    });
  }

  /**
   * Register fallback strategies for operations
   */
  registerFallbackStrategy(operation: string, strategy: FallbackStrategy): void {
    if (!this.fallbackStrategies.has(operation)) {
      this.fallbackStrategies.set(operation, []);
    }
    this.fallbackStrategies.get(operation)!.push(strategy);
  }

  /**
   * Add error listener for monitoring
   */
  addErrorListener(listener: (error: ErrorInfo) => void): void {
    this.errorListeners.push(listener);
  }

  /**
   * Handle error with retry and fallback logic
   */
  async handleError<T>(
    operation: () => Promise<T>,
    context: ErrorContext,
    options?: {
      retryConfig?: Partial<RetryConfig>;
      fallbackStrategies?: FallbackStrategy[];
      suppressThrow?: boolean;
    }
  ): Promise<T | null> {
    const retryConfig = {
      ...this.defaultRetryConfig,
      ...this.retryConfigs.get(context.operation),
      ...options?.retryConfig
    };

    let lastError: Error | null = null;
    let attempt = 0;

    while (attempt < retryConfig.maxAttempts) {
      try {
        attempt++;
        const result = await operation();
        
        // Success - clear any previous errors for this operation
        this.clearErrorHistory(context.operation);
        return result;
      } catch (error) {
        lastError = error as Error;
        const errorInfo = this.createErrorInfo(error as Error, context, attempt);
        
        // Log error
        this.logError(errorInfo);
        
        // Notify listeners
        this.errorListeners.forEach(listener => {
          try {
            listener(errorInfo);
          } catch (listenerError) {
            console.error('[ErrorHandler] Error in listener:', listenerError);
          }
        });

        // Check if error is retryable
        if (!this.isRetryable(errorInfo, retryConfig) || attempt >= retryConfig.maxAttempts) {
          break;
        }

        // Calculate delay with exponential backoff
        const delay = Math.min(
          retryConfig.baseDelay * Math.pow(retryConfig.backoffMultiplier, attempt - 1),
          retryConfig.maxDelay
        );

        console.log(`[ErrorHandler] Retrying ${context.operation} in ${delay}ms (attempt ${attempt}/${retryConfig.maxAttempts})`);
        await this.sleep(delay);
      }
    }

    // All retries failed, try fallback strategies
    const fallbackStrategies = options?.fallbackStrategies || this.fallbackStrategies.get(context.operation) || [];
    
    for (const strategy of fallbackStrategies) {
      try {
        if (!strategy.condition || strategy.condition(this.createErrorInfo(lastError!, context, attempt))) {
          console.log(`[ErrorHandler] Attempting fallback strategy: ${strategy.name}`);
          const result = await strategy.execute();
          
          // Log successful fallback
          console.log(`[ErrorHandler] Fallback strategy '${strategy.name}' succeeded`);
          return result;
        }
      } catch (fallbackError) {
        console.error(`[ErrorHandler] Fallback strategy '${strategy.name}' failed:`, fallbackError);
      }
    }

    // All strategies failed
    if (options?.suppressThrow) {
      return null;
    }

    const finalError = this.createErrorInfo(lastError!, context, attempt);
    throw new EnhancedError(finalError);
  }

  /**
   * Create standardized error information
   */
  private createErrorInfo(error: Error, context: ErrorContext, attempt: number): ErrorInfo {
    const code = this.extractErrorCode(error);
    const category = this.categorizeError(error, code);
    const severity = this.determineSeverity(error, category, attempt);

    return {
      code,
      message: error.message,
      severity,
      category,
      context: {
        ...context,
        attempt,
        timestamp: Date.now()
      },
      stack: error.stack,
      cause: error.cause as Error,
      retryable: this.isErrorRetryable(code, category),
      maxRetries: this.getMaxRetries(code, category),
      retryDelay: this.getRetryDelay(code, category)
    };
  }

  /**
   * Extract error code from error message or type
   */
  private extractErrorCode(error: Error): string {
    // Check for custom error codes
    if ((error as any).code) {
      return (error as any).code;
    }

    // Extract from message patterns
    const message = error.message.toLowerCase();
    
    if (message.includes('timeout')) return 'TIMEOUT_ERROR';
    if (message.includes('network') || message.includes('fetch')) return 'NETWORK_ERROR';
    if (message.includes('sandbox')) return 'SANDBOX_ERROR';
    if (message.includes('connection')) return 'CONNECTION_ERROR';
    if (message.includes('validation')) return 'VALIDATION_ERROR';
    if (message.includes('permission') || message.includes('unauthorized')) return 'PERMISSION_ERROR';
    if (message.includes('not found')) return 'NOT_FOUND_ERROR';
    if (message.includes('circuit breaker')) return 'CIRCUIT_BREAKER_ERROR';
    
    return 'UNKNOWN_ERROR';
  }

  /**
   * Categorize error by type
   */
  private categorizeError(error: Error, code: string): ErrorCategory {
    if (code.includes('NETWORK') || code.includes('CONNECTION') || code.includes('TIMEOUT')) {
      return ErrorCategory.NETWORK;
    }
    if (code.includes('SANDBOX')) {
      return ErrorCategory.SANDBOX;
    }
    if (code.includes('VALIDATION') || code.includes('PERMISSION')) {
      return ErrorCategory.VALIDATION;
    }
    if (code.includes('USER') || code.includes('NOT_FOUND')) {
      return ErrorCategory.USER;
    }
    return ErrorCategory.SYSTEM;
  }

  /**
   * Determine error severity
   */
  private determineSeverity(error: Error, category: ErrorCategory, attempt: number): ErrorSeverity {
    // Critical errors
    if (category === ErrorCategory.SYSTEM && attempt > 2) {
      return ErrorSeverity.CRITICAL;
    }
    
    // High severity
    if (category === ErrorCategory.SANDBOX || (category === ErrorCategory.NETWORK && attempt > 1)) {
      return ErrorSeverity.HIGH;
    }
    
    // Medium severity
    if (category === ErrorCategory.NETWORK || category === ErrorCategory.VALIDATION) {
      return ErrorSeverity.MEDIUM;
    }
    
    // Low severity
    return ErrorSeverity.LOW;
  }

  /**
   * Check if error is retryable
   */
  private isRetryable(errorInfo: ErrorInfo, retryConfig: RetryConfig): boolean {
    return errorInfo.retryable && retryConfig.retryableErrors.includes(errorInfo.code);
  }

  /**
   * Check if error code is retryable
   */
  private isErrorRetryable(code: string, category: ErrorCategory): boolean {
    const retryableErrors = [
      'TIMEOUT_ERROR',
      'NETWORK_ERROR',
      'CONNECTION_ERROR',
      'SANDBOX_CONNECTION_ERROR',
      'CIRCUIT_BREAKER_ERROR'
    ];
    
    return retryableErrors.includes(code) || category === ErrorCategory.NETWORK;
  }

  /**
   * Get max retries for error type
   */
  private getMaxRetries(code: string, category: ErrorCategory): number {
    if (category === ErrorCategory.NETWORK) return 3;
    if (code === 'SANDBOX_CONNECTION_ERROR') return 2;
    if (code === 'TIMEOUT_ERROR') return 2;
    return 1;
  }

  /**
   * Get retry delay for error type
   */
  private getRetryDelay(code: string, category: ErrorCategory): number {
    if (code === 'CIRCUIT_BREAKER_ERROR') return 5000;
    if (category === ErrorCategory.NETWORK) return 2000;
    if (code === 'SANDBOX_CONNECTION_ERROR') return 3000;
    return 1000;
  }

  /**
   * Log error with appropriate level
   */
  public logError(errorInfo: ErrorInfo): void {
    const logMessage = `[${errorInfo.context.component}] ${errorInfo.context.operation}: ${errorInfo.message}`;
    
    switch (errorInfo.severity) {
      case ErrorSeverity.CRITICAL:
        console.error('🚨 CRITICAL:', logMessage, errorInfo);
        break;
      case ErrorSeverity.HIGH:
        console.error('❌ HIGH:', logMessage);
        break;
      case ErrorSeverity.MEDIUM:
        console.warn('⚠️ MEDIUM:', logMessage);
        break;
      case ErrorSeverity.LOW:
        console.log('ℹ️ LOW:', logMessage);
        break;
    }

    // Store in history
    const key = `${errorInfo.context.component}:${errorInfo.context.operation}`;
    if (!this.errorHistory.has(key)) {
      this.errorHistory.set(key, []);
    }
    
    const history = this.errorHistory.get(key)!;
    history.push(errorInfo);
    
    // Keep only last 10 errors per operation
    if (history.length > 10) {
      history.shift();
    }
  }

  /**
   * Clear error history for operation
   */
  public clearErrorHistory(operation: string): void {
    for (const [key] of this.errorHistory) {
      if (key.includes(operation)) {
        this.errorHistory.delete(key);
      }
    }
  }

  /**
   * Get error statistics
   */
  getErrorStats(): Record<string, any> {
    const stats: Record<string, any> = {
      totalErrors: 0,
      errorsByCategory: {} as Record<string, number>,
      errorsBySeverity: {} as Record<string, number>,
      recentErrors: [] as ErrorInfo[]
    };

    for (const [, errors] of this.errorHistory) {
      stats.totalErrors += errors.length;
      
      for (const error of errors) {
        // Count by category
        stats.errorsByCategory[error.category] = (stats.errorsByCategory[error.category] || 0) + 1;
        
        // Count by severity
        stats.errorsBySeverity[error.severity] = (stats.errorsBySeverity[error.severity] || 0) + 1;
        
        // Collect recent errors (last 5 minutes)
        if (Date.now() - error.context.timestamp < 5 * 60 * 1000) {
          stats.recentErrors.push(error);
        }
      }
    }

    // Sort recent errors by timestamp
    stats.recentErrors.sort((a: ErrorInfo, b: ErrorInfo) => b.context.timestamp - a.context.timestamp);
    stats.recentErrors = stats.recentErrors.slice(0, 20); // Keep only 20 most recent

    return stats;
  }

  /**
   * Sleep utility
   */
  private sleep(ms: number): Promise<void> {
    return new Promise(resolve => setTimeout(resolve, ms));
  }
}

// Singleton instance
export const errorHandler = ErrorHandler.getInstance();

// Initialize default configurations
errorHandler.registerRetryConfig('sandbox-creation', {
  maxAttempts: 3,
  baseDelay: 2000,
  maxDelay: 10000,
  retryableErrors: ['SANDBOX_ERROR', 'NETWORK_ERROR', 'TIMEOUT_ERROR']
});

errorHandler.registerRetryConfig('sandbox-connection', {
  maxAttempts: 2,
  baseDelay: 1000,
  maxDelay: 5000,
  retryableErrors: ['CONNECTION_ERROR', 'TIMEOUT_ERROR']
});

errorHandler.registerRetryConfig('code-execution', {
  maxAttempts: 2,
  baseDelay: 500,
  maxDelay: 2000,
  retryableErrors: ['TIMEOUT_ERROR', 'SANDBOX_ERROR']
});