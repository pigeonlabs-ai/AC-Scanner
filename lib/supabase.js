const url = process.env.SUPABASE_URL?.replace(/\/$/, '');
const key = process.env.SUPABASE_SERVICE_ROLE_KEY;

export function configured() { return Boolean(url && key); }

export async function db(path, options = {}) {
  if (!configured()) throw new Error('Supabase is not configured.');
  const response = await fetch(`${url}/rest/v1/${path}`, {
    ...options,
    headers: {
      apikey: key,
      Authorization: `Bearer ${key}`,
      'Content-Type': 'application/json',
      ...(options.headers || {})
    },
    signal: AbortSignal.timeout(8000)
  });
  const body = await response.text();
  let data;
  try { data = body ? JSON.parse(body) : null; } catch { data = body; }
  if (!response.ok) {
    const error = new Error(typeof data === 'object' ? data.message || data.error || 'Database request failed.' : 'Database request failed.');
    error.status = response.status;
    throw error;
  }
  return data;
}
