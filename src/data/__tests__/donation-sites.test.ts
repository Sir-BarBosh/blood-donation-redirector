import { describe, expect, it } from "vitest";
import sites from "../donation-sites.json";

describe("donation-sites.json", () => {
  const entries = Object.entries(sites);
  const countryCodes = Object.keys(sites).filter((key) => key !== "default");

  it("includes a valid default fallback URL", () => {
    expect(sites).toHaveProperty("default");
    const url = new URL(sites.default);
    expect(["http:", "https:"]).toContain(url.protocol);
    expect(url.hostname.length).toBeGreaterThan(0);
  });

  it("uses uppercase two-letter ISO country keys sorted alphabetically", () => {
    for (const code of countryCodes) {
      expect(code).toMatch(/^[A-Z]{2}$/);
    }

    const sorted = [...countryCodes].sort((a, b) => a.localeCompare(b));
    expect(countryCodes).toEqual(sorted);
  });

  it("maps every entry to a valid HTTP(S) URL with a hostname", () => {
    for (const [key, rawUrl] of entries) {
      expect(typeof rawUrl, `Expected string URL for ${key}`).toBe("string");
      const parsed = new URL(rawUrl);
      expect(["http:", "https:"], `Unexpected protocol for ${key}`).toContain(
        parsed.protocol,
      );
      expect(
        parsed.hostname.length,
        `Missing hostname for ${key}`,
      ).toBeGreaterThan(0);
    }
  });
});
