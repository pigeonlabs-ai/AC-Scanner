import { normalizeTarget } from '../lib/target.js';
import { db, configured } from '../lib/supabase.js';

export default async function handler(req, res) {
  if (req.method !== 'POST') return res.status(405).json({ error: 'Method not allowed.' });
  if (!configured()) return res.status(503).json({ error: 'Scanning is not configured yet.' });
  try {
    const target = normalizeTarget(req.body?.target);
    const ip = (req.headers['x-forwarded-for'] || '').split(',')[0].trim().slice(0, 64) || 'unknown';
    const rows = await db('rpc/submit_scan', { method: 'POST', body: JSON.stringify({ p_target: target, p_requester_ip: ip }) });
    return res.status(202).json({ id: rows, target, status: 'queued' });
  } catch (error) {
    const limited = /rate limit|recent scan/i.test(error.message);
    return res.status(limited ? 429 : error.status >= 500 ? 502 : 400).json({ error: limited ? 'Scan limit reached. Please try again later.' : error.message });
  }
}
