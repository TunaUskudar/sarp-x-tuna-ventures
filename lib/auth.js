import { createHash, timingSafeEqual } from 'node:crypto';

const hash = (s) => createHash('sha256').update(String(s)).digest();

// Every API route calls this first. Returns true when the request carries the team passcode;
// otherwise it has already answered. With no passcode configured the site stays closed.
export function gate(req, res) {
  res.setHeader('Cache-Control', 'no-store');
  const want = process.env.RADAR_PASSCODE;
  if (!want) {
    res.status(503).json({ error: 'setup', message: 'Set RADAR_PASSCODE in the Vercel project settings, then redeploy.' });
    return false;
  }
  const got = req.headers['x-radar-key'];
  if (typeof got !== 'string' || !timingSafeEqual(hash(got), hash(want))) {
    res.status(401).json({ error: 'passcode', message: 'Wrong or missing passcode.' });
    return false;
  }
  return true;
}
