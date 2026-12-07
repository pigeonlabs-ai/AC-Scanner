import test from 'node:test';
import assert from 'node:assert/strict';

process.env.SUPABASE_URL = 'https://db.example.test';
process.env.SUPABASE_SERVICE_ROLE_KEY = 'test-key';
const { default: scan } = await import('../api/scan.js');
const { default: result } = await import('../api/result.js');
const { default: lead } = await import('../api/lead.js');
const { default: notify } = await import('../api/notify.js');
const id = '00000000-0000-0000-0000-000000000001';

function response() {
  return {
    status(code) { this.code = code; return this; },
    json(body) { this.body = body; return this; }
  };
}

test('scan results stay in scanner Supabase and contacts reach the Pigeon Labs lead API', async () => {
  const calls = [];
  globalThis.fetch = async (url, options) => {
    calls.push({ url: String(url), options });
    const payload = String(url).includes('target=eq.') ? [] :
      String(url).includes('submit_scan') ? id :
      String(url).includes('/api/leads') ? { success: true } :
      [{ id, target: 'pigeonlabs.ai', status: 'completed', report: { score: 0 } }];
    return new Response(JSON.stringify(payload), { status: 200, headers: { 'Content-Type': 'application/json' } });
  };
  const queued = response();
  await scan({ method: 'POST', body: { target: 'https://pigeonlabs.ai/app' }, headers: { 'x-forwarded-for': '8.8.8.8' } }, queued);
  assert.equal(queued.code, 202);
  assert.equal(queued.body.id, id);
  assert.match(calls[0].url, /target=eq.pigeonlabs.ai/);
  assert.equal(JSON.parse(calls[1].options.body).p_target, 'pigeonlabs.ai');
  assert.equal(calls[1].options.headers.Authorization, 'Bearer test-key');

  const loaded = response();
  await result({ method: 'GET', query: { id } }, loaded);
  assert.equal(loaded.body.report.score, 0);

  const contact = response();
  await lead({ method: 'POST', body: { email: 'person@example.com', scanId: id, target: 'forged.example' } }, contact);
  assert.equal(contact.code, 201);
  assert.match(calls[3].url, /select=target,status/);
  assert.equal(calls[4].url, 'https://pigeonlabs.ai/api/leads');
  const submission = JSON.parse(calls[4].options.body);
  assert.equal(submission.email, 'person@example.com');
  assert.equal(submission.source, 'pigeonlabs_pqc_scanner');
  assert.match(submission.notes, /Scanned domain: pigeonlabs\.ai/);
  assert.doesNotMatch(submission.notes, /forged\.example/);
});

test('recent scan is reused before applying the new scan limit', async () => {
  const calls = [];
  globalThis.fetch = async (url) => {
    calls.push(String(url));
    return new Response(JSON.stringify([{ id, status: 'completed' }]), {
      status: 200, headers: { 'Content-Type': 'application/json' }
    });
  };
  const reused = response();
  await scan({ method: 'POST', body: { target: 'http://pigeonlabs.ai/path' }, headers: { 'x-forwarded-for': '8.8.8.8' } }, reused);
  assert.equal(reused.code, 202);
  assert.deepEqual(reused.body, { id, target: 'pigeonlabs.ai', status: 'completed' });
  assert.equal(calls.length, 1);
  assert.match(calls[0], /target=eq.pigeonlabs.ai/);
  const cutoff = new URL(calls[0]).searchParams.get('created_at').replace('gt.', '');
  assert.ok(Math.abs(Date.now() - new Date(cutoff).getTime() - 86400000) < 2000);
});

test('contact submission requires a completed scan', async () => {
  const calls = [];
  globalThis.fetch = async (url) => {
    calls.push(String(url));
    return new Response(JSON.stringify([{ target: 'pigeonlabs.ai', status: 'running' }]), {
      status: 200,
      headers: { 'Content-Type': 'application/json' }
    });
  };
  const contact = response();
  await lead({ method: 'POST', body: { email: 'person@example.com', scanId: id } }, contact);
  assert.equal(contact.code, 404);
  assert.equal(calls.length, 1);
});

test('full queue returns a capacity message', async () => {
  globalThis.fetch = async url => new Response(JSON.stringify(String(url).includes('submit_scan')
    ? { message: 'scan queue full' } : []), {
    status: String(url).includes('submit_scan') ? 400 : 200,
    headers: { 'Content-Type': 'application/json' }
  });
  const rejected = response();
  await scan({ method: 'POST', body: { target: 'pigeonlabs.ai' }, headers: { 'x-forwarded-for': '8.8.8.8' } }, rejected);
  assert.equal(rejected.code, 503);
  assert.match(rejected.body.error, /at capacity/);
});

test('result loads before the progress migration is applied', async () => {
  const calls = [];
  globalThis.fetch = async url => {
    calls.push(String(url));
    return new Response(JSON.stringify(calls.length === 1
      ? { message: 'column scans.progress does not exist' }
      : [{ id, target: 'pigeonlabs.ai', status: 'completed', report: { score: 0 } }]), {
      status: calls.length === 1 ? 400 : 200,
      headers: { 'Content-Type': 'application/json' }
    });
  };
  const loaded = response();
  await result({ method: 'GET', query: { id } }, loaded);
  assert.equal(loaded.code, 200);
  assert.equal(loaded.body.report.score, 0);
  assert.equal(calls.length, 2);
});

test('scan completion email stores an address for the real scan with requester limits', async () => {
  const calls = [];
  globalThis.fetch = async (url, options) => {
    calls.push({ url: String(url), options });
    return new Response(JSON.stringify(id), { status: 200, headers: { 'Content-Type': 'application/json' } });
  };
  const saved = response();
  await notify({ method: 'POST', body: { scanId: id, email: ' PERSON@EXAMPLE.COM ', website: '' },
    headers: { 'x-forwarded-for': '8.8.8.8, 10.0.0.1' } }, saved);
  assert.equal(saved.code, 202);
  assert.match(calls[0].url, /rpc\/subscribe_scan_notification/);
  assert.deepEqual(JSON.parse(calls[0].options.body), {
    p_scan_id: id, p_email: 'person@example.com', p_requester_ip: '8.8.8.8'
  });

  const invalid = response();
  await notify({ method: 'POST', body: { scanId: id, email: 'bad address' }, headers: {} }, invalid);
  assert.equal(invalid.code, 400);
  assert.equal(calls.length, 1);
});
