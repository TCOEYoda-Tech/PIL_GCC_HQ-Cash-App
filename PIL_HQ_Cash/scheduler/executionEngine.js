#!/usr/bin/env node
/**
 * Core orchestrator: resolve a job -> spawn Playwright headlessly -> generate
 * the Excel report -> archive every artifact -> record history -> notify.
 *
 * Usage (any one of):
 *   node scheduler/executionEngine.js --schedule daily-smoke
 *   node scheduler/executionEngine.js --group regression
 *   node scheduler/executionEngine.js --spec tests/settings.spec.js
 *   node scheduler/executionEngine.js --grep "TC_DASH_001"
 *
 * --schedule and --group both resolve through scheduler-config.json's
 * testGroups; --spec/--grep run ad-hoc without needing a config entry, which
 * is how "single tests" and "grouped tests" are both supported by one engine.
 */
require('dotenv').config();
const fs = require('fs');
const path = require('path');
const { spawn } = require('child_process');

const { loadConfig, getGroup, getSchedule } = require('./configLoader');
const { generateRunId } = require('./runIdGenerator');
const { getMachineInfo } = require('./machineInfo');
const { Logger } = require('./logger');
const { buildPlaywrightArgs } = require('./playwrightArgsBuilder');
const { generateReport } = require('./excelReportGenerator');
const { archiveRun } = require('./artifactArchiver');
const { appendHistory } = require('./executionHistory');
const { notify, resolveOverallStatus } = require('./notifier');

function parseArgs(argv) {
  const args = {};
  for (let i = 0; i < argv.length; i++) {
    if (argv[i].startsWith('--')) {
      const key = argv[i].slice(2);
      const next = argv[i + 1];
      if (next && !next.startsWith('--')) {
        args[key] = next;
        i++;
      } else {
        args[key] = true;
      }
    }
  }
  return args;
}

/** Resolves { specs, grep, retries, groupName, scheduleName } from CLI args + config. */
function resolveJob(config, args) {
  if (args.schedule) {
    const schedule = getSchedule(config, args.schedule);
    if (schedule.enabled === false) {
      throw new Error(`Schedule "${args.schedule}" is disabled in scheduler-config.json.`);
    }
    const group = getGroup(config, schedule.group);
    return {
      specs: group.specs,
      grep: args.grep || null,
      retries: schedule.retries ?? config.retries.default,
      groupName: schedule.group,
      scheduleName: schedule.id,
    };
  }
  if (args.group) {
    const group = getGroup(config, args.group);
    return {
      specs: group.specs,
      grep: args.grep || null,
      retries: config.retries.default,
      groupName: args.group,
      scheduleName: null,
    };
  }
  if (args.spec) {
    return {
      specs: [args.spec],
      grep: args.grep || null,
      retries: config.retries.default,
      groupName: 'ad-hoc-spec',
      scheduleName: null,
    };
  }
  if (args.grep) {
    return {
      specs: ['tests/**/*.spec.js'],
      grep: args.grep,
      retries: config.retries.default,
      groupName: 'ad-hoc-grep',
      scheduleName: null,
    };
  }
  throw new Error('No job specified. Use --schedule <id>, --group <name>, --spec <path>, or --grep <pattern>.');
}

/** Spawns `npx playwright test ...` once, capturing output. Resolves with the child's exit code. */
function runPlaywrightOnce(args, env, logger) {
  return new Promise((resolve) => {
    logger.execution(`Spawning: npx ${args.join(' ')}`);
    const child = spawn('npx', args, { shell: true, cwd: process.cwd(), env });

    child.stdout.on('data', (data) => {
      String(data)
        .split('\n')
        .filter(Boolean)
        .forEach((line) => logger.execution(line));
    });
    child.stderr.on('data', (data) => {
      String(data)
        .split('\n')
        .filter(Boolean)
        .forEach((line) => logger.execution(line));
    });
    child.on('close', (code) => resolve(code));
    child.on('error', (err) => {
      logger.error(`Failed to spawn Playwright process: ${err.message}`);
      resolve(-1);
    });
  });
}

async function main() {
  const args = parseArgs(process.argv.slice(2));
  const config = loadConfig(args.config);
  const runId = generateRunId();
  const machineInfo = getMachineInfo();

  const logsDir = path.resolve(process.cwd(), config.paths.logsDir);
  const logger = new Logger(logsDir, runId);

  const job = resolveJob(config, args);
  logger.scheduler(
    `Starting run ${runId} — group="${job.groupName}" schedule="${job.scheduleName || 'ad-hoc'}" ` +
      `retries=${job.retries} specs=${JSON.stringify(job.specs)}${job.grep ? ` grep="${job.grep}"` : ''}`
  );

  const archiveDir = path.resolve(process.cwd(), config.paths.archiveDir);
  const runArchiveDir = path.join(archiveDir, runId);
  fs.mkdirSync(runArchiveDir, { recursive: true });

  const rawJsonPath = path.join(runArchiveDir, 'results.raw.json');
  // Written directly to its final archive location via PLAYWRIGHT_HTML_REPORT below —
  // artifactArchiver does NOT also copy this, to avoid duplicating it onto itself.
  const htmlReportDir = path.join(runArchiveDir, 'html-report');

  const playwrightArgs = buildPlaywrightArgs({ specs: job.specs, grep: job.grep, retries: job.retries });

  const maxCrashRetries = config.selfHealing?.maxProcessCrashRetries ?? 1;
  let exitCode = -1;
  let attempt = 0;

  // Self-healing: if the process crashes hard enough that it never even wrote
  // results.raw.json, retry the whole spawn. Ordinary test failures (the file
  // exists, some tests just failed) are NOT retried here — Playwright's own
  // --retries flag already handled per-test retries during the run itself.
  while (attempt <= maxCrashRetries) {
    attempt++;
    const env = {
      ...process.env,
      // PLAYWRIGHT_<REPORTER>_OUTPUT_FILE takes a full path; _OUTPUT_NAME only
      // takes a filename and still resolves its directory separately, which
      // is not what we want per-run (see node_modules/playwright/lib/runner/
      // index.js's resolveOutputFile for the exact precedence).
      PLAYWRIGHT_JSON_OUTPUT_FILE: rawJsonPath,
      PLAYWRIGHT_HTML_REPORT: htmlReportDir,
      CI: process.env.CI || '1', // encourage headless/non-interactive defaults from tooling that checks this
    };
    exitCode = await runPlaywrightOnce(playwrightArgs, env, logger);

    if (fs.existsSync(rawJsonPath)) break;
    if (attempt <= maxCrashRetries) {
      logger.error(
        `Attempt ${attempt} produced no results file — treating as a process crash. Retrying (${maxCrashRetries - attempt + 1} attempt(s) left).`
      );
    }
  }

  if (!fs.existsSync(rawJsonPath)) {
    logger.error(`Run ${runId} failed to produce any results after ${attempt} attempt(s). Aborting reporting/archival.`);
    process.exit(exitCode || 1);
    return;
  }

  const reportXlsxPath = path.join(runArchiveDir, 'Playwright-Test-Report.xlsx');
  const reportResult = await generateReport(
    rawJsonPath,
    { environment: config.environment, executionMachine: machineInfo.machine, schedulerRunId: runId },
    reportXlsxPath
  );
  logger.scheduler(`Report generated: ${reportXlsxPath}`);

  const { runDir, mirrored } = archiveRun({
    runId,
    archiveDir,
    passDir: path.resolve(process.cwd(), config.paths.passDir),
    failDir: path.resolve(process.cwd(), config.paths.failDir),
    rawJsonPath,
    reportXlsxPath,
    rows: reportResult.rows,
  });
  logger.scheduler(`Artifacts archived under: ${runDir}${mirrored.length ? ` (mirrored: ${mirrored.join(', ')})` : ''}`);

  const status = resolveOverallStatus({
    passed: reportResult.passed,
    failed: reportResult.failed,
    total: reportResult.total,
  });

  const historyRecord = {
    runId,
    scheduleName: job.scheduleName || job.groupName,
    suiteName: job.groupName,
    startTime: new Date(Date.now() - 0).toISOString(), // engine-level wall clock start is logged by logger; this marks completion time context
    endTime: new Date().toISOString(),
    durationSec: null,
    passed: reportResult.passed,
    failed: reportResult.failed,
    skipped: reportResult.skipped,
    machine: machineInfo.machine,
    user: machineInfo.user,
    reportPath: reportXlsxPath,
    status,
  };
  appendHistory(path.resolve(process.cwd(), config.paths.historyFile), historyRecord);
  logger.scheduler(`History recorded: ${status} — ${reportResult.passed} passed, ${reportResult.failed} failed, ${reportResult.skipped} skipped.`);

  await notify(
    config,
    {
      status,
      runId,
      scheduleName: job.scheduleName,
      groupName: job.groupName,
      passed: reportResult.passed,
      failed: reportResult.failed,
      skipped: reportResult.skipped,
      machine: machineInfo.machine,
      reportPath: reportXlsxPath,
    },
    logger
  );

  logger.scheduler(`Run ${runId} finished with status ${status} (Playwright exit code ${exitCode}).`);
  process.exit(exitCode);
}

main().catch((err) => {
  console.error('Execution engine crashed:', err);
  process.exit(1);
});
