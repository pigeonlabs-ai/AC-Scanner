import { normalizeTarget } from '../lib/target.js';
import { db, configured } from '../lib/supabase.js';

export default async function handler(req, res) {
  if (req.method !== 'POST') return res.status(405).json({ error: 'Method not allowed.' });
  if (!configured()) return res.status(503).json({ error: 'Scanning is not configured yet.' });
  try {
    const target = normalizeTarget(req.body?.target);
    const ip = (req.headers['x-forwarded-for'] || '').split(',')[0].trim().slice(0, 64) || 'unknown';
    const recent = await db(`scans?target=eq.${encodeURIComponent(target)}&created_at=gt.${encodeURIComponent(new Date(Date.now() - 86400000).toISOString())}&status=in.(queued,running,completed)&select=id,status&order=created_at.desc&limit=1`);
    if (recent.length) return res.status(202).json({ id: recent[0].id, target, status: recent[0].status });
    const rows = await db('rpc/submit_scan', { method: 'POST', body: JSON.stringify({ p_target: target, p_requester_ip: ip }) });
    return res.status(202).json({ id: rows, target, status: 'queued' });
  } catch (error) {
    const limited = /rate limit|recent scan/i.test(error.message);
    const queueFull = /scan queue full/i.test(error.message);
    return res.status(queueFull ? 503 : limited ? 429 : error.status >= 500 ? 502 : 400).json({ error: queueFull ? 'The scanner is at capacity. Please try again later.' : limited ? 'Scan limit reached. Please try again later.' : error.message });
  }
}
