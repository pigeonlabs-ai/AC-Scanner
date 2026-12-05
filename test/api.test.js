import test from 'node:test';
import assert from 'node:assert/strict';

process.env.SUPABASE_URL = 'https://db.example.test';
process.env.SUPABASE_SERVICE_ROLE_KEY = 'test-key';
const { default: scan } = await import('../api/scan.js');
const { default: result } = await import('../api/result.js');
const { default: lead } = await import('../api/lead.js');
const id = '00000000-0000-0000-0000-000000000001';

function response() {
  return {
    status(code) { this.code = code; return this; },
    json(body) { this.body = body; return this; }
  };
}

test('scan, result, and lead APIs use the server-side Supabase contract', async () => {
  const calls = [];
  globalThis.fetch = async (url, options) => {
    calls.push({ url: String(url), options });
    const payload = String(url).includes('submit_scan') ? id :
      String(url).includes('submit_lead') ? true :
      [{ id, target: 'pigeonlabs.ai', status: 'completed', report: { score: 0 } }];
    return new Response(JSON.stringify(payload), { status: 200, headers: { 'Content-Type': 'application/json' } });
  };
  const queued = response();
  await scan({ method: 'POST', body: { target: 'https://pigeonlabs.ai/app' }, headers: { 'x-forwarded-for': '8.8.8.8' } }, queued);
  assert.equal(queued.code, 202);
  assert.equal(queued.body.id, id);
  assert.equal(JSON.parse(calls[0].options.body).p_target, 'pigeonlabs.ai');
  assert.equal(calls[0].options.headers.Authorization, 'Bearer test-key');

  const loaded = response();
  await result({ method: 'GET', query: { id } }, loaded);
  assert.equal(loaded.body.report.score, 0);

  const contact = response();
  await lead({ method: 'POST', body: { email: 'person@example.com', scanId: id } }, contact);
  assert.equal(contact.code, 201);
  assert.equal(JSON.parse(calls[2].options.body).p_email, 'person@example.com');
});
