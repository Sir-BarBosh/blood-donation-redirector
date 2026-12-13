import { afterEach, describe, expect, it, vi } from "vitest";
import {
  DEFAULT_GEO_URL,
  FALLBACK_URL,
  buildGeoUrl,
  determineRedirectTarget,
  extractClientIp,
  isValidHttpUrl,
  parseCountryOverride,
  resolveDonationUrl,
  type SitesMap,
} from "../redirect";

const SAMPLE_SITES: SitesMap = {
  default: "https://www.blood.co.uk/",
  DE: "https://www.drk-blutspende.de/",
  US: "https://www.redcrossblood.org/",
  BAD: "javascript:alert(1)",
};

function makeHeaders(entries: Record<string, string>): Pick<Headers, "get"> {
  const lower = Object.fromEntries(
    Object.entries(entries).map(([k, v]) => [k.toLowerCase(), v]),
  );
  return {
    get: (name: string) => lower[name.toLowerCase()] ?? null,
  };
}

describe("isValidHttpUrl", () => {
  it("accepts http and https URLs", () => {
    expect(isValidHttpUrl("https://www.blood.co.uk/")).toBe(true);
    expect(isValidHttpUrl("http://www.blood.gov.cy/")).toBe(true);
  });

  it("rejects non-http schemes, relative paths, and empty strings", () => {
    expect(isValidHttpUrl("javascript:alert(1)")).toBe(false);
    expect(isValidHttpUrl("ftp://example.com")).toBe(false);
    expect(isValidHttpUrl("/relative/path")).toBe(false);
    expect(isValidHttpUrl("")).toBe(false);
  });
});

describe("parseCountryOverride", () => {
  it("normalizes valid two-letter country codes", () => {
    expect(parseCountryOverride("de")).toBe("DE");
    expect(parseCountryOverride("Us")).toBe("US");
  });

  it("rejects non-alpha, wrong-length, array, and undefined values", () => {
    expect(parseCountryOverride("USA")).toBeUndefined();
    expect(parseCountryOverride("12")).toBeUndefined();
    expect(parseCountryOverride("d")).toBeUndefined();
    expect(parseCountryOverride(["DE", "US"])).toBeUndefined();
    expect(parseCountryOverride(undefined)).toBeUndefined();
  });
});

describe("extractClientIp", () => {
  it("extracts the first IP from x-forwarded-for", () => {
    const headers = makeHeaders({
      "x-forwarded-for": " 203.0.113.10 , 198.51.100.2 ",
      "x-real-ip": "198.51.100.3",
    });
    expect(extractClientIp(headers)).toBe("203.0.113.10");
  });

  it("falls back to x-real-ip and then empty string", () => {
    expect(extractClientIp(makeHeaders({ "x-real-ip": " 198.51.100.3 " }))).toBe(
      "198.51.100.3",
    );
    expect(extractClientIp(makeHeaders({}))).toBe("");
  });
});

describe("buildGeoUrl", () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it("targets per-IP endpoint for public IPv4 and IPv6 addresses", () => {
    expect(buildGeoUrl("203.0.113.10")).toBe(
      "https://get.geojs.io/v1/ip/geo/203.0.113.10.json",
    );
    expect(buildGeoUrl("2001:db8::1")).toBe(
      "https://get.geojs.io/v1/ip/geo/2001:db8::1.json",
    );
  });

  it("uses server default geo endpoint for empty, localhost, and private IPs", () => {
    expect(buildGeoUrl("")).toBe(DEFAULT_GEO_URL);
    expect(buildGeoUrl("127.0.0.1")).toBe(DEFAULT_GEO_URL);
    expect(buildGeoUrl("::1")).toBe(DEFAULT_GEO_URL);
    expect(buildGeoUrl("192.168.1.25")).toBe(DEFAULT_GEO_URL);
    expect(buildGeoUrl("10.0.0.5")).toBe(DEFAULT_GEO_URL);
  });

  it("warns and falls back to server geo endpoint on invalid IP formats", () => {
    const warnSpy = vi.spyOn(console, "warn").mockImplementation(() => {});
    expect(buildGeoUrl("not-an-ip")).toBe(DEFAULT_GEO_URL);
    expect(warnSpy).toHaveBeenCalledTimes(1);
  });
});

describe("resolveDonationUrl", () => {
  it("resolves known countries, defaults unknown countries, and guards prototype keys", () => {
    expect(resolveDonationUrl("DE", SAMPLE_SITES)).toBe(
      "https://www.drk-blutspende.de/",
    );
    expect(resolveDonationUrl("ZZ", SAMPLE_SITES)).toBe(
      "https://www.blood.co.uk/",
    );
    expect(resolveDonationUrl(undefined, SAMPLE_SITES)).toBe(
      "https://www.blood.co.uk/",
    );
    expect(resolveDonationUrl("toString", SAMPLE_SITES)).toBe(
      "https://www.blood.co.uk/",
    );
    expect(resolveDonationUrl("constructor", SAMPLE_SITES)).toBe(
      "https://www.blood.co.uk/",
    );
  });

  it("falls back to FALLBACK_URL if a mapped URL is invalid", () => {
    expect(resolveDonationUrl("BAD", SAMPLE_SITES)).toBe(FALLBACK_URL);
    expect(resolveDonationUrl("ZZ", {})).toBe(FALLBACK_URL);
  });
});

describe("determineRedirectTarget", () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it("uses country query override without calling GeoJS", async () => {
    const fetchMock = vi.fn<typeof fetch>();

    const result = await determineRedirectTarget({
      countryParam: "de",
      headersList: makeHeaders({ "x-forwarded-for": "203.0.113.10" }),
      siteMap: SAMPLE_SITES,
      fetchImpl: fetchMock,
    });

    expect(fetchMock).not.toHaveBeenCalled();
    expect(result).toEqual({
      redirectUrl: "https://www.drk-blutspende.de/",
      countryCodeOverride: "DE",
    });
  });

  it("looks up country via GeoJS for public client IP", async () => {
    const fetchMock = vi.fn<typeof fetch>().mockResolvedValue(
      new Response(JSON.stringify({ country_code: "us" }), {
        status: 200,
        headers: { "Content-Type": "application/json" },
      }),
    );

    const result = await determineRedirectTarget({
      headersList: makeHeaders({ "x-forwarded-for": "203.0.113.10" }),
      siteMap: SAMPLE_SITES,
      fetchImpl: fetchMock,
    });

    expect(fetchMock).toHaveBeenCalledWith(
      "https://get.geojs.io/v1/ip/geo/203.0.113.10.json",
      expect.objectContaining({ signal: expect.any(AbortSignal) }),
    );
    expect(result).toEqual({
      redirectUrl: "https://www.redcrossblood.org/",
      countryCodeOverride: undefined,
    });
  });

  it("falls back to FALLBACK_URL on HTTP errors or timeouts", async () => {
    const errorSpy = vi.spyOn(console, "error").mockImplementation(() => {});
    const fetchHttp500 = vi
      .fn<typeof fetch>()
      .mockResolvedValue(new Response("error", { status: 500 }));

    const httpErrorResult = await determineRedirectTarget({
      headersList: makeHeaders({ "x-forwarded-for": "203.0.113.10" }),
      siteMap: SAMPLE_SITES,
      fetchImpl: fetchHttp500,
    });
    expect(httpErrorResult.redirectUrl).toBe(FALLBACK_URL);

    const fetchAbort = vi
      .fn<typeof fetch>()
      .mockRejectedValue(new DOMException("Aborted", "AbortError"));
    const abortResult = await determineRedirectTarget({
      headersList: makeHeaders({ "x-forwarded-for": "203.0.113.10" }),
      siteMap: SAMPLE_SITES,
      fetchImpl: fetchAbort,
    });
    expect(abortResult.redirectUrl).toBe(FALLBACK_URL);
    expect(errorSpy).toHaveBeenCalledTimes(2);
  });
});
