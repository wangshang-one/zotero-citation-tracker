function parseIpv4(hostname: string): number[] | null {
  const parts = hostname.split(".");
  if (parts.length !== 4) return null;
  const octets = parts.map(Number);
  return octets.every(
    (octet, index) =>
      Number.isInteger(octet) &&
      octet >= 0 &&
      octet <= 255 &&
      String(octet) === parts[index],
  )
    ? octets
    : null;
}

function isPublicIpv4(octets: number[]): boolean {
  const [first, second, third] = octets;
  if (first === 0 || first === 10 || first === 127 || first >= 224) {
    return false;
  }
  if (first === 100 && second >= 64 && second <= 127) return false;
  if (first === 169 && second === 254) return false;
  if (first === 172 && second >= 16 && second <= 31) return false;
  if (first === 192 && second === 168) return false;
  if (first === 192 && second === 0 && (third === 0 || third === 2)) {
    return false;
  }
  if (first === 198 && (second === 18 || second === 19)) return false;
  if (first === 198 && second === 51 && third === 100) return false;
  if (first === 203 && second === 0 && third === 113) return false;
  return true;
}

function parseIpv6(hostname: string): number[] | null {
  let value = hostname.replace(/^\[|\]$/g, "").toLowerCase();
  if (!value || value.includes("%")) return null;

  const ipv4Match = value.match(/(?:^|:)(\d+\.\d+\.\d+\.\d+)$/);
  if (ipv4Match) {
    const ipv4 = parseIpv4(ipv4Match[1]);
    if (!ipv4) return null;
    const replacement = `${((ipv4[0] << 8) | ipv4[1]).toString(16)}:${(
      (ipv4[2] << 8) |
      ipv4[3]
    ).toString(16)}`;
    value = value.slice(0, -ipv4Match[1].length) + replacement;
  }

  if ((value.match(/::/g) || []).length > 1) return null;
  const [leftText, rightText] = value.split("::");
  const parseSide = (side: string | undefined): number[] | null => {
    if (!side) return [];
    const words = side.split(":");
    if (
      words.some((word) => !/^[0-9a-f]{1,4}$/.test(word)) ||
      words.length > 8
    ) {
      return null;
    }
    return words.map((word) => Number.parseInt(word, 16));
  };
  const left = parseSide(leftText);
  const right = parseSide(rightText);
  if (!left || !right) return null;
  const hasCompression = value.includes("::");
  const missing = 8 - left.length - right.length;
  if ((!hasCompression && missing !== 0) || (hasCompression && missing < 1)) {
    return null;
  }
  return [...left, ...Array(missing).fill(0), ...right];
}

function isPublicIpv6(words: number[]): boolean {
  if (words.length !== 8) return false;
  const allZeroPrefix = words.slice(0, 6).every((word) => word === 0);
  if (allZeroPrefix) {
    const embedded = [
      words[6] >> 8,
      words[6] & 255,
      words[7] >> 8,
      words[7] & 255,
    ];
    return words[6] !== 0 || words[7] > 1 ? isPublicIpv4(embedded) : false;
  }
  const mappedIpv4 =
    words.slice(0, 5).every((word) => word === 0) && words[5] === 0xffff;
  if (mappedIpv4) {
    return isPublicIpv4([
      words[6] >> 8,
      words[6] & 255,
      words[7] >> 8,
      words[7] & 255,
    ]);
  }
  if ((words[0] & 0xfe00) === 0xfc00) return false;
  if ((words[0] & 0xffc0) === 0xfe80) return false;
  if ((words[0] & 0xff00) === 0xff00) return false;
  if (words[0] === 0x2001 && words[1] === 0x0db8) return false;
  return (words[0] & 0xe000) === 0x2000;
}

function hasPublicHostname(url: URL): boolean {
  const hostname = url.hostname.replace(/\.$/, "").toLowerCase();
  if (!hostname) return false;
  const ipv4 = parseIpv4(hostname);
  if (ipv4) return isPublicIpv4(ipv4);
  if (hostname.includes(":")) {
    const ipv6 = parseIpv6(hostname);
    return Boolean(ipv6 && isPublicIpv6(ipv6));
  }
  if (hostname === "localhost" || hostname.endsWith(".localhost")) {
    return false;
  }
  return hostname.includes(".");
}

function parsePublicHttpUrl(value: string, baseURL?: string): URL | null {
  const trimmed = value.trim();
  if (!trimmed) return null;
  try {
    let base: URL | undefined;
    if (baseURL !== undefined) {
      base = new URL(baseURL);
      if (
        !/^https?:$/.test(base.protocol) ||
        base.username ||
        base.password ||
        !hasPublicHostname(base)
      ) {
        return null;
      }
    }
    const url = new URL(trimmed, base?.href);
    if (
      !/^https?:$/.test(url.protocol) ||
      url.username ||
      url.password ||
      !hasPublicHostname(url)
    ) {
      return null;
    }
    return url;
  } catch {
    return null;
  }
}

export function normalizePublicHttpUrl(
  value: string | null | undefined,
  baseURL?: string,
): string | null {
  if (!value) return null;
  return parsePublicHttpUrl(value, baseURL)?.href || null;
}
