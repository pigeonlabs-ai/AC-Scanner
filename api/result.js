import { db, configured } from '../lib/supabase.js';

export default async function handler(req, res) {
  if (req.method !== 'GET') return res.status(405).json({ error: 'Method not allowed.' });
  if (!configured()) return res.status(503).json({ error: 'Scanning is not configured yet.' });
  const id = String(req.query?.id || '');
  if (!/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(id)) return res.status(400).json({ error: 'Invalid scan ID.' });
  try {
    let rows;
    try {
      rows = await db(`scans?id=eq.${id}&select=id,target,status,created_at,started_at,finished_at,progress,report,error`);
    } catch (error) {
      if (!/progress/i.test(error.message)) throw error;
      rows = await db(`scans?id=eq.${id}&select=id,target,status,created_at,started_at,finished_at,report,error`);
    }
    if (!rows.length) return res.status(404).json({ error: 'Scan not found.' });
    return res.status(200).json(rows[0]);
  } catch { return res.status(502).json({ error: 'Could not load scan.' }); }
}
