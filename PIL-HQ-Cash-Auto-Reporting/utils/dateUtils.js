function pad(n) {
  return String(n).padStart(2, '0');
}

const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

/**
 * The app's date pickers have changed committed format several times:
 * DD-MM-YYYY (2026-08-19), DD/MM/YYYY (2026-08-25/28), and — re-confirmed
 * live 2026-10-19 on every AR page — DD/Mon/YYYY ("19/Oct/2026"). Filling
 * a format the picker doesn't accept silently fails: the filter quietly
 * stays on its default range instead of erroring, which reads back as
 * "every KPI is 0" or "the date-range filter does nothing".
 *
 * today()/daysAgo() return the current app format. Page objects should set
 * dates through fillDateInput(), which also verifies the picker actually
 * committed the value and throws if it didn't, so a future format change
 * fails loudly instead of silently.
 */
function formatAppDate(d) {
  return `${pad(d.getDate())}/${MONTHS[d.getMonth()]}/${d.getFullYear()}`;
}

/** Returns today's date in the app's picker format (DD/Mon/YYYY). */
function today() {
  return formatAppDate(new Date());
}

/** Returns a date `days` in the past relative to today, in the app's picker format (DD/Mon/YYYY). */
function daysAgo(days) {
  const d = new Date();
  d.setDate(d.getDate() - days);
  return formatAppDate(d);
}

/**
 * Parses any date format the app has rendered — DD/Mon/YYYY, DD-Mon-YYYY,
 * DD/MM/YYYY, DD-MM-YYYY — optionally followed by a time ("19/Oct/2026
 * 14:05", "19/10/2026, 14:05"). Returns a local-time Date, or null if the
 * text doesn't contain a recognisable date.
 */
function parseAppDate(text) {
  const m = String(text || '').match(/(\d{1,2})[/-]([A-Za-z]{3}|\d{1,2})[/-](\d{4})(?:,?\s+(\d{1,2}):(\d{2})(?::(\d{2}))?)?/);
  if (!m) return null;
  const month = /^\d+$/.test(m[2]) ? Number(m[2]) - 1 : MONTHS.findIndex((mon) => mon.toLowerCase() === m[2].toLowerCase());
  if (month < 0 || month > 11) return null;
  return new Date(Number(m[3]), month, Number(m[1]), Number(m[4] || 0), Number(m[5] || 0), Number(m[6] || 0));
}

/** True when two date strings (in any parseAppDate format) name the same calendar day. */
function sameDay(a, b) {
  const da = parseAppDate(a);
  const db = parseAppDate(b);
  return !!da && !!db && da.getFullYear() === db.getFullYear() && da.getMonth() === db.getMonth() && da.getDate() === db.getDate();
}

/**
 * Types `value` into an AntD date-picker input and commits it with Enter,
 * then verifies the picker kept it. Accepts any parseAppDate format for
 * `value` and re-formats it to the app format before typing.
 */
async function fillDateInput(input, value) {
  const parsed = parseAppDate(value);
  if (!parsed) throw new Error(`fillDateInput: "${value}" is not a recognisable date`);
  const text = formatAppDate(parsed);
  await input.click();
  await input.fill(text);
  await input.press('Enter');
  const committed = await input.inputValue();
  if (!sameDay(committed, text)) {
    throw new Error(`Date picker did not commit "${text}" (it shows "${committed}") — the app's date format may have changed again; see utils/dateUtils.js.`);
  }
}

/** Timestamp suitable for unique file/screenshot names: YYYYMMDD-HHmmss */
function fileTimestamp() {
  const d = new Date();
  return (
    `${d.getFullYear()}${pad(d.getMonth() + 1)}${pad(d.getDate())}-` +
    `${pad(d.getHours())}${pad(d.getMinutes())}${pad(d.getSeconds())}`
  );
}

module.exports = { today, daysAgo, fileTimestamp, formatAppDate, parseAppDate, sameDay, fillDateInput, MONTHS };
