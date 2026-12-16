const os = require('os');

function getMachineInfo() {
  let playwrightVersion = 'unknown';
  try {
    playwrightVersion = require('@playwright/test/package.json').version;
  } catch {
    // best-effort only
  }
  return {
    machine: os.hostname(),
    user: os.userInfo().username,
    platform: `${process.platform} ${os.release()}`,
    nodeVersion: process.version,
    playwrightVersion,
  };
}

module.exports = { getMachineInfo };
