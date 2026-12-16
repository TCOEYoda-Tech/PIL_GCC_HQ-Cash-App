const assert = require('assert');
const { test } = require('@playwright/test');
const logger = require('./logger');
const { inDayRange } = require('./hqScreens');
const { arReceiptWithoutCategory: uncategorised } = require('../testData/knownDataDefects');

/**
 * testData/knownDataDefects.js: receipt RCT-…eac6f6d9cd13 (Receipt Status AR, blank
 * Sub-Category) sits in both the UnIdentified and Over paid exception tabs and in no
 * Dashboard AR category, so some counts are off by exactly one while its statement date
 * is in the window.
 *
 * Passes when actual == expected; also passes — with a "known defect" annotation —
 * when the receipt is in [from, to] and actual == expected + direction * gap
 * (direction -1: the count is one short; +1: one extra). Anything else fails.
 */
function equalOrKnownGap(actual, expected, { from, to, direction, message }) {
  if (actual === expected) return;
  const gap = from && to && !inDayRange(uncategorised.statementDate, from, to) ? 0 : uncategorised.gap;
  if (gap && actual === expected + direction * gap) {
    const note = `${message} — ${direction < 0 ? 'short' : 'extra'} by ${gap}: ${uncategorised.description}`;
    logger.warn(`KNOWN DEFECT: ${note}`);
    test.info().annotations.push({ type: 'known defect', description: note });
    return;
  }
  assert.strictEqual(actual, expected, message);
}

module.exports = { equalOrKnownGap, uncategorised };
