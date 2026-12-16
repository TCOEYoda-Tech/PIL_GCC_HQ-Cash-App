/**
 * Append-only execution history ledger, stored as JSON Lines (one JSON object
 * per line) rather than a single JSON array — that avoids any read-modify-write
 * race/corruption risk if a run is interrupted mid-write, at the cost of needing
 * a trivial per-line parse to read it back.
 */
const fs = require('fs');
const path = require('path');

function appendHistory(historyFilePath, record) {
  fs.mkdirSync(path.dirname(historyFilePath), { recursive: true });
  fs.appendFileSync(historyFilePath, JSON.stringify(record) + '\n');
}

function readHistory(historyFilePath) {
  if (!fs.existsSync(historyFilePath)) return [];
  return fs
    .readFileSync(historyFilePath, 'utf8')
    .split('\n')
    .filter(Boolean)
    .map((line) => JSON.parse(line));
}

module.exports = { appendHistory, readHistory };
