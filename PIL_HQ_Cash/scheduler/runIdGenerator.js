const crypto = require('crypto');

function pad(n) {
  return String(n).padStart(2, '0');
}

/** Unique, sortable, filesystem-safe run identifier, e.g. RUN-20260817-063015-a1b2c3 */
function generateRunId() {
  const d = new Date();
  const stamp =
    `${d.getFullYear()}${pad(d.getMonth() + 1)}${pad(d.getDate())}-` +
    `${pad(d.getHours())}${pad(d.getMinutes())}${pad(d.getSeconds())}`;
  const suffix = crypto.randomBytes(3).toString('hex');
  return `RUN-${stamp}-${suffix}`;
}

module.exports = { generateRunId };
