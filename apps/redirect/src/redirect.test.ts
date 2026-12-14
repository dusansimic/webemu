import { describe, expect, it } from "vitest";
import worker from "./index.ts";
import { redirectUrl } from "./redirect.ts";

const redirect = (input: string) => redirectUrl(new URL(input)).toString();

describe("redirectUrl", () => {
  it("maps the root path", () => {
    expect(redirect("https://webemu.d4s4.xyz/")).toBe("https://webemu.dusansimic.me/");
  });
  it("keeps deep paths", () => {
    expect(redirect("https://webemu.d4s4.xyz/p/abc/def")).toBe(
      "https://webemu.dusansimic.me/p/abc/def",
    );
  });
  it("keeps the query string", () => {
    expect(redirect("https://webemu.d4s4.xyz/p/abc?a=1&b=two")).toBe(
      "https://webemu.dusansimic.me/p/abc?a=1&b=two",
    );
  });
  it("upgrades http to https", () => {
    expect(redirect("http://webemu.d4s4.xyz/x")).toBe("https://webemu.dusansimic.me/x");
  });
  it("drops a non-default port", () => {
    expect(redirect("http://webemu.d4s4.xyz:8080/x")).toBe("https://webemu.dusansimic.me/x");
  });
  it("drops the hash", () => {
    expect(redirect("https://webemu.d4s4.xyz/x#frag")).toBe("https://webemu.dusansimic.me/x");
  });
});

describe("worker", () => {
  it("answers 308 with the Location header", () => {
    const res = worker.fetch(new Request("http://webemu.d4s4.xyz/p/1?x=y"));
    expect(res.status).toBe(308);
    expect(res.headers.get("Location")).toBe("https://webemu.dusansimic.me/p/1?x=y");
  });
});
