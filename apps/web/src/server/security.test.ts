import { describe, expect, it } from "vite-plus/test";
import { applySecurityHeaders, clientIp, contentSecurityPolicy, originRejected } from "./security.ts";

const directives = (csp: string) =>
  Object.fromEntries(
    csp.split(";").map((d) => {
      const [name = "", ...values] = d.trim().split(/\s+/);
      return [name, values.join(" ")];
    }),
  );

describe("contentSecurityPolicy", () => {
  const prod = directives(contentSecurityPolicy("abc123", { production: true, https: true }));
  const dev = directives(contentSecurityPolicy("abc123", { production: false, https: false }));

  it("allows only our scripts plus the nonce in production", () => {
    expect(prod["script-src"]).toBe("'self' 'nonce-abc123'");
    expect(prod["script-src"]).not.toContain("unsafe-inline");
    expect(prod["script-src"]).not.toContain("unsafe-eval");
  });

  it("locks down framing, forms, base URLs and plugins", () => {
    expect(prod["frame-ancestors"]).toBe("'none'");
    expect(prod["frame-src"]).toBe("'none'");
    expect(prod["form-action"]).toBe("'self'");
    expect(prod["base-uri"]).toBe("'none'");
    expect(prod["object-src"]).toBe("'none'");
    expect(prod["default-src"]).toBe("'self'");
  });

  it("keeps images and media to our origin, data: and blob:", () => {
    expect(prod["img-src"]).toBe("'self' data: blob:");
    expect(prod["media-src"]).toBe("'self' blob:");
    expect(prod["connect-src"]).toBe("'self'");
  });

  it("upgrades insecure requests only on https", () => {
    expect("upgrade-insecure-requests" in prod).toBe(true);
    expect("upgrade-insecure-requests" in dev).toBe(false);
  });

  it("relaxes scripts and sockets for the dev server only", () => {
    expect(dev["script-src"]).toContain("'unsafe-eval'");
    expect(dev["connect-src"]).toContain("ws:");
    expect(dev["frame-ancestors"]).toBe("'none'");
  });

  it("puts a fresh nonce in each policy", () => {
    expect(contentSecurityPolicy("n1", { production: true, https: false })).toContain("'nonce-n1'");
    expect(contentSecurityPolicy("n2", { production: true, https: false })).not.toContain("n1");
  });
});

describe("applySecurityHeaders", () => {
  it("sets the policy on HTML and no-store on API responses", () => {
    const html = applySecurityHeaders(
      new Response("<p>hi</p>", { headers: { "content-type": "text/html", "x-powered-by": "nitro" } }),
      "n",
    );
    expect(html.headers.get("content-security-policy")).toContain("frame-ancestors 'none'");
    expect(html.headers.get("x-frame-options")).toBe("DENY");
    expect(html.headers.get("x-powered-by")).toBeNull();
    expect(html.headers.get("cross-origin-opener-policy")).toBe("same-origin");
    expect(html.headers.get("permissions-policy")).toContain("camera=()");

    const api = applySecurityHeaders(
      new Response("{}", { headers: { "content-type": "application/json" } }),
      "n",
      "/api/rpc/x",
    );
    expect(api.headers.get("content-security-policy")).toBeNull();
    expect(api.headers.get("cache-control")).toBe("no-store");
  });
});

describe("clientIp", () => {
  it("ignores X-Forwarded-For unless a proxy is trusted", () => {
    expect(clientIp("1.2.3.4", "10.0.0.2", false)).toBe("10.0.0.2");
  });

  it("takes the right-most hop (what our proxy saw), not the client-supplied left part", () => {
    expect(clientIp("6.6.6.6, 203.0.113.9", "10.0.0.2", true)).toBe("203.0.113.9");
    expect(clientIp(null, "10.0.0.2", true)).toBe("10.0.0.2");
  });
});

describe("originRejected", () => {
  const req = (headers: Record<string, string>, method = "POST", path = "/api/rpc/pages/create") =>
    new Request(`http://localhost:3000${path}`, { method, headers });

  it("rejects cookie requests from another origin", () => {
    expect(originRejected(req({ cookie: "s=1", origin: "https://evil.example" }))).toBe(true);
  });

  it("lets bearer-token clients (MCP, API keys) through without an Origin", () => {
    expect(originRejected(req({ authorization: "Bearer oct_x" }))).toBe(false);
  });

  it("ignores safe methods", () => {
    expect(originRejected(req({ cookie: "s=1", origin: "https://evil.example" }, "GET"))).toBe(false);
  });
});
