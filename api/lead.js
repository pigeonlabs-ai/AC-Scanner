import { db, configured } from '../lib/supabase.js';

const LEADS_ENDPOINT = 'https://pigeonlabs.ai/api/leads';
const SCAN_ID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export default async function handler(req, res) {
  if (req.method !== 'POST') return res.status(405).json({ error: 'Method not allowed.' });
  if (!configured()) return res.status(503).json({ error: 'Contact form is not configured yet.' });
  if (req.body?.website) return res.status(200).json({ ok: true });
  const email = String(req.body?.email || '').trim().toLowerCase();
  const scanId = String(req.body?.scanId || '');
  if (email.length > 254 || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) return res.status(400).json({ error: 'Enter a valid email address.' });
  if (!SCAN_ID.test(scanId)) return res.status(400).json({ error: 'Invalid scan ID.' });
  try {
    const scans = await db(`scans?id=eq.${scanId}&select=target,status`);
    const scan = scans[0];
    if (!scan || scan.status !== 'completed') return res.status(404).json({ error: 'Completed scan not found.' });

    const response = await fetch(LEADS_ENDPOINT, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        email,
        source: 'pigeonlabs_pqc_scanner',
        landingSlug: 'pqc-scanner',
        notes: `Scanned domain: ${scan.target}\nScan ID: ${scanId}`
      }),
      signal: AbortSignal.timeout(8000)
    });
    const result = await response.json().catch(() => null);
    if (!response.ok || result?.success !== true) {
      return res.status(502).json({ error: 'Could not send your request. Please try again.' });
    }
    return res.status(201).json({ ok: true });
  } catch {
    return res.status(502).json({ error: 'Could not send your request. Please try again.' });
  }
}
