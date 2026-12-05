import test from 'node:test';
import assert from 'node:assert/strict';
import { normalizeTarget, isPublicIPv4 } from '../lib/target.js';

test('normalizes a domain and URL to a host', () => {
  assert.equal(normalizeTarget(' PigeonLabs.ai '), 'pigeonlabs.ai');
  assert.equal(normalizeTarget('https://www.pigeonlabs.ai/app?q=1'), 'www.pigeonlabs.ai');
});

test('rejects unsupported or internal targets', () => {
  for (const value of ['127.0.0.1', 'localhost', 'foo.local', 'https://example.com:8443',
    'ftp://example.com', 'https://u:p@example.com', 'http://192.168.1.1']) {
    assert.throws(() => normalizeTarget(value), value);
  }
});

test('distinguishes public and private IPv4 addresses', () => {
  assert.equal(isPublicIPv4('8.8.8.8'), true);
  for (const ip of ['127.0.0.1', '10.1.2.3', '169.254.1.1', '172.18.0.1',
    '192.168.0.1', '198.18.0.1', '203.0.113.4']) {
    assert.equal(isPublicIPv4(ip), false, ip);
  }
});
