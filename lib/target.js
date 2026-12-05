import { isIP } from 'node:net';

export function normalizeTarget(input) {
  if (typeof input !== 'string' || input.length > 2048) throw new Error('Enter a domain or URL.');
  const value = input.trim();
  if (!value) throw new Error('Enter a domain or URL.');
  let host;
  try {
    const url = new URL(value.includes('://') ? value : `https://${value}`);
    if (!['https:', 'http:'].includes(url.protocol) || url.username || url.password || url.port) throw new Error();
    host = url.hostname.toLowerCase().replace(/\.$/, '');
  } catch { throw new Error('Enter a valid public domain or URL without a custom port.'); }
  if (isIP(host)) throw new Error('Enter a domain. IP scans are not supported in this flow.');
  if (host.length > 253 || !host.includes('.') || /(?:^|\.)(localhost|local|internal|test|invalid|example)$/.test(host)) throw new Error('Enter a public domain.');
  const labels = host.split('.');
  if (labels.some(label => !/^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/.test(label))) throw new Error('Enter a valid public domain.');
  return host;
}

export function isPublicIPv4(ip) {
  const parts = ip.split('.').map(Number);
  if (parts.length !== 4 || parts.some(n => !Number.isInteger(n) || n < 0 || n > 255)) return false;
  const [a,b,c] = parts;
  if ([0,10,127].includes(a) || a >= 224 || (a === 100 && b >= 64 && b <= 127) ||
      (a === 169 && b === 254) || (a === 172 && b >= 16 && b <= 31) ||
      (a === 192 && (b === 168 || (b === 0 && c === 0) || (b === 0 && c === 2))) ||
      (a === 198 && (b === 18 || b === 19 || (b === 51 && c === 100))) ||
      (a === 203 && b === 0 && c === 113)) return false;
  return true;
}
