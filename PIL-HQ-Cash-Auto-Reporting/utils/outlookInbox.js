const { execFileSync } = require('child_process');

/**
 * Reads the signed-in Outlook desktop Inbox through its COM API (the same
 * Outlook the report emails go out through), so mail checks need no OWA
 * session / MFA. Windows + Outlook only.
 *
 * Seen live 2026-12-02: Exceptions > Declaration Notification > "Send post
 * declaration" emails Exceptions Notify To within ~30 s — subject "Post
 * declaration", a Field<TAB>Value table (Receipt ID, Transaction reference
 * No, Description, Entity, Payment Date, Bank Name, Bank Account Number,
 * Payment Amount, Category, Currency, Sub Category, Variance Amount, Applied
 * Amount, Post Declaration ID) and an "Open Post Declaration Form" link to
 * /post-declaration/<token> (also wrapped in an Outlook safelinks URL).
 */
const SCRIPT = `
$ErrorActionPreference = 'Stop'
$ol = New-Object -ComObject Outlook.Application
$items = $ol.GetNamespace('MAPI').GetDefaultFolder(6).Items
$items.Sort('[ReceivedTime]', $true)
$m = $items.GetFirst(); $n = 0; $out = @()
while ($m -ne $null -and $n -lt [int]$env:PD_SCAN) {
  if ($m.Subject -match $env:PD_SUBJECT -and $m.Body -match [regex]::Escape($env:PD_NEEDLE)) {
    $links = [regex]::Matches($m.HTMLBody, 'https?://[^"''<> ]+') | ForEach-Object { [System.Net.WebUtility]::HtmlDecode($_.Value) }
    $out += [pscustomobject]@{ received = $m.ReceivedTime.ToUniversalTime().ToString('o'); subject = $m.Subject; to = $m.To; body = $m.Body; links = @($links | Select-Object -Unique) }
  }
  $m = $items.GetNext(); $n++
}
ConvertTo-Json -InputObject @($out) -Depth 4 -Compress
`;

/** Inbox mails (newest first, among the newest `scan`) whose subject matches `subject` and body contains `needle`. */
function findMails({ subject = '.', needle, scan = 200 }) {
  const json = execFileSync('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', SCRIPT], {
    env: { ...process.env, PD_SUBJECT: subject, PD_NEEDLE: needle, PD_SCAN: String(scan) },
    encoding: 'utf8',
    maxBuffer: 20 * 1024 * 1024,
    timeout: 300000,
  });
  return JSON.parse(json.trim() || '[]').map((m) => ({ ...m, received: new Date(m.received) }));
}

/** "Field<TAB>Value" lines of a post declaration email -> { Field: Value }. */
function tableFields(body) {
  const fields = {};
  for (const line of String(body || '').split(/\r?\n/)) {
    const m = line.match(/^\s*([A-Za-z][A-Za-z ]+?)\t\s*(.*?)\s*$/);
    if (m) fields[m[1].trim()] = m[2].trim();
  }
  return fields;
}

/** The newest "Post declaration" email for a receipt, or null: { received, subject, to, fields, link }. */
function postDeclarationMail(receiptId, { since } = {}) {
  const mail = findMails({ subject: '^Post declaration', needle: receiptId })
    .find((m) => !since || m.received >= since);
  if (!mail) return null;
  const link = mail.links.find((l) => !/safelinks/i.test(l) && /\/post-declaration\//.test(l));
  return { received: mail.received, subject: mail.subject, to: mail.to, fields: tableFields(mail.body), link };
}

/** Polls the Inbox for a receipt's post declaration email sent at/after `since`. */
async function waitForPostDeclarationMail(receiptId, since, { timeoutMs = 600000, pollMs = 15000 } = {}) {
  const deadline = Date.now() + timeoutMs;
  // Outlook stamps ReceivedTime to the second; allow a little clock skew against `since`.
  const from = new Date(since.getTime() - 60000);
  for (;;) {
    // Seen live 2026-12-02: Outlook can be busy syncing and the COM call times out; just poll again.
    let mail = null;
    try { mail = postDeclarationMail(receiptId, { since: from }); } catch (e) { /* retry on the next poll */ }
    if (mail) return mail;
    if (Date.now() > deadline) return null;
    await new Promise((r) => setTimeout(r, pollMs));
  }
}

const SEND_SCRIPT = `
$ErrorActionPreference = 'Stop'
$m = (New-Object -ComObject Outlook.Application).CreateItem(0)
$m.To = $env:PD_TO
$m.Subject = $env:PD_SUBJECT
$m.Body = $env:PD_BODY
foreach ($f in ($env:PD_FILES -split '\\|')) { if ($f) { $m.Attachments.Add($f) | Out-Null } }
$m.Send()
'SENT'
`;

/**
 * Sends a mail from the signed-in Outlook desktop mailbox (same account as
 * OWA). Used when the captured OWA session has expired and needs MFA.
 */
function sendMail({ to, subject, body = '', attachments = [] }) {
  const out = execFileSync('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', SEND_SCRIPT], {
    env: { ...process.env, PD_TO: to, PD_SUBJECT: subject, PD_BODY: body, PD_FILES: attachments.join('|') },
    encoding: 'utf8',
    timeout: 120000,
  });
  if (!/SENT/.test(out)) throw new Error(`Outlook did not confirm the send: ${out.trim()}`);
}

module.exports = { findMails, tableFields, postDeclarationMail, waitForPostDeclarationMail, sendMail };
