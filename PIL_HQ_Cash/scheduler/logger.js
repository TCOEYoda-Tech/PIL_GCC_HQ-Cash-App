const fs = require('fs');
const path = require('path');

/**
 * Writes to three append-only log files (scheduler.log, execution.log, error.log)
 * under the configured logsDir, plus echoes to the console. One Logger instance
 * is created per run so every line can be tagged with the run ID.
 */
class Logger {
  constructor(logsDir, runId = '-') {
    this.logsDir = logsDir;
    this.runId = runId;
    fs.mkdirSync(logsDir, { recursive: true });
    this.schedulerLog = path.join(logsDir, 'scheduler.log');
    this.executionLog = path.join(logsDir, 'execution.log');
    this.errorLog = path.join(logsDir, 'error.log');
  }

  _line(level, message) {
    return `[${new Date().toISOString()}] [${this.runId}] [${level}] ${message}\n`;
  }

  _append(file, line) {
    fs.appendFileSync(file, line);
  }

  /** Scheduler-level lifecycle events: job start/end, task registration, config load. */
  scheduler(message) {
    const line = this._line('SCHEDULER', message);
    this._append(this.schedulerLog, line);
    process.stdout.write(line);
  }

  /** Execution-engine detail: spawn commands, per-test progress, retries. */
  execution(message) {
    const line = this._line('EXECUTION', message);
    this._append(this.executionLog, line);
    process.stdout.write(line);
  }

  /** Errors: engine crashes, notification failures, archival failures. Always also written to execution.log for context. */
  error(message) {
    const line = this._line('ERROR', message);
    this._append(this.errorLog, line);
    this._append(this.executionLog, line);
    process.stderr.write(line);
  }
}

module.exports = { Logger };
