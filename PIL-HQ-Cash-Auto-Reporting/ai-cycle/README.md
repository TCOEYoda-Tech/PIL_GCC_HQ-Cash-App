# HQ Cash — Manless Testing: the ai-cycle engine

Adapted from the PIL Declaration System's "Manless Testing" process (see
`C:\Playwright\Manless Testing Process\PIL_Manless_Testing_Step_by_Step_Guide 1.pdf`)
for **PIL-HQ-Cash-Auto-Reporting**. Same golden rules apply here:

- **UAT/test environment only** — never production.
- **Teams is read-only** — the Power Automate flow only *reads* the group chat; it never posts.
- **Emails only after verification** — every V2 result is checked in `-NoEmail` test mode first.
- **Never touch `C:\Playwright\PIL_HQ_Cash`** (the original scripts). All script changes go through this engine and, eventually, SharePoint.
- **AI steps run only when you ask** — nothing here runs Claude Code unattended. The hourly alert just tells you there's something to look at; *you* decide to say "check changes."

## What's wired up vs. what's still manual

| Part | Status |
|---|---|
| V1 daily run (09:00, `GCC-HQ-CASH` scheduled task) | **Already existed** — unrelated to this addition |
| `reporting\generate-report.js` / `send-email.ps1` | **Already existed** — reused as-is by `run-v2.ps1` |
| SharePoint `.../Automation/PIL_HQ_Cash/Change Notes` folder | **Appears to already exist** (you supplied its link) |
| Power Automate flow (Teams "DEV discussion-HQ Cash" → Change Notes) | **Not yet built** — see below, this is a one-time web-UI task |
| OneDrive shortcut for PIL_HQ_Cash on this laptop | **You're adding it now** — update `$ChangeNotesFolder` in `config.ps1` once it's synced |
| `ai-cycle\*.ps1` (this folder) | **Built and smoke-tested** 2026-10-09 |
| `PIL HQ Cash V2 Workspace\` | **Built and smoke-tested** 2026-10-09 (full run → report → no-email summary confirmed working end to end) |
| Hourly Teams Alert / End-of-Day Merge scheduled tasks | **Not registered yet** — commands in `register-scheduled-tasks.ps1`, run when ready |

## The six-step cycle

| Step | Name | Meaning |
|---|---|---|
| 1 | Run V1 | Already automatic — `GCC-HQ-CASH` task, daily |
| 2 | Detect | Not built yet for this app (screenshot/result diffing) — out of scope for this first pass; the hourly Teams alert is the detection signal instead |
| 3 | AI analysis | You tell Claude Code **"check changes"** in VS Code |
| 4 | Create V2 | Claude Code writes the enhancement spec(s) into `PIL HQ Cash V2 Workspace\Js script V2\`, reusing this engine's `pages\`/`testContexts\`/`utils\`/`testData\` |
| 5 | Run V2 | `ai-cycle\run-v2.ps1 -NoEmail` first, review, then `ai-cycle\run-v2.ps1` (sends the email) once you agree the results are correct |
| 6 | Learn + merge | `ai-cycle\end-of-day.ps1` (19:00, once scheduled) merges verified V2 scripts into V1 and snapshots the new version |

## What to type in VS Code (Claude Code)

| You type | Claude does |
|---|---|
| `check changes` | Reads every new file in Change Notes since the last check, applies the message rule below, explores/verifies directly against the live HQ Cash UAT app, writes V2 spec(s) in `PIL HQ Cash V2 Workspace\Js script V2\`, runs `run-v2.ps1 -NoEmail`, reports back |
| `check this change: <paste message>` | Same, for one message you paste directly (e.g. if Change Notes isn't synced yet) |
| `send the V2 email` | Runs `run-v2.ps1` (no `-NoEmail`) — only after you've reviewed the no-email results and agree they're correct |
| `merge today's V2` | Runs `end-of-day.ps1` by hand, instead of waiting for the 19:00 task |

### The rule for every Change Notes message

| Message type | Example | What to do |
|---|---|---|
| Hint | "Test the Admin screen for every role" | Explore the area completely: every role/test account, every screen, every action |
| Exact change | "New field Tax Amount Paid Currency" | Verify that change directly (PASS/FAIL) |
| Bug fix | "Fixed the export issue" | Retest each fixed bug against its expected outcome |
| Bug list (image) | A screenshot of 9 bugs | Images aren't saved by the flow — ask for the text or Excel file; turn each bug into a check |
| No change | "Good morning", status questions | Nothing to test |

## Setting up the Power Automate flow (one-time, web UI — not scriptable)

Mirrors the PIL Declaration guide's section 5, pointed at HQ Cash's own chat and folder.

1. **make.powerautomate.com** (company account) → **+ Create** → **Automated cloud flow**.
2. Name: `Teams Change Notes to SharePoint - HQ Cash`. Trigger search `chat message` → **When a new chat message is added** (Microsoft Teams) → **Create**.
3. Click the trigger card → **Change connection** → sign in with the company account.
4. **+** under the trigger → **Microsoft Teams** → **Get message details**.
   - Message (click **fx**, paste exactly, click **Add** — never type this directly into the field or it fails with `BadRequest 400`):
     ```
     first(triggerBody()?['value'])?['messageId']
     ```
   - Message type: **Group chat**
   - Group chat: **DEV discussion-HQ Cash**
5. **+** → **SharePoint** → **Create file** → sign in.
   - Site Address: pick **Yoda PowerApps Inventory** from the dropdown (don't type it — a hand-typed address silently fails with "is not valid").
   - Folder Path:
     ```
     /Shared Documents/Testing center of excellence (TCOE)/Automation/PIL_HQ_Cash/Change Notes
     ```
     (No trailing space or line break — a hidden one there is what broke the PIL Declaration flow once; check in **Code view** if "Cannot create folder" ever appears.)
   - File Name (fx):
     ```
     concat(formatDateTime(utcNow(),'yyyy-MM-dd_HHmmss'),'.txt')
     ```
   - File Content (fx):
     ```
     concat('From: ', body('Get_message_details')?['from']?['user']?['displayName'], decodeUriComponent('%0A'), 'Time: ', body('Get_message_details')?['createdDateTime'], decodeUriComponent('%0A'), 'Message: ', body('Get_message_details')?['body']?['content'])
     ```
6. **Save** → post a test message in **DEV discussion-HQ Cash** → **My flows** → confirm the run **Succeeded** → check the Change Notes folder for a new `.txt` file.

Note: images/attachments in Teams messages are **not** saved by this flow — if a bug list is posted as an image, ask the team to post the text or the Excel file instead (same limitation as PIL Declaration).

## Once the OneDrive shortcut is synced

Update `$ChangeNotesFolder` in `ai-cycle\config.ps1` to the real local path (it will look like
`C:\Users\<you>\OneDrive - Yoda Technologies\Shortcuts\<site> - PIL_HQ_Cash\Change Notes`), then run:

```
powershell -ExecutionPolicy Bypass -File "ai-cycle\teams-alert.ps1"
```

A successful run either emails the new messages or logs/emails "no new Teams messages" — see `logs\teams-alert.log`.

## Registering the two new scheduled tasks

Not done yet (your choice — build scripts first). When ready, run `ai-cycle\register-scheduled-tasks.ps1` once, as a normal user, in Windows PowerShell.
