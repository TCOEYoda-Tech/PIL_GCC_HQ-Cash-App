const fs = require('fs');
const path = require('path');

const DEFAULT_CONFIG_PATH = path.resolve(process.cwd(), 'scheduler-config.json');

/** Loads and lightly validates scheduler-config.json. Throws a clear error on structural problems. */
function loadConfig(configPath = DEFAULT_CONFIG_PATH) {
  if (!fs.existsSync(configPath)) {
    throw new Error(`Scheduler config not found at ${configPath}. Copy/create scheduler-config.json at the project root.`);
  }
  const config = JSON.parse(fs.readFileSync(configPath, 'utf8'));

  if (!config.testGroups || typeof config.testGroups !== 'object') {
    throw new Error('scheduler-config.json is missing a "testGroups" object.');
  }
  if (!Array.isArray(config.schedules)) {
    throw new Error('scheduler-config.json is missing a "schedules" array.');
  }
  return config;
}

function getGroup(config, groupName) {
  const group = config.testGroups[groupName];
  if (!group) {
    const known = Object.keys(config.testGroups).join(', ');
    throw new Error(`Unknown test group "${groupName}". Known groups: ${known}`);
  }
  if (!Array.isArray(group.specs) || group.specs.length === 0) {
    throw new Error(
      `Test group "${groupName}" has no spec files configured (${group.description || 'no description'}). ` +
        `This is likely a reserved placeholder — add spec globs to scheduler-config.json before running it.`
    );
  }
  return group;
}

function getSchedule(config, scheduleId) {
  const schedule = config.schedules.find((s) => s.id === scheduleId);
  if (!schedule) {
    const known = config.schedules.map((s) => s.id).join(', ');
    throw new Error(`Unknown schedule id "${scheduleId}". Known schedules: ${known}`);
  }
  return schedule;
}

module.exports = { loadConfig, getGroup, getSchedule, DEFAULT_CONFIG_PATH };
