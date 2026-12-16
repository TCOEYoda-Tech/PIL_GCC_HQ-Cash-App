const { LoginPage } = require('../pages/LoginPage');
const { DashboardPage } = require('../pages/DashboardPage');
const { CashInflowTrackerPage } = require('../pages/CashInflowTrackerPage');
const { ExceptionsPage } = require('../pages/ExceptionsPage');
const { GfsReceiptFilePage } = require('../pages/GfsReceiptFilePage');
const { GfsReceiptUploadPage } = require('../pages/GfsReceiptUploadPage');
const { CreatedReceiptsPage } = require('../pages/CreatedReceiptsPage');
const { AuditLogPage } = require('../pages/AuditLogPage');
const { SettingsPage } = require('../pages/SettingsPage');
const { MatchingWorkspacePage } = require('../pages/MatchingWorkspacePage');

/**
 * Bundles one instance of every page object against a single Playwright `page`,
 * so a spec can request one `pages` fixture instead of constructing each POM
 * individually. See testContexts/baseTest.js for how this is exposed as a fixture.
 */
class TestContext {
  constructor(page) {
    this.page = page;
    this.login = new LoginPage(page);
    this.dashboard = new DashboardPage(page);
    this.cashInflowTracker = new CashInflowTrackerPage(page);
    this.exceptions = new ExceptionsPage(page);
    this.gfsReceiptFile = new GfsReceiptFilePage(page);
    this.gfsReceiptUpload = new GfsReceiptUploadPage(page);
    this.createdReceipts = new CreatedReceiptsPage(page);
    this.auditLog = new AuditLogPage(page);
    this.settings = new SettingsPage(page);
    this.matchingWorkspace = new MatchingWorkspacePage(page);
  }
}

module.exports = { TestContext };
