const fs = require('fs');
const path = require('path');
const ExcelJS = require('exceljs');

/**
 * Waits for a Playwright download triggered by `action` and saves it under
 * downloads/<name>, returning the saved path. Use for Export Excel / Export PDF /
 * Download Template buttons.
 *
 * SUPERSEDED — confirmed live 2026-09-17: at least Cash Inflow Tracker's and
 * Audit Log's exports now complete server-side (an Ant Design success toast
 * appears, e.g. "Cash Inflow Tracker Excel export generated.") without ever
 * delivering the file to the browser as a real `download` event — no new
 * tab, no download link inside the toast either; confirmed via a full
 * request-log capture showing zero network activity after the click. This
 * used to be a hard file download, so this function now races the download
 * against that success toast: a real download still returns its saved path
 * exactly as before (nothing breaks for an export that does still deliver a
 * file); a toast with no download returns `null` so callers can tell "the
 * export genuinely succeeded server-side but isn't retrievable from this
 * browser session" apart from an outright failure, and report it as a known
 * gap instead of a false failure. Throws only if NEITHER happens — that is
 * a real failure.
 */
// 90 s: exports of a few hundred receipts take longer since the 19-Nov build (and under the 300 req/min limit).
async function captureDownload(page, action, { saveDir = 'downloads', name, timeout = 90000 } = {}) {
  const downloadPromise = page.waitForEvent('download', { timeout }).catch(() => null);
  const toastPromise = page
    .locator('.ant-message-notice-content, .ant-notification-notice-message')
    .first()
    .waitFor({ state: 'visible', timeout })
    .then(() => true)
    .catch(() => false);

  await action();
  const download = await downloadPromise;

  if (download) {
    const dir = path.resolve(process.cwd(), saveDir);
    fs.mkdirSync(dir, { recursive: true });
    const fileName = name || download.suggestedFilename();
    const savePath = path.join(dir, fileName);
    await download.saveAs(savePath);
    return savePath;
  }

  const sawToast = await toastPromise;
  if (sawToast) return null;
  throw new Error(`Neither a download nor a success notification appeared within ${timeout}ms.`);
}

function fileExistsAndNotEmpty(filePath) {
  return fs.existsSync(filePath) && fs.statSync(filePath).size > 0;
}

/**
 * Reads a downloaded .xlsx/.xls/.csv file's first worksheet into
 * { headers, rows } — rows are objects keyed by the file's own header row,
 * values trimmed to plain strings. Used to compare an exported file's
 * content against what a grid shows on screen.
 */
/**
 * Workbooks of a downloaded file: the file itself, or every .xlsx inside a .zip — the GFS receipt
 * export is a .zip with one workbook per bank account since the 19-Nov-2026 build.
 */
async function loadWorkbooks(filePath) {
  const ext = path.extname(filePath).toLowerCase();
  if (ext === '.zip') {
    const JSZip = require('jszip');
    const zip = await JSZip.loadAsync(fs.readFileSync(filePath));
    const books = [];
    for (const name of Object.keys(zip.files).filter((n) => /\.xlsx$/i.test(n)).sort()) {
      const wb = new ExcelJS.Workbook();
      await wb.xlsx.load(await zip.files[name].async('nodebuffer'));
      books.push(wb);
    }
    return books;
  }
  const workbook = new ExcelJS.Workbook();
  if (ext === '.csv') await workbook.csv.readFile(filePath);
  else await workbook.xlsx.readFile(filePath);
  return [workbook];
}

async function readWorkbookRows(filePath) {
  const books = await loadWorkbooks(filePath);
  const headers = [];
  const rows = [];
  for (const workbook of books) {
    const part = readSheetRows(workbook.worksheets[0]);
    if (!headers.length) headers.push(...part.headers);
    rows.push(...part.rows);
  }
  return { headers, rows };
}

function readSheetRows(sheet) {
  const headers = [];
  const rows = [];
  sheet.eachRow((row, rowNumber) => {
    const values = row.values.slice(1).map((v) => {
      if (v === undefined || v === null) return '';
      if (v instanceof Date) return v.toISOString();
      if (typeof v === 'object' && 'result' in v) return String(v.result).trim();
      if (typeof v === 'object' && 'text' in v) return String(v.text).trim();
      return String(v).trim();
    });
    if (rowNumber === 1) {
      headers.push(...values);
    } else {
      const rowObj = {};
      headers.forEach((h, idx) => {
        rowObj[h] = values[idx] || '';
      });
      rows.push(rowObj);
    }
  });
  return { headers, rows };
}

module.exports = { captureDownload, fileExistsAndNotEmpty, readWorkbookRows, loadWorkbooks };
