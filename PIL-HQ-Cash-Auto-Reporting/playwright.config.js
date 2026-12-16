const fs = require('fs');
const path = require('path');
const { defineConfig } = require('@playwright/test');

// ============================================================================
// Each tester must change ONLY the line below, to their own application's
// folder, e.g. 'C:/Playwright/GTC'. Every path used further down (testDir,
// outputDir, the HTML report folder, and the JSON result file) is derived
// from this single constant, so there is exactly one line to edit here --
// not four separate ones scattered through the file (a real, easy-to-miss
// mistake in an earlier version of this file: the reporter's outputFolder/
// outputFile still pointed at the placeholder path even after testDir/
// outputDir were correctly updated, which silently broke the scheduler's
// JSON handoff to generate-report.js).
// ============================================================================
const APP_ROOT = 'C:/Playwright/PIL-HQ-Cash-Auto-Reporting';

// The specs under "Modules script" were ported from PIL_HQ_Cash's own
// tests/ suite as-is (see testContexts/baseTest.js) rather than rewritten
// to this template's persistent-profile fixture pattern. That means they
// still rely on playwright.config.js itself to supply an authenticated
// storageState and to self-heal an expired one before any spec starts --
// exactly like PIL_HQ_Cash's own config does.
const STORAGE_STATE_PATH = path.join(APP_ROOT, 'testContexts', 'storageState.json');
const hasStorageState = fs.existsSync(STORAGE_STATE_PATH);

module.exports = defineConfig({

    testDir: APP_ROOT,
    globalSetup: require.resolve(path.join(APP_ROOT, 'utils', 'globalSetup')),

    fullyParallel: false,
    workers: 1,
    retries: 0,
    forbidOnly: false,

    timeout: 40 * 60 * 1000,

    outputDir: `${APP_ROOT}/test-results`,
    preserveOutput: 'always',

    reporter: [
        ['list'],

        [
            'html',
            {
                outputFolder: `${APP_ROOT}/playwright-report`,
                open: 'never'
            }
        ],

        [
            'json',
            {
                outputFile: `${APP_ROOT}/last-run.json`
            }
        ]
    ],

    use: {
        headless: true,

        // Reuse the session captured by "npm run auth:login" (ported into
        // testContexts/ alongside the specs) -- Microsoft SSO can't be
        // driven headlessly. globalSetup above keeps this file valid/fresh
        // before each run; this just tells every test to load it.
        ...(hasStorageState ? { storageState: STORAGE_STATE_PATH } : {}),

        screenshot: 'on',

        video: 'retain-on-failure',

        trace: 'retain-on-failure',

        ignoreHTTPSErrors: true,

        // Without these, an action on an element the app no longer renders
        // (e.g. the removed "Match Accuracy" dashboard card, 2026-10-19)
        // waits out the full 40-min test timeout instead of failing fast.
        actionTimeout: 30 * 1000,
        navigationTimeout: 60 * 1000,

        viewport: {
            width: 1280,
            height: 720
        }
    },

    projects: [
        {
            name: 'chromium'
        }
    ],

    reportSlowTests: {
        max: 5,
        threshold: 300000
    }
});
