require('dotenv').config();
const path = require('path');

const BASE_URL = process.env.BASE_URL || 'https://gcc-app-dev.ambitiouspond-569c49bf.southeastasia.azurecontainerapps.io';
const AR_PATH = process.env.AR_PATH || '/ar';
const STORAGE_STATE_PATH = path.resolve(
  process.cwd(),
  process.env.STORAGE_STATE_PATH || 'testContexts/storageState.json'
);

// Outlook Web App — separate login/session from the GCC Touchless app above,
// used only to send load-test emails with attachments (a different Microsoft
// sign-in flow, so it gets its own stored session file).
const OWA_URL = process.env.OWA_URL || 'https://outlook.office.com/mail/';
const OWA_STORAGE_STATE_PATH = path.resolve(
  process.cwd(),
  process.env.OWA_STORAGE_STATE_PATH || 'testContexts/owaStorageState.json'
);

module.exports = {
  BASE_URL,
  AR_PATH,
  AR_URL: `${BASE_URL}${AR_PATH}`,
  SIGN_IN_PATH: '/sign-in',
  STORAGE_STATE_PATH,
  OWA_URL,
  OWA_STORAGE_STATE_PATH,
  SCREENSHOTS_DIR: path.resolve(process.cwd(), 'screenshots'),
  credentials: {
    username: process.env.PIL_TEST_USERNAME || '',
    password: process.env.PIL_TEST_PASSWORD || '',
  },
  timeouts: {
    action: 15000,
    navigation: 45000,
    expect: 20000, // raised from 10s 2026-10-19: page headings took >10s under load
  },
};
