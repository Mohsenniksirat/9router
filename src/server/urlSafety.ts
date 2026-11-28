import dns from 'node:dns/promises';
import net from 'node:net';

const BLOCKED_HOSTNAMES = new Set([
  'localhost',
  'localhost.localdomain',
  'metadata.google.internal',
  'metadata',
  'instance-data',
]);

function isPrivateOrReservedIPv4(ip: string): boolean {
  const parts = ip.split('.').map(Number);
  if (parts.length !== 4 || parts.some((n) => Number.isNaN(n) || n < 0 || n > 255)) {
    return true;
  }
  const [a, b] = parts;
  if (a === 0) return true; // 0.0.0.0/8
  if (a === 10) return true; // 10.0.0.0/8
  if (a === 127) return true; // 127.0.0.0/8 loopback
  if (a === 169 && b === 254) return true; // 169.254.0.0/16 link-local & cloud metadata
  if (a === 172 && b >= 16 && b <= 31) return true; // 172.16.0.0/12
  if (a === 192 && b === 168) return true; // 192.168.0.0/16
  if (a === 100 && b >= 64 && b <= 127) return true; // 100.64.0.0/10 CGNAT
  if (a >= 224) return true; // multicast & reserved
  return false;
}

function isPrivateOrReservedIPv6(ip: string): boolean {
  const lower = ip.toLowerCase();
  if (lower === '::1' || lower === '::') return true;
  if (lower.startsWith('fe80:') || lower.startsWith('fc') || lower.startsWith('fd')) return true;
  if (lower.startsWith('::ffff:')) {
    const v4 = lower.slice(7);
    if (net.isIPv4(v4)) return isPrivateOrReservedIPv4(v4);
  }
  return false;
}

function isBlockedIp(ip: string): boolean {
  const ipType = net.isIP(ip);
  if (ipType === 4) return isPrivateOrReservedIPv4(ip);
  if (ipType === 6) return isPrivateOrReservedIPv6(ip);
  return true;
}

export async function validateOutboundUrl(rawUrl: string): Promise<URL> {
  if (typeof rawUrl !== 'string' || rawUrl.trim().length === 0 || rawUrl.length > 1024) {
    throw new Error('Invalid endpoint URL');
  }

  let parsed: URL;
  try {
    parsed = new URL(rawUrl.trim());
  } catch {
    throw new Error('Malformed endpoint URL');
  }

  if (parsed.protocol !== 'https:') {
    throw new Error('Only secure https:// endpoints are permitted');
  }

  if (parsed.username || parsed.password) {
    throw new Error('Credentials in URL are not permitted');
  }

  const host = parsed.hostname.toLowerCase().replace(/\.$/, '');
  if (
    !host ||
    BLOCKED_HOSTNAMES.has(host) ||
    host.endsWith('.local') ||
    host.endsWith('.internal') ||
    host.endsWith('.localhost')
  ) {
    throw new Error('Local or internal hostnames are blocked');
  }

  // Block raw IP addresses that fall in private/reserved space
  if (net.isIP(host)) {
    if (isBlockedIp(host)) {
      throw new Error('Private or loopback IP addresses are blocked');
    }
    return parsed;
  }

  // Resolve DNS and verify none of the records point to private/loopback addresses
  try {
    const records = await dns.lookup(host, { all: true });
    if (!records.length) {
      throw new Error('Hostname could not be resolved');
    }
    for (const rec of records) {
      if (isBlockedIp(rec.address)) {
        throw new Error('Endpoint resolves to a blocked private or loopback address');
      }
    }
  } catch (err) {
    if (err instanceof Error && err.message.includes('blocked')) {
      throw err;
    }
    throw new Error(`Could not resolve endpoint host: ${host}`);
  }

  return parsed;
}

export function sanitizeCustomHeaders(
  headers?: Record<string, string>
): Record<string, string> {
  const safe: Record<string, string> = {};
  if (!headers || typeof headers !== 'object') return safe;
  const forbidden = new Set([
    'host',
    'content-length',
    'connection',
    'transfer-encoding',
    'cookie',
    'x-forwarded-for',
    'x-forwarded-host',
  ]);
  for (const [k, v] of Object.entries(headers)) {
    if (typeof k !== 'string' || typeof v !== 'string') continue;
    const key = k.trim();
    if (!key || key.length > 64 || !/^[a-zA-Z0-9-]+$/.test(key)) continue;
    if (forbidden.has(key.toLowerCase())) continue;
    const val = v.replace(/[\r\n]/g, '').trim();
    if (val.length <= 512) {
      safe[key] = val;
    }
  }
  return safe;
}
