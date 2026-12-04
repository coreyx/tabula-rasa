/**
 * Diagnostics for the connector. stdout carries protocol data in both roles, so log lines go to stderr and to a
 * small log file in the install folder, which is started afresh once it passes its size limit.
 */
import { appendFileSync, statSync, writeFileSync } from 'node:fs';

/** Largest the log file grows before it is started again. */
export const LOG_LIMIT = 256 * 1024;

/** Where log lines go; tests pass their own. */
export interface LogTarget {
  stderr: { write(text: string): unknown };
  file?: string;
  now?: () => Date;
}

/** Returns a function that writes one timestamped line to stderr and to the log file. File errors are ignored. */
export function createLogger(target: LogTarget): (message: string) => void {
  return (message) => {
    const line = `${(target.now?.() ?? new Date()).toISOString()} ${message}\n`;
    target.stderr.write(line);
    if (!target.file) return;
    try {
      let size = 0;
      try {
        size = statSync(target.file).size;
      } catch {
        // No log yet.
      }
      if (size + line.length > LOG_LIMIT) writeFileSync(target.file, line);
      else appendFileSync(target.file, line);
    } catch {
      // A log that can't be written must never stop the connector.
    }
  };
}
