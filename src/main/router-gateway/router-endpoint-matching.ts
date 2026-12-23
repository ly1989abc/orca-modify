// Endpoint parsing and loopback-aware equality for the model-router gateway.

import * as net from 'node:net'

function defaultPort(protocol: string): number {
  return protocol === 'https:' ? 443 : 80
}

/** http/https host:port; null when the URL is not one we can probe. */
export function routerGatewayHostPort(url: string): { host: string; port: number } | null {
  let parsed: URL
  try {
    parsed = new URL(url)
  } catch {
    return null
  }
  if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
    return null
  }
  const host = parsed.hostname
  if (!host) {
    return null
  }
  return { host, port: parsed.port ? Number(parsed.port) : defaultPort(parsed.protocol) }
}

function canonicalIPv4Host(host: string): string {
  const octets = host.split('.').map(Number)
  if (
    octets.length !== 4 ||
    octets.some((octet) => !Number.isInteger(octet) || octet < 0 || octet > 255)
  ) {
    return host
  }
  const [a, b, c, d] = octets
  if (a === 127 || (a === 0 && b === 0 && c === 0 && d === 0)) {
    return 'loopback'
  }
  return `${a}.${b}.${c}.${d}`
}

function parseIPv6Groups(host: string): number[] | null {
  const parts = host.split('::')
  if (parts.length > 2) {
    return null
  }
  const parseSide = (side: string): number[] | null => {
    if (side === '') {
      return []
    }
    const groups: number[] = []
    for (const token of side.split(':')) {
      if (token.includes('.')) {
        const octets = token.split('.').map(Number)
        if (
          octets.length !== 4 ||
          octets.some((octet) => !Number.isInteger(octet) || octet < 0 || octet > 255)
        ) {
          return null
        }
        groups.push((octets[0] << 8) | octets[1], (octets[2] << 8) | octets[3])
        continue
      }
      if (!/^[0-9a-f]{1,4}$/i.test(token)) {
        return null
      }
      groups.push(Number.parseInt(token, 16))
    }
    return groups
  }
  const head = parseSide(parts[0])
  if (head === null) {
    return null
  }
  if (parts.length === 1) {
    return head.length === 8 ? head : null
  }
  const tail = parseSide(parts[1])
  if (tail === null || head.length + tail.length > 7) {
    return null
  }
  return [...head, ...Array.from({ length: 8 - head.length - tail.length }, () => 0), ...tail]
}

function ipv4FromGroups(high: number, low: number): string {
  return `${high >> 8}.${high & 0xff}.${low >> 8}.${low & 0xff}`
}

function canonicalIPv6Host(host: string): string {
  const groups = parseIPv6Groups(host)
  if (groups === null) {
    return host
  }
  if (groups.slice(0, 5).every((group) => group === 0)) {
    if (groups[5] === 0xffff) {
      return canonicalIPv4Host(ipv4FromGroups(groups[6], groups[7]))
    }
    if (groups[5] === 0) {
      if (groups[6] === 0 && (groups[7] === 0 || groups[7] === 1)) {
        return 'loopback'
      }
      return canonicalIPv4Host(ipv4FromGroups(groups[6], groups[7]))
    }
  }
  return groups.map((group) => group.toString(16)).join(':')
}

/** Collapse loopback, unspecified, IPv4-mapped and trailing-dot host spellings to one endpoint token. */
function canonicalRouterHost(host: string): string {
  let bare = host.toLowerCase()
  if (bare.startsWith('[') && bare.endsWith(']')) {
    bare = bare.slice(1, -1)
  }
  const version = net.isIP(bare)
  if (version === 4) {
    return canonicalIPv4Host(bare)
  }
  if (version === 6) {
    return canonicalIPv6Host(bare)
  }
  const dns = bare.replace(/\.+$/, '')
  if (dns === 'localhost' || dns.endsWith('.localhost')) {
    return 'loopback'
  }
  return dns
}

export function sameRouterEndpoint(
  a: { host: string; port: number },
  b: { host: string; port: number }
): boolean {
  return a.port === b.port && canonicalRouterHost(a.host) === canonicalRouterHost(b.host)
}
