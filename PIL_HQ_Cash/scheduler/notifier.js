/**
 * Sends PASS / FAIL / PARTIAL_PASS notifications to Microsoft Teams (webhook)
 * and/or email (SMTP), per scheduler-config.json's "notifications" block.
 *
 * Safe by default: if a channel is disabled, or its required settings are
 * missing, this no-ops with a log line instead of throwing — a scheduled run
 * should never fail just because notifications aren't configured yet.
 *
 * Secrets (webhook URL, SMTP credentials) are read from environment variables
 * FIRST, falling back to scheduler-config.json's values only if the env var
 * is unset — this keeps real credentials out of the committed config file.
 * See .env.example for the variable names.
 */
const nodemailer = require('nodemailer');

function resolveOverallStatus({ passed, failed, total }) {
  if (total === 0) return 'FAIL';
  if (failed === 0) return 'PASS';
  if (passed > 0) return 'PARTIAL_PASS';
  return 'FAIL';
}

function buildTeamsCard(summary) {
  const color = { PASS: '2EB886', FAIL: 'D64541', PARTIAL_PASS: 'F2C94C' }[summary.status] || '808080';
  return {
    '@type': 'MessageCard',
    '@context': 'http://schema.org/extensions',
    themeColor: color,
    summary: `PIL HQ Cash Application — ${summary.status}`,
    title: `PIL HQ Cash Application — ${summary.status} (${summary.scheduleName || summary.groupName})`,
    sections: [
      {
        facts: [
          { name: 'Run ID', value: summary.runId },
          { name: 'Passed', value: String(summary.passed) },
          { name: 'Failed', value: String(summary.failed) },
          { name: 'Skipped', value: String(summary.skipped) },
          { name: 'Duration', value: summary.durationSec ? `${summary.durationSec}s` : 'N/A' },
          { name: 'Machine', value: summary.machine },
          { name: 'Report', value: summary.reportPath },
        ],
      },
    ],
  };
}

async function sendTeamsNotification(config, summary, logger) {
  const teamsConfig = config.notifications?.teams;
  if (!teamsConfig?.enabled) {
    logger?.scheduler('Teams notification skipped (disabled in scheduler-config.json).');
    return { sent: false, reason: 'disabled' };
  }
  const webhookUrl = process.env.TEAMS_WEBHOOK_URL || teamsConfig.webhookUrl;
  if (!webhookUrl) {
    logger?.scheduler('Teams notification skipped (no webhook URL configured).');
    return { sent: false, reason: 'no-webhook-url' };
  }
  if (!teamsConfig.notifyOn.includes(summary.status)) {
    logger?.scheduler(`Teams notification skipped (notifyOn does not include ${summary.status}).`);
    return { sent: false, reason: 'not-in-notifyOn' };
  }

  const response = await fetch(webhookUrl, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(buildTeamsCard(summary)),
  });
  if (!response.ok) {
    throw new Error(`Teams webhook responded with HTTP ${response.status}`);
  }
  logger?.scheduler('Teams notification sent.');
  return { sent: true };
}

async function sendEmailNotification(config, summary, logger) {
  const emailConfig = config.notifications?.email;
  if (!emailConfig?.enabled) {
    logger?.scheduler('Email notification skipped (disabled in scheduler-config.json).');
    return { sent: false, reason: 'disabled' };
  }
  const host = process.env.SMTP_HOST || emailConfig.smtpHost;
  const user = process.env.SMTP_USER || emailConfig.username;
  const pass = process.env.SMTP_PASS || emailConfig.password;
  const to = (process.env.SMTP_TO || (emailConfig.to || []).join(',')).split(',').filter(Boolean);
  const from = process.env.SMTP_FROM || emailConfig.from;

  if (!host || !user || !pass || to.length === 0 || !from) {
    logger?.scheduler('Email notification skipped (SMTP host/credentials/recipients not fully configured).');
    return { sent: false, reason: 'incomplete-config' };
  }
  if (!emailConfig.notifyOn.includes(summary.status)) {
    logger?.scheduler(`Email notification skipped (notifyOn does not include ${summary.status}).`);
    return { sent: false, reason: 'not-in-notifyOn' };
  }

  const transporter = nodemailer.createTransport({
    host,
    port: Number(process.env.SMTP_PORT || emailConfig.smtpPort || 587),
    secure: !!emailConfig.secure,
    auth: { user, pass },
  });

  const html = `
    <h2>PIL HQ Cash Application — ${summary.status}</h2>
    <p><b>Schedule/Group:</b> ${summary.scheduleName || summary.groupName}</p>
    <p><b>Run ID:</b> ${summary.runId}</p>
    <ul>
      <li>Passed: ${summary.passed}</li>
      <li>Failed: ${summary.failed}</li>
      <li>Skipped: ${summary.skipped}</li>
      <li>Duration: ${summary.durationSec ? `${summary.durationSec}s` : 'N/A'}</li>
      <li>Machine: ${summary.machine}</li>
    </ul>
    <p><b>Report:</b> ${summary.reportPath}</p>
  `;

  await transporter.sendMail({
    from,
    to,
    subject: `PIL HQ Cash Application — ${summary.status} — ${summary.scheduleName || summary.groupName}`,
    html,
  });
  logger?.scheduler('Email notification sent.');
  return { sent: true };
}

async function notify(config, summary, logger) {
  const results = { teams: null, email: null };
  try {
    results.teams = await sendTeamsNotification(config, summary, logger);
  } catch (err) {
    logger?.error(`Teams notification failed: ${err.message}`);
    results.teams = { sent: false, reason: 'error', error: err.message };
  }
  try {
    results.email = await sendEmailNotification(config, summary, logger);
  } catch (err) {
    logger?.error(`Email notification failed: ${err.message}`);
    results.email = { sent: false, reason: 'error', error: err.message };
  }
  return results;
}

module.exports = { notify, resolveOverallStatus };
