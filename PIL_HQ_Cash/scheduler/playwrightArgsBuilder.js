/**
 * Builds the argument list for `npx playwright test ...` from a resolved job.
 * Deliberately never passes --reporter: doing so replaces playwright.config.js's
 * full reporter array (html + list + json) instead of adding to it, which would
 * silently break the JSON/HTML artifacts the rest of the scheduler depends on.
 * Headless/screenshot/trace/video are already the project defaults in
 * playwright.config.js — this only ever adds --retries and, optionally, --grep.
 */
function buildPlaywrightArgs({ specs, grep, retries }) {
  const args = ['playwright', 'test', ...specs];
  if (grep) {
    args.push('--grep', grep);
  }
  if (Number.isInteger(retries)) {
    args.push('--retries', String(retries));
  }
  return args;
}

module.exports = { buildPlaywrightArgs };
