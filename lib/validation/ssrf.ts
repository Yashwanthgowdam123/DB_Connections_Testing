import dns from 'dns/promises';
import net from 'net';

const SUPABASE_HOST_REGEX = /^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.supabase\.(co|in)$/i;

function ipv4ToInt(ip: string): number {
  return ip
    .split('.')
    .reduce((acc, octet) => ((acc << 8) + Number.parseInt(octet, 10)) >>> 0, 0);
}

function inCidr4(ipInt: number, baseIp: string, prefixBits: number): boolean {
  const baseInt = ipv4ToInt(baseIp);
  const mask = prefixBits === 0 ? 0 : (~0 << (32 - prefixBits)) >>> 0;
  return (ipInt & mask) === (baseInt & mask);
}

export function isPrivateOrReservedIp(ip: string): boolean {
  const version = net.isIP(ip);
  if (version === 4) {
    const ipInt = ipv4ToInt(ip);
    return (
      inCidr4(ipInt, '0.0.0.0', 8) ||
      inCidr4(ipInt, '10.0.0.0', 8) ||
      inCidr4(ipInt, '100.64.0.0', 10) ||
      inCidr4(ipInt, '127.0.0.0', 8) ||
      inCidr4(ipInt, '169.254.0.0', 16) ||
      inCidr4(ipInt, '172.16.0.0', 12) ||
      inCidr4(ipInt, '192.0.0.0', 24) ||
      inCidr4(ipInt, '192.168.0.0', 16) ||
      inCidr4(ipInt, '198.18.0.0', 15) ||
      inCidr4(ipInt, '224.0.0.0', 4) ||
      inCidr4(ipInt, '240.0.0.0', 4)
    );
  }

  if (version === 6) {
    const lower = ip.toLowerCase();
    if (lower === '::1' || lower === '::') return true;
    if (lower.startsWith('fc') || lower.startsWith('fd')) return true; // Unique local fc00::/7
    if (lower.startsWith('fe8') || lower.startsWith('fe9') || lower.startsWith('fea') || lower.startsWith('feb')) {
      return true; // Link-local fe80::/10
    }
    if (lower.startsWith('ff')) return true; // Multicast ff00::/8
    if (lower.startsWith('::ffff:')) {
      const mappedV4 = lower.slice('::ffff:'.length);
      if (net.isIP(mappedV4) === 4) {
        return isPrivateOrReservedIp(mappedV4);
      }
      // Check hex-encoded IPv4-mapped form e.g. ::ffff:7f00:1
      const hexParts = mappedV4.split(':');
      if (hexParts.length === 2) {
        const hi = Number.parseInt(hexParts[0], 16);
        const lo = Number.parseInt(hexParts[1], 16);
        if (!Number.isNaN(hi) && !Number.isNaN(lo)) {
          const dotted = `${(hi >> 8) & 0xff}.${hi & 0xff}.${(lo >> 8) & 0xff}.${lo & 0xff}`;
          if (net.isIP(dotted) === 4) {
            return isPrivateOrReservedIp(dotted);
          }
        }
      }
      return true;
    }
    return false;
  }

  return false;
}

export function validateSupabaseProjectUrl(rawUrl: string): {
  valid: boolean;
  normalizedUrl?: string;
  error?: string;
} {
  if (typeof rawUrl !== 'string' || rawUrl.trim().length === 0) {
    return { valid: false, error: 'Project URL is required.' };
  }

  let parsed: URL;
  try {
    parsed = new URL(rawUrl.trim());
  } catch {
    return { valid: false, error: 'Project URL must be a valid HTTPS URL.' };
  }

  if (parsed.protocol !== 'https:') {
    return { valid: false, error: 'Only HTTPS Supabase project URLs are allowed.' };
  }

  if (parsed.username || parsed.password) {
    return { valid: false, error: 'Project URL must not contain embedded credentials.' };
  }

  if (parsed.port !== '') {
    return { valid: false, error: 'Custom ports are not allowed in Supabase project URLs.' };
  }

  if (parsed.search || parsed.hash || (parsed.pathname !== '/' && parsed.pathname !== '')) {
    return {
      valid: false,
      error: 'Project URL must be the base origin only (for example, https://your-ref.supabase.co).',
    };
  }

  const hostname = parsed.hostname.toLowerCase();

  if (
    hostname === 'localhost' ||
    hostname.endsWith('.localhost') ||
    hostname.endsWith('.local') ||
    hostname.endsWith('.internal') ||
    hostname.endsWith('.arpa')
  ) {
    return { valid: false, error: 'Local and internal hostnames are blocked.' };
  }

  const strippedHost = hostname.replace(/^\[|\]$/g, '');
  if (net.isIP(strippedHost) !== 0 || isPrivateOrReservedIp(strippedHost)) {
    return { valid: false, error: 'Direct IP addresses and private network targets are blocked.' };
  }

  if (!SUPABASE_HOST_REGEX.test(hostname)) {
    return {
      valid: false,
      error: 'Project URL must be an official Supabase domain (*.supabase.co or *.supabase.in).',
    };
  }

  return {
    valid: true,
    normalizedUrl: `https://${hostname}`,
  };
}

export async function assertSafeResolvedTarget(urlString: string): Promise<void> {
  const parsed = new URL(urlString);
  const hostname = parsed.hostname.toLowerCase();
  const originValidation = validateSupabaseProjectUrl(`https://${hostname}`);
  if (!originValidation.valid) {
    throw new Error(originValidation.error ?? 'Blocked outbound target URL.');
  }

  const records = await dns.lookup(hostname, { all: true, verbatim: true });
  if (!records || records.length === 0) {
    throw new Error('Unable to resolve target hostname.');
  }

  for (const record of records) {
    if (isPrivateOrReservedIp(record.address)) {
      throw new Error('Target hostname resolved to a private or reserved network address.');
    }
  }
}
