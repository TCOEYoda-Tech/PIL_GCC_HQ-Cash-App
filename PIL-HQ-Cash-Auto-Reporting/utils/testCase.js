// Workbook cases plus the UAT change requests of 12-19 Nov 2026 (testcases/changeRequests.testcases.js).
const catalog = [...require('../testcases/hqCashSuite.testcases'), ...require('../testcases/changeRequests.testcases')];
const { annotateTestCase } = require('../testContexts/testCaseAnnotator');
const KNOWN_DEFECTS = require('../testData/knownDefects');

/**
 * Glue between the screen-wise specs (26-36) and the QA workbook
 * "PIL_GCC_HQ_Cash_V1_15-10-2026.xlsx" (see testcases/hqCashSuite.testcases.js).
 *
 * Every workbook case becomes exactly one Playwright test titled
 * "<Test Case ID>: <title>", annotated with its ID, sheet and expected result,
 * so the HTML/JSON reports trace each result back to the workbook.
 *
 * Usage in a spec:
 *   const { caseTest, caseSkip, caseIrreversible } = bindCases(test, (title, body) => test(title, body));
 *   caseTest(key, fn)                  - automated check
 *   caseSkip(key, reason)              - not automatable from the UI (reason recorded)
 *   caseIrreversible(key, what, fn)    - runs only with HQ_ALLOW_IRREVERSIBLE=1
 *
 * The declare callback is written in the spec on purpose: Playwright records
 * a test's file/line from where test() is called, so declaring through it
 * attributes each test to its screen spec rather than to this helper.
 *
 * Irreversible = an action the UI cannot undo on the shared dev environment
 * (Approve/Reject match, Resolve, sending notifications/declarations,
 * signing the shared session out). Reversible changes (Move to, inline
 * edits, Settings) run by default and restore the original state.
 */

const ALLOW_IRREVERSIBLE = /^(1|true)$/i.test(process.env.HQ_ALLOW_IRREVERSIBLE || '');

function getCase(key) {
  const found = catalog.find((c) => c.key === key);
  if (!found) throw new Error(`Test case "${key}" is not in testcases/hqCashSuite.testcases.js or testcases/changeRequests.testcases.js.`);
  return found;
}

function annotate(testInfo, c, extra) {
  annotateTestCase(testInfo, { id: c.id, title: c.title, expected: c.expected });
  testInfo.annotations.push({ type: 'sheet', description: c.sheet }, { type: 'caseType', description: c.type });
  if (extra) testInfo.annotations.push(extra);
}

function titleOf(c) {
  const suffix = c.key.includes('#') ? ` (${c.key.split('#')[1]})` : '';
  return `${c.id}${suffix}: ${c.title}`;
}

function bindCases(test, declare) {
  function caseTest(key, fn) {
    const c = getCase(key);
    const defect = KNOWN_DEFECTS[key];
    // Playwright reads the fixture list from this destructuring pattern, so
    // it must name the fixtures the specs use ({ pages } and { browser }).
    declare(titleOf(c), async ({ pages, browser }, testInfo) => {
      annotate(testInfo, c, defect ? { type: 'knownDefect', description: defect } : undefined);
      // Known app defect: keep the real check, expect it to fail. If the app
      // is fixed the test reports "expected to fail, but passed".
      if (defect) test.fail(true, `Known defect: ${defect}`);
      await fn({ pages, browser }, testInfo, c);
    });
  }

  function caseSkip(key, reason) {
    const c = getCase(key);
    // eslint-disable-next-line no-empty-pattern
    declare(titleOf(c), async ({}, testInfo) => {
      annotate(testInfo, c, { type: 'notAutomated', description: reason });
      test.skip(true, reason);
    });
  }

  /**
   * Runs only when its switch is on: HQ_ALLOW_IRREVERSIBLE=1 by default, or a
   * dedicated env var (e.g. HQ_ALLOW_SIGNOUT for signing the shared session
   * out, which would break every later run until someone logs in again).
   */
  function caseIrreversible(key, what, fn, envVar = 'HQ_ALLOW_IRREVERSIBLE') {
    const allowed = envVar === 'HQ_ALLOW_IRREVERSIBLE' ? ALLOW_IRREVERSIBLE : /^(1|true)$/i.test(process.env[envVar] || '');
    if (allowed) caseTest(key, fn);
    else caseSkip(key, `Irreversible on shared data (${what}) — set ${envVar}=1 to run.`);
  }

  return { caseTest, caseSkip, caseIrreversible };
}

module.exports = { bindCases, getCase, ALLOW_IRREVERSIBLE };
