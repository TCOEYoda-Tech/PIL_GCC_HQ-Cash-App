/**
 * Decodes (without verifying) the payload segment of a JWT, purely for
 * reading claims in assertions — e.g. confirming the auth flow's signed
 * `state` param safely defaults `returnTo` rather than reflecting a
 * tampered value. Never use this for anything security-sensitive; it does
 * not check the signature.
 */
function decodeJwtPayload(token) {
  const payloadSegment = token.split('.')[1];
  if (!payloadSegment) throw new Error('Not a JWT: missing payload segment');
  const base64 = payloadSegment.replace(/-/g, '+').replace(/_/g, '/');
  const json = Buffer.from(base64, 'base64').toString('utf8');
  return JSON.parse(json);
}

module.exports = { decodeJwtPayload };
