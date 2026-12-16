#!/usr/bin/env node
/**
 * Optional long-running daemon for cron-string schedules (trigger.type ===
 * "cron"), which native Windows Task Scheduler cannot express directly.
 * Daily/weekly/monthly/once schedules are handled by real Windows Scheduled
 * Tasks instead (see scheduler/taskScheduler/) — this daemon only exists for
 * the cron subset, and only needs to run if you actually have one enabled.
 *
 * This process itself needs to survive reboots/logoffs to be useful; the
 * generator also emits a "run at startup" Task Scheduler XML for it
 * (scheduler/taskScheduler/generated/cron-daemon-at-startup.xml) so Task
 * Scheduler — not this script — is what guarantees it's always running.
 *
 * Run manually to test:
 *   node scheduler/cronDaemon.js
 */
require('dotenv').config();
const path = require('path');
const { spawn } = require('child_process');
const cron = require('node-cron');
const { loadConfig } = require('./configLoader');
const { Logger } = require('./logger');

function main() {
  const config = loadConfig();
  const logger = new Logger(path.resolve(process.cwd(), config.paths.logsDir), 'CRON-DAEMON');

  const cronSchedules = config.schedules.filter((s) => s.enabled !== false && s.trigger?.type === 'cron');
  if (cronSchedules.length === 0) {
    logger.scheduler('No enabled cron-type schedules found in scheduler-config.json. Nothing to watch. Exiting.');
    return;
  }

  for (const schedule of cronSchedules) {
    if (!cron.validate(schedule.trigger.expression)) {
      logger.error(`Schedule "${schedule.id}" has an invalid cron expression: ${schedule.trigger.expression}`);
      continue;
    }
    cron.schedule(schedule.trigger.expression, () => {
      logger.scheduler(`Cron trigger fired for "${schedule.id}" — launching run-scheduler-job.bat --schedule ${schedule.id}`);
      const child = spawn('cmd.exe', ['/c', path.resolve(process.cwd(), 'run-scheduler-job.bat'), '--schedule', schedule.id], {
        cwd: process.cwd(),
        env: process.env,
      });
      child.on('exit', (code) => logger.scheduler(`"${schedule.id}" run finished with exit code ${code}.`));
      child.on('error', (err) => logger.error(`Failed to launch "${schedule.id}": ${err.message}`));
    });
    logger.scheduler(`Watching "${schedule.id}" on cron expression "${schedule.trigger.expression}".`);
  }

  logger.scheduler(`Cron daemon started — watching ${cronSchedules.length} schedule(s). Process will stay alive.`);
}

main();
