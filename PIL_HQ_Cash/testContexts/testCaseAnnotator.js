/**
 * Attaches QA test-case metadata (from testcases/*.js) to the running test as
 * Playwright annotations, so HTML/JSON reports show the traceability back to
 * the source spreadsheet (e.g. TC_DASH_005) alongside the automated result.
 */
function annotateTestCase(testInfo, testCase) {
  if (!testCase) return;
  testInfo.annotations.push(
    { type: 'testCaseId', description: testCase.id },
    { type: 'testCaseTitle', description: testCase.title },
    { type: 'expectedResult', description: testCase.expected }
  );
}

function findTestCase(testCases, id) {
  const found = testCases.find((tc) => tc.id === id);
  if (!found) {
    throw new Error(`Test case ${id} not found in supplied testcases module.`);
  }
  return found;
}

module.exports = { annotateTestCase, findTestCase };
