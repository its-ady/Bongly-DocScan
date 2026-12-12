/**
 * Strict allowlist guard for outbound CA AIA / CRL certificate fetches.
 * Blocks IP literals, loopback, private/link-local addresses, non-HTTP(S) schemes,
 * and hosts outside recognized CCA India & trusted CA repositories.
 */

const ALLOWED_CA_DOMAIN_SUFFIXES = [
  'cca.gov.in',
  'gov.in',
  'nic.in',
  'uidai.gov.in',
  'ncodesolutions.com',
  'ncodesolutions.in',
  'gnfc.in',
  'emudhra.com',
  'emudhra.net',
  'emudhra.org',
  'safescrypt.com',
  'sify.com',
  'capricornca.com',
  'certificate.digital',
  'vsign.in',
  'verasys.in',
  'pantasign.com',
  'prodigisign.com',
  'xtratrust.com',
  'care4sign.com',
  'idrbtca.org.in',
  'cdac.in',
  'digicert.com',
  'globalsign.com',
  'sectigo.com',
  'entrust.net',
  'comodoca.com',
]

function isIpOrLocalHost(hostname: string): boolean {
  const h = hostname.toLowerCase().replace(/^\[|\]$/g, '')
  if (!h || h === 'localhost' || h.endsWith('.localhost') || h.endsWith('.local')) {
    return true
  }
  // Block any IPv4 literal
  if (/^\d{1,3}(\.\d{1,3}){3}$/.test(h)) return true
  // Block any IPv6 literal
  if (h.includes(':')) return true
  return false
}

export function isAllowedCaRepositoryUrl(rawUrl: string): boolean {
  try {
    const parsed = new URL(rawUrl.trim())
    if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') return false
    if (parsed.username || parsed.password) return false
    if (parsed.port && parsed.port !== '80' && parsed.port !== '443') return false

    const host = parsed.hostname.toLowerCase()
    if (isIpOrLocalHost(host)) return false

    return ALLOWED_CA_DOMAIN_SUFFIXES.some(
      (suffix) => host === suffix || host.endsWith(`.${suffix}`),
    )
  } catch {
    return false
  }
}
