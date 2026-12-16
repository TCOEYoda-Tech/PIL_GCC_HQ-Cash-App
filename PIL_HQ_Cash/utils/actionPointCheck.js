const { knownCheckDefect } = require('./knownCheckDefect');

/**
 * Async check runner for the "AP-NN" action-point checks added to the
 * standalone scripts (see testData/actionPoints.js). Logs the same
 * "PASS:" / "FAIL:" / "KNOWN DEFECT:" / "SKIP:" lines the report generator
 * parses. A failing check listed in testData/knownCheckDefects.js (an action
 * point not delivered in the build yet) is reported as KNOWN DEFECT and does
 * not count as a failure.
 *
 *   const apCheck = createApCheck(__filename);
 *   await apCheck('AP-16/29: ...', async () => { ... });
 *   if (apCheck.failed()) allPassed = false;
 */
function createApCheck(scriptFile) {
  let failed = 0;
  async function apCheck(label, fn) {
    try {
      await fn();
      console.log(`PASS: ${label}`);
      if (knownCheckDefect(scriptFile, label)) console.log(`NOTE: known defect appears fixed: ${label}`);
      return true;
    } catch (error) {
      const reason = knownCheckDefect(scriptFile, label);
      if (reason) {
        console.log(`KNOWN DEFECT: ${label} -> ${reason}; ${error.message}`);
      } else {
        failed++;
        console.error(`FAIL: ${label}\n      ${error.message}`);
      }
      return false;
    }
  }
  apCheck.skip = (label, why) => console.log(`SKIP: ${label} — ${why}`);
  apCheck.failed = () => failed;
  return apCheck;
}

module.exports = { createApCheck };
