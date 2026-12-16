/**
 * Negative/security test cases for the sign-in flow, authored directly against
 * the live app (not present in the original QA spreadsheet, which describes an
 * earlier username/password mockup). Each was verified manually against
 * https://gcc-app-dev.ambitiouspond-569c49bf.southeastasia.azurecontainerapps.io
 * before being automated — see tests/login.spec.js.
 */
module.exports = [
  {
    id: 'TC_NEG_001',
    title: 'Unauthenticated deep-link / non-existent AR sub-route does not expose app content',
    description:
      'Verify that requesting a nested or non-existent path under /ar (e.g. /ar/dashboard, /ar/does-not-exist) ' +
      'without a session returns a clean 404 rather than leaking the authenticated app shell or erroring.',
    preconditions: 'No session cookie present (unauthenticated browser context).',
    steps: '1. Request {baseUrl}/ar/dashboard directly.\n2. Request {baseUrl}/ar/does-not-exist directly.',
    expected: 'Both requests return HTTP 404 and no dashboard/app content is rendered.',
  },
  {
    id: 'TC_NEG_002',
    title: 'Invalid/garbage session cookie is treated as unauthenticated',
    description:
      'Verify that a malformed or garbage session cookie does not grant access to /ar and does not crash the app ' +
      '- it must be treated the same as having no session at all.',
    preconditions: 'Browser context seeded with a bogus "session" cookie value.',
    steps: '1. Set an invalid session cookie.\n2. Request {baseUrl}/ar.',
    expected: 'Request is redirected to /sign-in with a normal 200 response; no error page or stack trace is shown.',
  },
  {
    id: 'TC_NEG_003',
    title: 'Tampered returnTo with a foreign domain is not honored (open-redirect protection)',
    description:
      'Verify that supplying an external/attacker-controlled URL as the returnTo parameter does not cause the ' +
      'Microsoft OAuth redirect_uri to point off-origin, and the signed state payload does not carry the ' +
      'attacker URL through to post-login navigation.',
    preconditions: 'Unauthenticated browser context.',
    steps:
      '1. Request {baseUrl}/api/auth/sign-in?returnTo=https://evil.example.com directly.\n' +
      '2. Inspect the resulting login.microsoftonline.com redirect_uri and signed state payload.',
    expected:
      'redirect_uri stays on the app\'s own origin (…/api/auth/callback) and the state payload\'s returnTo ' +
      'safely defaults to "/" rather than the attacker-supplied URL.',
  },
  {
    id: 'TC_NEG_004',
    title: 'Script-injection style returnTo (javascript: URI) is not reflected or honored',
    description:
      'Verify that a returnTo value using the javascript: scheme is not reflected unsanitized into the auth flow ' +
      'and does not execute or get carried through as the post-login destination.',
    preconditions: 'Unauthenticated browser context.',
    steps: '1. Request {baseUrl}/api/auth/sign-in?returnTo=javascript:alert(1) directly.\n2. Inspect the resulting state payload.',
    expected: 'The app safely defaults returnTo to "/"; the javascript: payload is never reflected or executed.',
  },
];
