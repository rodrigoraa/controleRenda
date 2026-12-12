interface LogContext {
  correlationId?: string;
  [key: string]: unknown;
}

function buildContext(context?: LogContext): LogContext {
  return { ...context, timestamp: new Date().toISOString() };
}

export const logger = {
  info: (message: string, context?: LogContext) => {
    console.info(JSON.stringify({ level: "info", message, ...buildContext(context) }));
  },
  warn: (message: string, context?: LogContext) => {
    console.warn(JSON.stringify({ level: "warn", message, ...buildContext(context) }));
  },
  error: (message: string, context?: LogContext) => {
    console.error(JSON.stringify({ level: "error", message, ...buildContext(context) }));
  },
  debug: (message: string, context?: LogContext) => {
    console.debug(JSON.stringify({ level: "debug", message, ...buildContext(context) }));
  },
};