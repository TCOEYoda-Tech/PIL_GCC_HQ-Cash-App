const path = require('path');
const registry = require('../testData/knownCheckDefects');

/**
 * Looks up a known app defect for a check label in the currently running
 * spec (see testData/knownCheckDefects.js). Returns the reason, or null.
 */
function knownCheckDefect(testInfo, label) {
  const entries = registry[path.basename(testInfo.file)] || [];
  const hit = entries.find((e) => e.match.test(label));
  return hit ? hit.reason : null;
}

/**
 * For a check that failed: if it is a known defect, annotates the test and
 * returns true (caller records "KNOWN DEFECT" instead of failing).
 */
function recordKnownDefectFailure(testInfo, label) {
  const reason = knownCheckDefect(testInfo, label);
  if (!reason) return false;
  testInfo.annotations.push({ type: 'knownDefect', description: `${label} — ${reason}` });
  return true;
}

/** For a check that passed: flags it if it is listed as a known defect. */
function noteKnownDefectPassed(testInfo, label) {
  const reason = knownCheckDefect(testInfo, label);
  if (reason) testInfo.annotations.push({ type: 'knownDefectFixed?', description: `${label} passed — remove it from testData/knownCheckDefects.js if the defect is fixed.` });
}

module.exports = { knownCheckDefect, recordKnownDefectFailure, noteKnownDefectPassed };
