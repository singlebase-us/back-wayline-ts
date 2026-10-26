export type LogLevel = "debug" | "info" | "warn" | "error";

export type LogFields = Record<string, unknown>;

export interface Logger {
  log(level: LogLevel, message: string, fields?: LogFields): void;
  child(context: LogFields): Logger;
}

type LogEntry = { level: LogLevel; message: string; timestamp: string } & LogFields;

export class ConsoleJsonLogger implements Logger {
  constructor(private readonly context: LogFields = {}) {}

  log(level: LogLevel, message: string, fields?: LogFields): void {
    const line = JSON.stringify(formatEntry(level, message, this.context, fields));
    // 走 console 之外的原生 stdout/stderr：Workers 运行时里 console 调用若发生在
    // 请求被客户端提前中断之后会被静默丢弃，direct write 不受影响。
    if (level === "error" || level === "warn") {
      writeStderr(line);
    } else {
      writeStdout(line);
    }
  }

  child(context: LogFields): Logger {
    return new ConsoleJsonLogger({ ...this.context, ...context });
  }
}

export const logger: Logger = new ConsoleJsonLogger();

function formatEntry(
  level: LogLevel,
  message: string,
  context: LogFields,
  fields: LogFields | undefined,
): LogEntry {
  return { level, message, timestamp: new Date().toISOString(), ...context, ...fields };
}

function writeStdout(line: string): void {
  const nodeProcess = (globalThis as { process?: { stdout?: { write(line: string): void } } })
    .process;
  if (nodeProcess?.stdout) {
    nodeProcess.stdout.write(`${line}\n`);
    return;
  }
  console.log(line);
}

function writeStderr(line: string): void {
  const nodeProcess = (globalThis as { process?: { stderr?: { write(line: string): void } } })
    .process;
  if (nodeProcess?.stderr) {
    nodeProcess.stderr.write(`${line}\n`);
    return;
  }
  console.error(line);
}
