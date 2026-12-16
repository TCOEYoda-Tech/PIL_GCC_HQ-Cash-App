const path = require('path');
const registry = require('../testData/knownCheckDefects');
const logger = require('./logger');

/**
 * Standalone-script adaptation of PIL-HQ-Cash-Auto-Reporting's
 * utils/knownCheckDefect.js. The registry (testData/knownCheckDefects.js) is
 * copied verbatim from the suite and keyed by the suite's spec file name, so a
 * standalone "19-....js" is looked up as "19-....spec.js".
 *
 * There is no test.fail/annotation mechanism outside the test runner, so a
 * known defect is reported as a "KNOWN DEFECT:" log line instead and is not
 * counted as a failure for the script's exit code.
 */
function registryKey(scriptFile) {
  const base = path.basename(scriptFile);
  return /\.spec\.js$/.test(base) ? base : base.replace(/\.js$/, '.spec.js');
}

/** Returns the known-defect reason for a check label in this script, or null. */
function knownCheckDefect(scriptFile, label) {
  const entries = registry[registryKey(scriptFile)] || [];
  const hit = entries.find((e) => e.match.test(label));
  return hit ? hit.reason : null;
}

/**
 * Builds the script's check(label, fn) around a shared results array:
 *   PASS          -> results status 'PASS' (+ NOTE line if it is a listed known defect)
 *   FAIL          -> results status 'FAIL'
 *   known defect  -> results status 'KNOWN DEFECT' (logged as WARN, not a failure)
 * Callers count failures with results.filter((r) => r.status === 'FAIL').
 */
function createCheck(scriptFile, results) {
  return function check(label, fn) {
    try {
      fn();
      results.push({ label, status: 'PASS' });
      logger.info(`PASS: ${label}`);
      if (knownCheckDefect(scriptFile, label)) logger.info(`NOTE: known defect appears fixed: ${label}`);
      return true;
    } catch (error) {
      const reason = knownCheckDefect(scriptFile, label);
      if (reason) {
        results.push({ label, status: 'KNOWN DEFECT', error: `${reason}; ${error.message}` });
        logger.warn(`KNOWN DEFECT: ${label} -> ${reason}; ${error.message}`);
      } else {
        results.push({ label, status: 'FAIL', error: error.message });
        logger.error(`FAIL: ${label} -> ${error.message}`);
      }
      return false;
    }
  };
}

module.exports = { knownCheckDefect, createCheck };
