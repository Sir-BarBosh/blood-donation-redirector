import sites from "@/data/donation-sites.json";

export const FALLBACK_URL = "https://www.blood.co.uk/";
export const DEFAULT_GEO_URL = "https://get.geojs.io/v1/ip/geo.json";

export type SitesMap = Record<string, string>;

const IPV4_REGEX = /^(?:[0-9]{1,3}\.){3}[0-9]{1,3}$/;
const IPV6_REGEX = /^([0-9a-fA-F]{0,4}:){1,7}[0-9a-fA-F]{0,4}$/;

export function isValidHttpUrl(value: string): boolean {
  try {
    const url = new URL(value);
    return url.protocol === "http:" || url.protocol === "https:";
  } catch {
    return false;
  }
}

export function parseCountryOverride(
  countryParam: string | string[] | undefined,
): string | undefined {
  if (typeof countryParam === "string" && /^[A-Za-z]{2}$/.test(countryParam)) {
    return countryParam.toUpperCase();
  }
  return undefined;
}

export function extractClientIp(headersList: Pick<Headers, "get">): string {
  return (
    headersList.get("x-forwarded-for")?.split(",")[0]?.trim() ||
    headersList.get("x-real-ip")?.trim() ||
    ""
  );
}

export function isPublicIp(ip: string): boolean {
  if (
    !ip ||
    ip === "::1" ||
    ip === "127.0.0.1" ||
    ip.startsWith("192.168.") ||
    ip.startsWith("10.")
  ) {
    return false;
  }
  return IPV4_REGEX.test(ip) || IPV6_REGEX.test(ip);
}

export function buildGeoUrl(ip: string): string {
  if (
    !ip ||
    ip === "::1" ||
    ip === "127.0.0.1" ||
    ip.startsWith("192.168.") ||
    ip.startsWith("10.")
  ) {
    return DEFAULT_GEO_URL;
  }

  if (isPublicIp(ip)) {
    return `https://get.geojs.io/v1/ip/geo/${ip}.json`;
  }

  console.warn(`Invalid IP format detected: ${ip}. Falling back to server IP.`);
  return DEFAULT_GEO_URL;
}

export function resolveDonationUrl(
  countryCode: string | undefined,
  siteMap: SitesMap = sites,
): string {
  let candidate = FALLBACK_URL;

  if (countryCode && Object.prototype.hasOwnProperty.call(siteMap, countryCode)) {
    candidate = siteMap[countryCode];
  } else if (Object.prototype.hasOwnProperty.call(siteMap, "default")) {
    candidate = siteMap["default"];
  }

  return isValidHttpUrl(candidate) ? candidate : FALLBACK_URL;
}

export async function lookupCountryCode(
  ip: string,
  fetchImpl: typeof fetch = fetch,
  timeoutMs = 3000,
): Promise<string | undefined> {
  const geoUrl = buildGeoUrl(ip);
  const controller = new AbortController();
  const timeoutId = setTimeout(() => controller.abort(), timeoutMs);

  try {
    const geoRes = await fetchImpl(geoUrl, {
      signal: controller.signal,
    });

    if (!geoRes.ok) {
      throw new Error(`GeoJS API failed with status: ${geoRes.status}`);
    }

    const geoData = (await geoRes.json()) as { country_code?: unknown };
    return typeof geoData.country_code === "string"
      ? geoData.country_code.toUpperCase()
      : undefined;
  } finally {
    clearTimeout(timeoutId);
  }
}

export interface DetermineRedirectTargetOptions {
  countryParam?: string | string[];
  headersList: Pick<Headers, "get">;
  siteMap?: SitesMap;
  fetchImpl?: typeof fetch;
  timeoutMs?: number;
}

export async function determineRedirectTarget({
  countryParam,
  headersList,
  siteMap = sites,
  fetchImpl = fetch,
  timeoutMs = 3000,
}: DetermineRedirectTargetOptions): Promise<{
  redirectUrl: string;
  countryCodeOverride?: string;
}> {
  const countryCodeOverride = parseCountryOverride(countryParam);
  let countryCode = countryCodeOverride;

  try {
    if (!countryCode) {
      const ip = extractClientIp(headersList);
      countryCode = await lookupCountryCode(ip, fetchImpl, timeoutMs);
    }

    return {
      redirectUrl: resolveDonationUrl(countryCode, siteMap),
      countryCodeOverride,
    };
  } catch (error) {
    console.error("Failed to determine redirect URL:", error);
    return {
      redirectUrl: FALLBACK_URL,
      countryCodeOverride,
    };
  }
}
