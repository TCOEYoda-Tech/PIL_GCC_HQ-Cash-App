/**
 * Generates Windows Task Scheduler XML definitions from scheduler-config.json.
 * This ONLY writes files under scheduler/taskScheduler/generated/ — it never
 * calls schtasks.exe itself. Review the generated XML, then register it
 * yourself (see register-scheduled-tasks.bat in this same folder) whenever
 * you're ready to make the system-wide change.
 *
 * Run manually:
 *   node scheduler/taskScheduler/generateTaskDefinitions.js
 */
const fs = require('fs');
const path = require('path');
const { loadConfig } = require('../configLoader');

const PROJECT_ROOT = path.resolve(__dirname, '..', '..');
const OUTPUT_DIR = path.join(__dirname, 'generated');
// Note: the "PIL_HQ_Cash\<id>" Task Scheduler library folder name is applied
// at registration time in register-scheduled-tasks.bat, not here.

/** Node's 'utf16le' encoding writes no BOM; schtasks.exe requires one to recognize UTF-16 XML. */
function writeUtf16File(filePath, content) {
  const buffer = Buffer.concat([Buffer.from([0xff, 0xfe]), Buffer.from(content, 'utf16le')]);
  fs.writeFileSync(filePath, buffer);
}

const DAY_ELEMENT = {
  Sunday: 'Sun',
  Monday: 'Mon',
  Tuesday: 'Tue',
  Wednesday: 'Wed',
  Thursday: 'Thu',
  Friday: 'Fri',
  Saturday: 'Sat',
};

function buildStartBoundary(time) {
  // Task Scheduler wants a full ISO-like local timestamp; the date part is
  // arbitrary for a recurring trigger (only the time-of-day is used), so a
  // fixed anchor date is used deliberately.
  return `2026-01-01T${time}:00`;
}

function buildTrigger(trigger) {
  const startBoundary = buildStartBoundary(trigger.time || '00:00');
  switch (trigger.type) {
    case 'daily':
      return `<CalendarTrigger>
      <StartBoundary>${startBoundary}</StartBoundary>
      <Enabled>true</Enabled>
      <ScheduleByDay><DaysInterval>1</DaysInterval></ScheduleByDay>
    </CalendarTrigger>`;
    case 'weekly':
      return `<CalendarTrigger>
      <StartBoundary>${startBoundary}</StartBoundary>
      <Enabled>true</Enabled>
      <ScheduleByWeek>
        <DaysOfWeek><${DAY_ELEMENT[trigger.day] || 'Sun'}/></DaysOfWeek>
        <WeeksInterval>1</WeeksInterval>
      </ScheduleByWeek>
    </CalendarTrigger>`;
    case 'monthly':
      return `<CalendarTrigger>
      <StartBoundary>${startBoundary}</StartBoundary>
      <Enabled>true</Enabled>
      <ScheduleByMonth>
        <DaysOfMonth><Day>${trigger.dayOfMonth || 1}</Day></DaysOfMonth>
        <Months><January/><February/><March/><April/><May/><June/><July/><August/><September/><October/><November/><December/></Months>
      </ScheduleByMonth>
    </CalendarTrigger>`;
    case 'once':
      return `<TimeTrigger>
      <StartBoundary>${trigger.at || startBoundary}</StartBoundary>
      <Enabled>true</Enabled>
    </TimeTrigger>`;
    default:
      return null; // 'cron' and anything else are not natively representable — handled by the node-cron daemon instead.
  }
}

function buildTaskXml(schedule) {
  const triggerXml = buildTrigger(schedule.trigger);
  if (!triggerXml) return null;

  const args = `--schedule ${schedule.id}`;
  return `<?xml version="1.0" encoding="UTF-16"?>
<Task version="1.2" xmlns="http://schemas.microsoft.com/windows/2004/02/mit/task">
  <RegistrationInfo>
    <Description>PIL HQ Cash Application - ${schedule.id} (group: ${schedule.group})</Description>
  </RegistrationInfo>
  <Triggers>
    ${triggerXml}
  </Triggers>
  <Principals>
    <Principal id="Author">
      <UserId>SYSTEM</UserId>
      <RunLevel>HighestAvailable</RunLevel>
    </Principal>
  </Principals>
  <Settings>
    <MultipleInstancesPolicy>IgnoreNew</MultipleInstancesPolicy>
    <DisallowStartIfOnBatteries>false</DisallowStartIfOnBatteries>
    <StopIfGoingOnBatteries>false</StopIfGoingOnBatteries>
    <AllowHardTerminate>true</AllowHardTerminate>
    <StartWhenAvailable>true</StartWhenAvailable>
    <RunOnlyIfNetworkAvailable>false</RunOnlyIfNetworkAvailable>
    <IdleSettings>
      <StopOnIdleEnd>false</StopOnIdleEnd>
      <RestartOnIdle>false</RestartOnIdle>
    </IdleSettings>
    <AllowStartOnDemand>true</AllowStartOnDemand>
    <Enabled>${schedule.enabled !== false}</Enabled>
    <Hidden>false</Hidden>
    <RunOnlyIfIdle>false</RunOnlyIfIdle>
    <WakeToRun>false</WakeToRun>
    <ExecutionTimeLimit>PT4H</ExecutionTimeLimit>
    <Priority>7</Priority>
    <RestartOnFailure>
      <Interval>PT5M</Interval>
      <Count>3</Count>
    </RestartOnFailure>
  </Settings>
  <Actions Context="Author">
    <Exec>
      <Command>${path.join(PROJECT_ROOT, 'run-scheduler-job.bat')}</Command>
      <Arguments>${args}</Arguments>
      <WorkingDirectory>${PROJECT_ROOT}</WorkingDirectory>
    </Exec>
  </Actions>
</Task>
`;
}

function buildDaemonStartupXml() {
  return `<?xml version="1.0" encoding="UTF-16"?>
<Task version="1.2" xmlns="http://schemas.microsoft.com/windows/2004/02/mit/task">
  <RegistrationInfo>
    <Description>PIL HQ Cash Application - cron-schedule daemon (starts at boot, watches cron-type schedules)</Description>
  </RegistrationInfo>
  <Triggers>
    <BootTrigger>
      <Enabled>true</Enabled>
    </BootTrigger>
  </Triggers>
  <Principals>
    <Principal id="Author">
      <UserId>SYSTEM</UserId>
      <RunLevel>HighestAvailable</RunLevel>
    </Principal>
  </Principals>
  <Settings>
    <MultipleInstancesPolicy>IgnoreNew</MultipleInstancesPolicy>
    <DisallowStartIfOnBatteries>false</DisallowStartIfOnBatteries>
    <StopIfGoingOnBatteries>false</StopIfGoingOnBatteries>
    <AllowHardTerminate>true</AllowHardTerminate>
    <StartWhenAvailable>true</StartWhenAvailable>
    <RunOnlyIfNetworkAvailable>false</RunOnlyIfNetworkAvailable>
    <ExecutionTimeLimit>PT0S</ExecutionTimeLimit>
    <Priority>7</Priority>
    <RestartOnFailure>
      <Interval>PT1M</Interval>
      <Count>999</Count>
    </RestartOnFailure>
  </Settings>
  <Actions Context="Author">
    <Exec>
      <Command>${path.join(PROJECT_ROOT, 'run-scheduler-daemon.bat')}</Command>
      <WorkingDirectory>${PROJECT_ROOT}</WorkingDirectory>
    </Exec>
  </Actions>
</Task>
`;
}

function main() {
  const config = loadConfig();
  fs.mkdirSync(OUTPUT_DIR, { recursive: true });

  const written = [];
  const skipped = [];

  for (const schedule of config.schedules) {
    const xml = buildTaskXml(schedule);
    if (!xml) {
      skipped.push(`${schedule.id} (trigger type "${schedule.trigger.type}" is not natively representable in Task Scheduler — run it via the node-cron daemon instead, see scheduler/cronDaemon.js)`);
      continue;
    }
    const filePath = path.join(OUTPUT_DIR, `${schedule.id}.xml`);
    writeUtf16File(filePath, xml);
    written.push(filePath);
  }

  const hasCronSchedules = config.schedules.some((s) => s.enabled !== false && s.trigger?.type === 'cron');
  if (hasCronSchedules) {
    const daemonPath = path.join(OUTPUT_DIR, 'cron-daemon-at-startup.xml');
    writeUtf16File(daemonPath, buildDaemonStartupXml());
    written.push(daemonPath);
  }

  console.log(`Generated ${written.length} task definition(s) in ${OUTPUT_DIR}:`);
  written.forEach((f) => console.log(`  ${f}`));
  if (skipped.length) {
    console.log(`\nSkipped ${skipped.length} schedule(s):`);
    skipped.forEach((s) => console.log(`  ${s}`));
  }
  console.log(
    `\nNothing has been registered with Windows Task Scheduler. Review the XML above, then run\n` +
      `taskScheduler\\register-scheduled-tasks.bat yourself when ready (requires an elevated/admin prompt).`
  );
}

main();
