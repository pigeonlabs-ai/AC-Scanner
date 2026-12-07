import { db, configured } from '../lib/supabase.js';

const SCAN_ID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

export default async function handler(req, res) {
  res.setHeader?.('Cache-Control', 'no-store');
  if (req.method !== 'POST') return res.status(405).json({ error: 'Method not allowed.' });
  if (!configured()) return res.status(503).json({ error: 'Email notifications are not available yet.' });
  if (req.body?.website) return res.status(202).json({ ok: true });
  const scanId = String(req.body?.scanId || '');
  const email = String(req.body?.email || '').trim().toLowerCase();
  if (!SCAN_ID.test(scanId)) return res.status(400).json({ error: 'Invalid scan ID.' });
  if (email.length > 254 || !EMAIL.test(email)) return res.status(400).json({ error: 'Enter a valid email address.' });
  const ip = (req.headers['x-forwarded-for'] || '').split(',')[0].trim().slice(0, 64) || 'unknown';
  try {
    await db('rpc/subscribe_scan_notification', {
      method: 'POST',
      body: JSON.stringify({ p_scan_id: scanId, p_email: email, p_requester_ip: ip })
    });
    return res.status(202).json({ ok: true });
  } catch (error) {
    console.error('Scan notification subscription failed', { status: error.status, message: error.message });
    if (/scan not found/i.test(error.message)) return res.status(404).json({ error: 'Scan not found.' });
    if (/notification (?:rate )?limit reached/i.test(error.message)) return res.status(429).json({ error: 'Notification limit reached for this scan.' });
    return res.status(502).json({ error: 'Could not save your email. Please try again.' });
  }
}
