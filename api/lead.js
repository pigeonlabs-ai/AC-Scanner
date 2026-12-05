import { db, configured } from '../lib/supabase.js';

export default async function handler(req, res) {
  if (req.method !== 'POST') return res.status(405).json({ error: 'Method not allowed.' });
  if (!configured()) return res.status(503).json({ error: 'Contact form is not configured yet.' });
  if (req.body?.website) return res.status(200).json({ ok: true });
  const email = String(req.body?.email || '').trim().toLowerCase();
  const scanId = String(req.body?.scanId || '');
  if (email.length > 254 || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) return res.status(400).json({ error: 'Enter a valid email address.' });
  if (!/^[0-9a-f-]{36}$/i.test(scanId)) return res.status(400).json({ error: 'Invalid scan ID.' });
  try {
    await db('rpc/submit_lead', { method: 'POST', body: JSON.stringify({ p_scan_id: scanId, p_email: email }) });
    return res.status(201).json({ ok: true });
  } catch (error) {
    if (/lead limit/i.test(error.message)) return res.status(429).json({ error: 'This report has received enough contact requests.' });
    return res.status(502).json({ error: 'Could not save your request. Please try again.' });
  }
}
