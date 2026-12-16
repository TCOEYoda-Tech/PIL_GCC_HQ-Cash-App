/**
 * Common wait helpers for the Ant Design-based GCC Touchless UI.
 */

/** Waits for any Ant Design loading spinner to disappear. */
async function waitForSpinnerToDisappear(page, timeout = 15000) {
  const spinner = page.locator('.ant-spin, .ant-spin-spinning');
  const count = await spinner.count();
  if (count > 0) {
    await spinner.first().waitFor({ state: 'hidden', timeout }).catch(() => {});
  }
}

/** Waits for an Ant Design table to render at least one row (or an empty-state marker). */
async function waitForTableToLoad(page, tableLocator, timeout = 15000) {
  await Promise.race([
    tableLocator.locator('tbody tr').first().waitFor({ state: 'visible', timeout }),
    page.locator('.ant-empty').first().waitFor({ state: 'visible', timeout }),
  ]).catch(() => {});
}

/** Waits for an Ant Design toast/message notification and returns its text. */
async function waitForToast(page, timeout = 10000) {
  const toast = page.locator('.ant-message-notice-content, .ant-notification-notice-message').first();
  await toast.waitFor({ state: 'visible', timeout });
  return toast.innerText();
}

module.exports = { waitForSpinnerToDisappear, waitForTableToLoad, waitForToast };
