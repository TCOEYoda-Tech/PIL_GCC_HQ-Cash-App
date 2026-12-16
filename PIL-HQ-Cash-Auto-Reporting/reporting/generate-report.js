const fs = require('fs');
const path = require('path');
const ExcelJS = require('exceljs');

const ROOT = path.resolve(__dirname, '..');

// The report file name is derived automatically from the application folder
// name (e.g. "GTC", "PMO", "PIL_Declaration") -- no manual edit needed here
// when a tester copies this template into their own application folder.
const APP_NAME = path.basename(ROOT);

const RESULT_FOLDER =
    path.join(ROOT, 'scheduler-results');

const EVIDENCE_FOLDER =
    path.join(RESULT_FOLDER, 'evidence');

const REPORT_FOLDER =
    path.join(ROOT, 'automation-reports');

function safeReadJson(file) {
    try {
        return JSON.parse(
            fs.readFileSync(file, 'utf8')
        );
    } catch (error) {
        return {
            error: `Unable to read JSON: ${error.message}`,
            suites: []
        };
    }
}

function collectFiles(folder) {

    if (!fs.existsSync(folder)) {
        return [];
    }

    const result = [];

    function walk(current) {

        for (
            const entry of fs.readdirSync(
                current,
                { withFileTypes: true }
            )
        ) {

            const full =
                path.join(current, entry.name);

            if (entry.isDirectory()) {

                walk(full);

            } else {

                result.push(full);

            }
        }
    }

    walk(folder);

    return result;
}

// Status of one spec (all its retries/projects). A test marked
// test.fail() for a known app defect that fails as expected is reported
// as "known-defect", not "failed"; timeouts/interruptions count as failed.
const FAILED_RESULT = ['failed', 'timedOut', 'interrupted'];

function testsStatus(tests) {

    if (tests.length === 0) {

        return 'skipped';
    }

    const results =
        tests.flatMap(
            test =>
                Array.isArray(test.results)
                    ? test.results
                    : []
        );

    const failedResult =
        results.some(
            result =>
                FAILED_RESULT.includes(result.status)
        );

    if (
        failedResult &&
        tests.every(
            test =>
                test.expectedStatus === 'failed' &&
                test.status === 'expected'
        )
    ) {

        return 'known-defect';
    }

    if (failedResult) {

        return 'failed';
    }

    if (
        results.some(
            result =>
                result.status === 'passed'
        )
    ) {

        return 'passed';
    }

    return 'skipped';
}

function countTests(node) {

    let total = 0;
    let passed = 0;
    let failed = 0;
    let skipped = 0;
    let knownDefects = 0;

    if (!node) {
        return {
            total,
            passed,
            failed,
            skipped,
            knownDefects
        };
    }

    if (Array.isArray(node.specs)) {

        for (const spec of node.specs) {

            total++;

            const status =
                testsStatus(
                    Array.isArray(spec.tests)
                        ? spec.tests
                        : []
                );

            if (status === 'failed') {
                failed++;
            } else if (status === 'passed') {
                passed++;
            } else if (status === 'known-defect') {
                knownDefects++;
            } else {
                skipped++;
            }
        }
    }

    if (Array.isArray(node.suites)) {

        for (const suite of node.suites) {

            const child =
                countTests(suite);

            total += child.total;
            passed += child.passed;
            failed += child.failed;
            skipped += child.skipped;
            knownDefects += child.knownDefects;
        }
    }

    return {
        total,
        passed,
        failed,
        skipped,
        knownDefects
    };
}

function specStatus(spec) {

    return testsStatus(
        Array.isArray(spec.tests)
            ? spec.tests
            : []
    );
}

// Flat list of every individual test case (title + pass/fail/skipped),
// recursing through describe-block suites -- countTests() above only
// returns per-module totals, which isn't enough to show which specific
// test case within a module passed or failed.
function collectTestCases(node) {

    let cases = [];

    if (!node) {
        return cases;
    }

    if (Array.isArray(node.specs)) {

        for (const spec of node.specs) {

            cases.push({
                name: spec.title,
                status: specStatus(spec)
            });
        }
    }

    if (Array.isArray(node.suites)) {

        for (const suite of node.suites) {

            cases = cases.concat(
                collectTestCases(suite)
            );
        }
    }

    return cases;
}

function evidenceCounts(folder) {

    const files =
        collectFiles(folder);

    const screenshots =
        files.filter(
            file =>
                /\.(png|jpg|jpeg|webp)$/i.test(file)
        ).length;

    const traces =
        files.filter(
            file =>
                /\.zip$/i.test(file) &&
                /trace/i.test(
                    path.basename(file)
                )
        ).length;

    const videos =
        files.filter(
            file =>
                /\.(webm|mp4|mov)$/i.test(file)
        ).length;

    const errorContexts =
        files.filter(
            file =>
                /error.?context/i.test(
                    path.basename(file)
                )
        ).length;

    return {
        evidenceFiles: files.length,
        screenshots,
        traces,
        videos,
        errorContexts
    };
}

function moduleNameFromFile(file) {

    return path.basename(
        file,
        '.json'
    );
}

async function main() {

    fs.mkdirSync(
        REPORT_FOLDER,
        { recursive: true }
    );

    const jsonFiles =
        fs.existsSync(RESULT_FOLDER)
            ? fs.readdirSync(RESULT_FOLDER)
                .filter(
                    file =>
                        file.toLowerCase()
                            .endsWith('.json')
                )
                .map(
                    file =>
                        path.join(
                            RESULT_FOLDER,
                            file
                        )
                )
            : [];

    const modules = [];

    for (const file of jsonFiles) {

        const data =
            safeReadJson(file);

        const stats =
            countTests(data);

        const moduleName =
            moduleNameFromFile(file);

        const evidenceFolder =
            path.join(
                EVIDENCE_FOLDER,
                moduleName
            );

        const evidence =
            evidenceCounts(
                evidenceFolder
            );

        // "Aborted" is distinct from "Failed": the script itself never
        // produced real results at all (a crash, a syntax error, "No tests
        // found") rather than running and finding a genuine test failure.
        // safeReadJson() sets its own .error when the JSON file couldn't
        // even be parsed; Playwright's own JSON still parses fine for
        // something like "No tests found", but carries a top-level
        // .errors array alongside zero actual tests.
        const aborted =
            Boolean(data.error) ||
            (
                Array.isArray(data.errors) &&
                data.errors.length > 0 &&
                stats.total === 0
            );

        let emailStatus;

        if (aborted) {
            emailStatus = 'Aborted';
        } else if (stats.failed > 0) {
            emailStatus = 'Failed';
        } else if (
            stats.total === 0 ||
            (stats.skipped > 0 && stats.passed === 0 && stats.knownDefects === 0)
        ) {
            emailStatus = 'Pending';
        } else {
            emailStatus = 'Passed';
        }

        modules.push({
            moduleName,

            total: stats.total,

            passed: stats.passed,

            failed: stats.failed,

            skipped: stats.skipped,

            knownDefects: stats.knownDefects,

            emailStatus,

            testCases:
                collectTestCases(data),

            evidenceFolder,

            logFile:
                path.join(
                    RESULT_FOLDER,
                    `${moduleName}.log`
                ),

            ...evidence
        });
    }

    modules.sort(
        (a, b) =>
            a.moduleName.localeCompare(
                b.moduleName
            )
    );

    const summary =
        modules.reduce(
            (acc, module) => {

                acc.modules++;

                acc.tests +=
                    module.total;

                acc.passed +=
                    module.passed;

                acc.failed +=
                    module.failed;

                acc.skipped +=
                    module.skipped;

                acc.knownDefects +=
                    module.knownDefects;

                acc.evidenceFiles +=
                    module.evidenceFiles;

                acc.screenshots +=
                    module.screenshots;

                acc.errorContexts +=
                    module.errorContexts;

                acc.traces +=
                    module.traces;

                acc.videos +=
                    module.videos;

                return acc;

            },
            {
                modules: 0,
                tests: 0,
                passed: 0,
                failed: 0,
                skipped: 0,
                knownDefects: 0,
                evidenceFiles: 0,
                screenshots: 0,
                errorContexts: 0,
                traces: 0,
                videos: 0
            }
        );

    const workbook =
        new ExcelJS.Workbook();

    // Only png/jpg screenshots can be embedded -- exceljs has no webp
    // support, and traces/videos aren't images at all.
    const IMAGE_EXTENSIONS = {
        '.png': 'png',
        '.jpg': 'jpeg',
        '.jpeg': 'jpeg'
    };

    // Categorise every module's evidence files once, up front, so the
    // PASS / FAIL-DEFECTS / Evidence / Screenshots sheets below can all
    // pull from the same per-module lists instead of re-walking the
    // evidence folder per sheet.
    for (const module of modules) {

        module.files = {
            screenshot: [],
            trace: [],
            errorContext: [],
            video: [],
            other: []
        };

        for (
            const file of collectFiles(
                module.evidenceFolder
            )
        ) {

            if (
                /\.(png|jpg|jpeg|webp)$/i
                    .test(file)
            ) {

                module.files.screenshot.push(file);

            } else if (
                /trace/i.test(file) &&
                /\.zip$/i.test(file)
            ) {

                module.files.trace.push(file);

            } else if (
                /error.?context/i.test(
                    path.basename(file)
                )
            ) {

                module.files.errorContext.push(file);

            } else if (
                /\.(webm|mp4|mov)$/i.test(file)
            ) {

                module.files.video.push(file);

            } else {

                module.files.other.push(file);
            }
        }
    }

    // ==========================================
    // SUMMARY
    // ==========================================

    const summarySheet =
        workbook.addWorksheet(
            'Summary'
        );

    summarySheet.addRow([
        'Metric',
        'Value'
    ]);

    summarySheet.addRow([
        'Application',
        APP_NAME
    ]);

    summarySheet.addRow([
        'Generated',
        new Date().toLocaleString()
    ]);

    summarySheet.addRow([
        'Modules',
        summary.modules
    ]);

    summarySheet.addRow([
        'Playwright Tests',
        summary.tests
    ]);

    summarySheet.addRow([
        'Playwright Passed',
        summary.passed
    ]);

    summarySheet.addRow([
        'Playwright Failed',
        summary.failed
    ]);

    summarySheet.addRow([
        'Playwright Skipped',
        summary.skipped
    ]);

    summarySheet.addRow([
        'Known Defects (expected failures)',
        summary.knownDefects
    ]);

    summarySheet.addRow([
        'Evidence Files',
        summary.evidenceFiles
    ]);

    summarySheet.addRow([
        'Screenshots',
        summary.screenshots
    ]);

    summarySheet.addRow([
        'Error Context',
        summary.errorContexts
    ]);

    summarySheet.addRow([
        'Trace',
        summary.traces
    ]);

    summarySheet.addRow([
        'Video',
        summary.videos
    ]);

    // ==========================================
    // PASS
    // ==========================================

    const passSheet =
        workbook.addWorksheet(
            'PASS'
        );

    passSheet.addRow([
        'Module',
        'Test Case',
        'Source Log'
    ]);

    for (const module of modules) {

        for (const testCase of module.testCases) {

            if (testCase.status === 'passed') {

                passSheet.addRow([
                    module.moduleName,
                    testCase.name,
                    module.logFile
                ]);
            }
        }
    }

    // ==========================================
    // FAIL - DEFECTS
    // ==========================================

    const failSheet =
        workbook.addWorksheet(
            'FAIL - DEFECTS'
        );

    failSheet.addRow([
        'Module',
        'Test Case',
        'Log',
        'Error Context',
        'Trace',
        'Screenshot'
    ]);

    // Evidence (error context / trace / screenshot) is captured per
    // MODULE, not per individual test case -- Playwright's test-results
    // folder isn't reliably attributable back to one specific test case
    // once multiple tests share a module/spec file, so every failed test
    // case in a module lists that module's full evidence set.
    for (const module of modules) {

        for (const testCase of module.testCases) {

            if (testCase.status === 'failed') {

                failSheet.addRow([
                    module.moduleName,
                    testCase.name,
                    module.logFile,
                    module.files.errorContext.join('; '),
                    module.files.trace.join('; '),
                    module.files.screenshot.join('; ')
                ]);
            }
        }
    }

    // ==========================================
    // KNOWN DEFECTS -- app deviations already logged (test.fail); these
    // failed as expected, so they are not counted as new failures.
    // ==========================================

    const knownSheet =
        workbook.addWorksheet(
            'KNOWN DEFECTS'
        );

    knownSheet.addRow([
        'Module',
        'Test Case',
        'Source Log'
    ]);

    for (const module of modules) {

        for (const testCase of module.testCases) {

            if (testCase.status === 'known-defect') {

                knownSheet.addRow([
                    module.moduleName,
                    testCase.name,
                    module.logFile
                ]);
            }
        }
    }

    // ==========================================
    // EXECUTION DETAILS
    // ==========================================

    const executionSheet =
        workbook.addWorksheet(
            'Execution Details'
        );

    executionSheet.addRow([
        'Module',
        'Playwright Tests',
        'Passed',
        'Failed',
        'Skipped',
        'Known Defects'
    ]);

    for (const module of modules) {

        executionSheet.addRow([
            module.moduleName,
            module.total,
            module.passed,
            module.failed,
            module.skipped,
            module.knownDefects
        ]);
    }

    // ==========================================
    // EVIDENCE (non-screenshot evidence -- screenshots get their own
    // sheet below, with embedded previews, instead of being duplicated
    // here as a plain path)
    // ==========================================

    const evidenceSheet =
        workbook.addWorksheet(
            'Evidence'
        );

    evidenceSheet.addRow([
        'Module',
        'Evidence Type',
        'File Name',
        'Full Path'
    ]);

    const EVIDENCE_TYPE_LABELS = {
        trace: 'Trace',
        errorContext: 'Error Context',
        video: 'Video',
        other: 'Other'
    };

    for (const module of modules) {

        for (
            const key of [
                'trace',
                'errorContext',
                'video',
                'other'
            ]
        ) {

            for (const file of module.files[key]) {

                evidenceSheet.addRow([
                    module.moduleName,
                    EVIDENCE_TYPE_LABELS[key],
                    path.basename(file),
                    file
                ]);
            }
        }
    }

    // ==========================================
    // SCREENSHOTS
    // ==========================================

    const screenshotSheet =
        workbook.addWorksheet(
            'Screenshots'
        );

    screenshotSheet.addRow([
        'Module',
        'Screenshot',
        'Path',
        'Preview'
    ]);

    // Embedding every screenshot made the 2026-10-19 report 351 MB (10k+
    // evidence files), far past Outlook/Exchange attachment limits, so the
    // email never went out. Every screenshot is still listed with its path;
    // only failure screenshots plus a few others per module are embedded,
    // under an overall size budget. Tunable via env.
    const MAX_EMBED_PER_MODULE =
        Number(process.env.REPORT_MAX_SCREENSHOTS_PER_MODULE) || 3;
    const MAX_EMBED_BYTES =
        (Number(process.env.REPORT_MAX_EMBED_MB) || 15) * 1024 * 1024;
    let embeddedBytes = 0;
    const isFailureShot = (file) => /fail/i.test(path.basename(file));

    for (const module of modules) {

        const ordered = [
            ...module.files.screenshot.filter(isFailureShot),
            ...module.files.screenshot.filter((f) => !isFailureShot(f))
        ];
        let embeddedForModule = 0;

        for (const file of ordered) {

            const row =
                screenshotSheet.addRow([
                    module.moduleName,
                    path.basename(file),
                    file
                ]);

            const imageExtension =
                IMAGE_EXTENSIONS[
                    path.extname(file)
                        .toLowerCase()
                ];

            const size = fs.existsSync(file) ? fs.statSync(file).size : 0;
            const withinBudget =
                (isFailureShot(file) || embeddedForModule < MAX_EMBED_PER_MODULE) &&
                embeddedBytes + size <= MAX_EMBED_BYTES;

            if (imageExtension && !withinBudget) {
                row.getCell(4).value = 'Not embedded (size limit) - open the path';
            }

            if (imageExtension && withinBudget) {
                embeddedBytes += size;
                embeddedForModule++;

                try {

                    const imageId =
                        workbook.addImage({
                            buffer:
                                fs.readFileSync(file),
                            extension:
                                imageExtension
                        });

                    screenshotSheet.addImage(
                        imageId,
                        {
                            tl: {
                                col: 3,
                                row: row.number - 1
                            },
                            ext: {
                                width: 160,
                                height: 100
                            }
                        }
                    );

                    row.height = 78;

                } catch (error) {

                    // Leave the Preview cell blank if the screenshot
                    // can't be read/embedded (e.g. a corrupted or
                    // still-being-written file) -- the path in the row
                    // is still there either way.
                }
            }
        }
    }

    // ==========================================
    // COLUMN WIDTHS
    // ==========================================

    for (
        const sheet of [
            summarySheet,
            passSheet,
            failSheet,
            executionSheet,
            evidenceSheet,
            screenshotSheet
        ]
    ) {

        sheet.columns.forEach(
            column => {

                const values =
                    column.values
                        .filter(
                            value =>
                                value !== undefined &&
                                value !== null
                        )
                        .map(
                            value =>
                                String(value)
                                    .length + 2
                        );

                column.width =
                    Math.min(
                        Math.max(
                            15,
                            ...values
                        ),
                        45
                    );
            }
        );

        if (sheet === screenshotSheet) {

            // Wide enough to hold the 160px-wide embedded screenshot
            // thumbnails without the auto-fit width (based on the
            // Preview column having no text values) leaving it too
            // narrow.
            sheet.getColumn(4).width = 24;
        }

        sheet.getRow(1).font = {
            bold: true
        };
    }

    // ==========================================
    // SAVE REPORT
    // ==========================================

    const now = new Date();

    const stamp =
        now.toISOString()
            .replace(/T/, '_')
            .replace(/:/g, '-')
            .replace(/\..+/, '');

    const fileName =
        `${APP_NAME}_Automation_Report_${stamp}.xlsx`;

    const output =
        path.join(
            REPORT_FOLDER,
            fileName
        );

    await workbook.xlsx.writeFile(
        output
    );

    // ==========================================
    // EMAIL SUMMARY (read by reporting/send-email.ps1 to build the
    // HTML email body -- kept as its own small file, rather than having
    // the PowerShell script re-derive pass/fail/aborted/pending from the
    // raw Playwright JSON itself, so there is exactly one place that
    // decides what those categories mean)
    //
    // One row per individual TEST CASE, not one per module -- a module
    // that runs 12 checks with 10 passing and 2 failing must show up as
    // 10 Passed rows and 2 Failed rows, not as a single "this module
    // failed" row that hides the 10 that actually passed. "Aborted" is
    // the one exception: a module that crashed before producing any real
    // test cases at all gets a single row representing the whole module,
    // since there's no finer-grained result to report for it.
    // ==========================================

    const EMAIL_REMARKS = {
        Aborted: 'Check logs for error details',
        Failed: 'Check logs for error details',
        Pending: 'Pending execution completion',
        'Known Defect': 'Logged app defect - failed as expected',
        Passed: 'Execution successful'
    };

    const EMAIL_TEST_CASE_STATUS = {
        passed: 'Passed',
        failed: 'Failed',
        skipped: 'Pending',
        'known-defect': 'Known Defect'
    };

    const emailCounts = {
        Passed: 0,
        Failed: 0,
        Pending: 0,
        Aborted: 0,
        'Known Defect': 0
    };

    const emailItems = [];

    for (const module of modules) {

        if (module.emailStatus === 'Aborted') {

            emailCounts.Aborted++;

            emailItems.push({
                name: module.moduleName,
                status: 'Aborted',
                remarks: EMAIL_REMARKS.Aborted
            });

            continue;
        }

        const multipleCases =
            module.testCases.length > 1;

        for (const testCase of module.testCases) {

            const status =
                EMAIL_TEST_CASE_STATUS[testCase.status] ||
                'Pending';

            emailCounts[status]++;

            emailItems.push({
                name:
                    multipleCases
                        // Plain ASCII " - ", not a Unicode em-dash: PowerShell
                        // 5.1's Get-Content, without an explicit -Encoding,
                        // misreads a UTF-8 multi-byte character like that as
                        // separate Latin-1 bytes (confirmed live -- it showed
                        // up in the email as literal "a control mangled text"
                        // garbage instead of the dash).
                        ? `${module.moduleName} - ${testCase.name}`
                        : (testCase.name || module.moduleName),
                status,
                remarks: EMAIL_REMARKS[status]
            });
        }
    }

    const emailSummary = {
        appName: APP_NAME,
        generated: now.toISOString(),
        counts: {
            failed: emailCounts.Failed,
            aborted: emailCounts.Aborted,
            pending: emailCounts.Pending,
            passed: emailCounts.Passed,
            knownDefects: emailCounts['Known Defect'],
            total:
                emailCounts.Passed +
                emailCounts.Failed +
                emailCounts.Pending +
                emailCounts.Aborted +
                emailCounts['Known Defect']
        },
        modules: emailItems
    };

    fs.writeFileSync(
        path.join(RESULT_FOLDER, 'email-summary.json'),
        JSON.stringify(emailSummary, null, 2)
    );

    console.log('');
    console.log(
        '=========================================='
    );
    console.log(
        '        AUTOMATION REPORT SUMMARY'
    );
    console.log(
        '=========================================='
    );
    console.log('');

    console.log(
        `Application          : ${APP_NAME}`
    );

    console.log(
        `Modules              : ${summary.modules}`
    );

    console.log(
        `Playwright Tests     : ${summary.tests}`
    );

    console.log(
        `Playwright Passed    : ${summary.passed}`
    );

    console.log(
        `Playwright Failed    : ${summary.failed}`
    );

    console.log(
        `Playwright Skipped   : ${summary.skipped}`
    );

    console.log(
        `Known Defects        : ${summary.knownDefects}`
    );

    console.log(
        `Evidence Files       : ${summary.evidenceFiles}`
    );

    console.log(
        `Screenshots          : ${summary.screenshots}`
    );

    console.log('');

    console.log(
        'Evidence types:'
    );

    console.log(
        `- Screenshot: ${summary.screenshots}`
    );

    console.log(
        `- Error Context: ${summary.errorContexts}`
    );

    console.log(
        `- Trace: ${summary.traces}`
    );

    console.log(
        `- Video: ${summary.videos}`
    );

    console.log('');

    console.log(
        '=========================================='
    );

    console.log(
        'EXCEL REPORT GENERATED SUCCESSFULLY'
    );

    console.log(
        '=========================================='
    );

    console.log('');

    console.log(output);
}

main().catch(error => {

    console.error(
        '[FAILED] Report generation failed:',
        error
    );

    process.exit(1);
});
