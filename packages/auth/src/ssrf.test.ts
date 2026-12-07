import { describe, expect, it } from "vite-plus/test";
import { discoverOidc, entraEndpoints, parseDomains, parseProviderId, SsoConfigError } from "./sso.ts";
import {
  assertSafeOutbound,
  assertSafeUrl,
  fetchJsonSafely,
  isPrivateAddress,
  UnsafeUrlError,
} from "./ssrf.ts";

const open = { trustedOrigins: [] as string[] };
const trusting = { trustedOrigins: ["http://localhost:9400"] };
const publicDns = async () => ["20.190.151.68"];

describe("isPrivateAddress", () => {
  it.each([
    "127.0.0.1",
    "10.1.2.3",
    "172.16.0.1",
    "172.31.255.255",
    "192.168.1.1",
    "169.254.169.254",
    "100.64.0.1",
    "0.0.0.0",
    "224.0.0.1",
    "255.255.255.255",
    "::1",
    "::",
    "fc00::1",
    "fd12:3456::1",
    "fe80::1",
    "::ffff:127.0.0.1",
    "::ffff:10.0.0.1",
    "[::1]",
  ])("blocks %s", (ip) => expect(isPrivateAddress(ip)).toBe(true));

  it.each(["8.8.8.8", "20.190.151.68", "172.32.0.1", "2606:4700:4700::1111", "::ffff:8.8.8.8"])(
    "allows %s",
    (ip) => expect(isPrivateAddress(ip)).toBe(false),
  );
});

describe("assertSafeUrl", () => {
  it("accepts a public https URL", () => {
    expect(assertSafeUrl("https://login.microsoftonline.com/x/v2.0", open).hostname).toBe(
      "login.microsoftonline.com",
    );
  });

  it.each([
    ["http://id.example.com", "https://"],
    ["https://user:pw@id.example.com", "credentials"],
    ["https://localhost/.well-known", "private or local"],
    ["https://idp.local", "private or local"],
    ["https://metadata.google.internal", "private or local"],
    ["https://169.254.169.254/latest/meta-data", "private or local"],
    ["https://10.0.0.5", "private or local"],
    ["https://[::1]/", "private or local"],
    ["https://intranet/", "private or local"],
    ["not a url", "not a valid URL"],
    ["file:///etc/passwd", "https://"],
  ])("rejects %s", (url, message) => {
    expect(() => assertSafeUrl(url, open)).toThrow(UnsafeUrlError);
    expect(() => assertSafeUrl(url, open)).toThrow(message);
  });

  it("lets an operator-trusted origin through, http and local included", () => {
    expect(assertSafeUrl("http://localhost:9400/.well-known/openid-configuration", trusting).port).toBe(
      "9400",
    );
    // Only that exact origin.
    expect(() => assertSafeUrl("http://localhost:9401/", trusting)).toThrow(UnsafeUrlError);
  });
});

describe("assertSafeOutbound", () => {
  it("rejects a public-looking name that resolves to a private address (DNS rebinding style)", async () => {
    await expect(
      assertSafeOutbound("https://idp.attacker.example", open, "url", async () => ["127.0.0.1"]),
    ).rejects.toThrow("resolves to a private address");
  });

  it("rejects when any one of several addresses is private", async () => {
    await expect(
      assertSafeOutbound("https://idp.example", open, "url", async () => ["8.8.8.8", "10.0.0.1"]),
    ).rejects.toThrow(UnsafeUrlError);
  });

  it("rejects names that do not resolve", async () => {
    await expect(
      assertSafeOutbound("https://nope.example", open, "url", async () => {
        throw new Error("ENOTFOUND");
      }),
    ).rejects.toThrow("could not be resolved");
  });

  it("accepts a name that resolves publicly", async () => {
    const url = await assertSafeOutbound("https://id.example.com/x", open, "url", publicDns);
    expect(url.pathname).toBe("/x");
  });
});

describe("fetchJsonSafely", () => {
  const trustedJson = { trustedOrigins: ["https://id.example.com"] };

  it("refuses to follow redirects", async () => {
    let seen: RequestInit | undefined;
    const fakeFetch = (async (_url: URL, init?: RequestInit) => {
      seen = init;
      return new Response(null, { status: 302, headers: { location: "http://169.254.169.254/" } });
    }) as unknown as typeof fetch;
    await expect(
      fetchJsonSafely("https://id.example.com/doc", trustedJson, "discovery", fakeFetch),
    ).rejects.toThrow("redirects elsewhere");
    expect(seen?.redirect).toBe("manual");
  });

  it("caps the response size", async () => {
    const big = JSON.stringify({ pad: "x".repeat(300 * 1024) });
    const fakeFetch = (async () => new Response(big)) as unknown as typeof fetch;
    await expect(
      fetchJsonSafely("https://id.example.com/doc", trustedJson, "discovery", fakeFetch),
    ).rejects.toThrow("unexpectedly large");
  });

  it("never calls fetch for a blocked URL", async () => {
    let called = false;
    const fakeFetch = (async () => {
      called = true;
      return new Response("{}");
    }) as unknown as typeof fetch;
    await expect(fetchJsonSafely("https://127.0.0.1/doc", open, "discovery", fakeFetch)).rejects.toThrow(
      UnsafeUrlError,
    );
    expect(called).toBe(false);
  });
});

describe("discoverOidc", () => {
  const policy = { trustedOrigins: ["https://id.example.com"] };
  const doc = (over: Record<string, unknown> = {}) =>
    (async () =>
      new Response(
        JSON.stringify({
          issuer: "https://id.example.com",
          authorization_endpoint: "https://id.example.com/authorize",
          token_endpoint: "https://id.example.com/token",
          jwks_uri: "https://id.example.com/jwks",
          userinfo_endpoint: "https://id.example.com/userinfo",
          token_endpoint_auth_methods_supported: ["client_secret_post"],
          ...over,
        }),
      )) as unknown as typeof fetch;

  it("returns the endpoints of a matching document", async () => {
    const endpoints = await discoverOidc({ issuer: "https://id.example.com/" }, policy, doc());
    expect(endpoints).toMatchObject({
      issuer: "https://id.example.com",
      tokenEndpoint: "https://id.example.com/token",
      tokenEndpointAuthentication: "client_secret_post",
    });
  });

  it("rejects a document published for another issuer", async () => {
    await expect(
      discoverOidc({ issuer: "https://id.example.com" }, policy, doc({ issuer: "https://evil.example" })),
    ).rejects.toThrow(SsoConfigError);
  });

  it("rejects endpoints that point inside the network", async () => {
    await expect(
      discoverOidc(
        { issuer: "https://id.example.com" },
        policy,
        doc({ token_endpoint: "https://169.254.169.254/token" }),
      ),
    ).rejects.toThrow("private or local");
  });

  it("rejects an http issuer that the operator did not trust", async () => {
    await expect(discoverOidc({ issuer: "http://id.example.com" }, open, doc())).rejects.toThrow(
      SsoConfigError,
    );
  });
});

describe("SSO input parsing", () => {
  it("builds static Entra endpoints from a tenant GUID only", () => {
    const tenant = "72f988bf-86f1-41af-91ab-2d7cd011db47";
    expect(entraEndpoints(tenant).authorizationEndpoint).toBe(
      `https://login.microsoftonline.com/${tenant}/oauth2/v2.0/authorize`,
    );
    expect(() => entraEndpoints("../../evil")).toThrow(SsoConfigError);
    expect(() => entraEndpoints("common")).toThrow(SsoConfigError);
  });

  it("rejects public mail domains and junk", () => {
    expect(parseDomains("Fernhill.com, fernhill.de")).toEqual(["fernhill.com", "fernhill.de"]);
    expect(() => parseDomains("gmail.com")).toThrow(SsoConfigError);
    expect(() => parseDomains("not a domain")).toThrow(SsoConfigError);
  });

  it("accepts slug provider ids only", () => {
    expect(parseProviderId("entra-fernhill")).toBe("entra-fernhill");
    expect(() => parseProviderId("../x")).toThrow(SsoConfigError);
  });
});
