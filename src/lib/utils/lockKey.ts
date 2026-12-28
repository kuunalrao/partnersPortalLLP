// src/lib/utils/lockKey.ts

const GENERIC_EMAIL_DOMAINS = new Set([
  'gmail.com',
  'yahoo.com',
  'yahoo.co.in',
  'outlook.com',
  'hotmail.com',
  'icloud.com',
  'rediffmail.com',
  'protonmail.com',
  'live.com',
]);

/**
 * Normalizes a company website URL, domain, or corporate email to bare lowercase domain.
 * Example: "https://www.ClientDomain.in/about" -> "clientdomain.in"
 */
export function normalizeDomain(raw: string): string {
  if (!raw) return '';
  let value = raw.trim().toLowerCase();

  // Extract domain if an email address was pasted
  if (value.includes('@')) {
    value = value.split('@').pop() || '';
  }

  // Strip protocol, www., paths, query strings, ports
  value = value
    .replace(/^https?:\/\//, '')
    .replace(/^www\./, '')
    .split('/')[0]
    .split('?')[0]
    .split('#')[0]
    .split(':')[0]
    .trim();

  return value;
}

export function isGenericDomain(domainNorm: string): boolean {
  return GENERIC_EMAIL_DOMAINS.has(domainNorm.toLowerCase());
}

/**
 * Extracts normalized 10-digit Indian mobile number.
 * Example: "+91 98765-43210" -> "9876543210"
 */
export function normalizePhone10d(raw: string): string {
  if (!raw) return '';
  const digits = raw.replace(/\D/g, '');

  if (digits.length === 12 && digits.startsWith('91')) {
    return digits.slice(2);
  }
  if (digits.length === 11 && digits.startsWith('0')) {
    return digits.slice(1);
  }
  if (digits.length > 10) {
    return digits.slice(-10);
  }
  return digits;
}

/**
 * Converts phone input into E.164 format (+91XXXXXXXXXX).
 */
export function formatPhoneE164(raw: string): string {
  const tenDigit = normalizePhone10d(raw);
  if (tenDigit.length !== 10) return raw.trim();
  return `+91${tenDigit}`;
}

/**
 * Computes SHA-256 hex digest using Web Crypto API (with deterministic fallback for non-HTTPS LAN dev).
 */
export async function sha256Hex(input: string): Promise<string> {
  if (typeof window !== 'undefined' && window.crypto?.subtle) {
    const encoded = new TextEncoder().encode(input);
    const hashBuffer = await window.crypto.subtle.digest('SHA-256', encoded);
    return Array.from(new Uint8Array(hashBuffer))
      .map((b) => b.toString(16).padStart(2, '0'))
      .join('');
  }

  // Pure-JS FNV-1a 64-bit fallback only if crypto.subtle is unavailable
  let h1 = 0xdeadbeef ^ input.length;
  let h2 = 0x41c6ce57 ^ input.length;
  for (let i = 0; i < input.length; i++) {
    const ch = input.charCodeAt(i);
    h1 = Math.imul(h1 ^ ch, 2654435761);
    h2 = Math.imul(h2 ^ ch, 1597334677);
  }
  h1 = Math.imul(h1 ^ (h1 >>> 16), 2246822507) ^ Math.imul(h2 ^ (h2 >>> 13), 3266489909);
  h2 = Math.imul(h2 ^ (h2 >>> 16), 2246822507) ^ Math.imul(h1 ^ (h1 >>> 13), 3266489909);
  return (4294967296 * (2097151 & h2) + (h1 >>> 0)).toString(16).padStart(16, '0');
}

export interface ComputedDealKeys {
  domainNorm: string;
  phone10d: string;
  phoneE164: string;
  combinedLockKey: string;
  domainLockDocId: string | null;
  phoneLockDocId: string | null;
}

/**
 * Generates atomic lock IDs for both domain and phone so that a duplicate on EITHER
 * field routes the second submission to CONFLICT_HOLD.
 */
export async function computeDealLockKeys(
  rawDomain: string,
  rawPhone: string
): Promise<ComputedDealKeys> {
  const domainNorm = normalizeDomain(rawDomain);
  const phone10d = normalizePhone10d(rawPhone);
  const phoneE164 = formatPhoneE164(rawPhone);

  const usableDomain = domainNorm && !isGenericDomain(domainNorm) ? domainNorm : '';
  const combinedSource = usableDomain || phone10d;

  const [combinedLockKey, domainHash, phoneHash] = await Promise.all([
    sha256Hex(`${usableDomain}|${phone10d}` || combinedSource),
    usableDomain ? sha256Hex(`domain:${usableDomain}`) : Promise.resolve(null),
    phone10d.length === 10 ? sha256Hex(`phone:${phone10d}`) : Promise.resolve(null),
  ]);

  return {
    domainNorm: usableDomain || domainNorm,
    phone10d,
    phoneE164,
    combinedLockKey,
    domainLockDocId: domainHash ? `dom_${domainHash}` : null,
    phoneLockDocId: phoneHash ? `ph_${phoneHash}` : null,
  };
}

/**
 * Generates readable sequential-style business codes (e.g., DEAL-2026-8412).
 */
export function generateBusinessCode(prefix: 'DEAL' | 'RET' | 'COM' | 'INV' | 'AWF-PTR'): string {
  const year = new Date().getFullYear();
  const suffix = Math.floor(1000 + Math.random() * 9000);
  if (prefix === 'AWF-PTR') {
    return `AWF-PTR-${suffix}`;
  }
  return `${prefix}-${year}-${suffix}`;
}
