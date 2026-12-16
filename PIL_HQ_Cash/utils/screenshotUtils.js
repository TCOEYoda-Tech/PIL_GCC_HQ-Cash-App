const fs = require('fs');
const path = require('path');
const { SCREENSHOTS_DIR } = require('./config');
const { fileTimestamp } = require('./dateUtils');

/**
 * Takes a full-page screenshot into the screenshots/ folder, prefixed with a
 * timestamp so repeated runs never overwrite each other.
 * @returns {Promise<string>} the absolute path of the saved screenshot.
 */
async function capture(page, label) {
  fs.mkdirSync(SCREENSHOTS_DIR, { recursive: true });
  const safeLabel = label.replace(/[^a-z0-9-_]+/gi, '_');
  const filePath = path.join(SCREENSHOTS_DIR, `${fileTimestamp()}_${safeLabel}.png`);
  await page.screenshot({ path: filePath, fullPage: true });
  return filePath;
}

module.exports = { capture };
