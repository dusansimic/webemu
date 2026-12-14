export const TARGET_HOST = "webemu.dusansimic.me";

/** Map any request URL on the old host to the same path and query on the new host. */
export function redirectUrl(url: URL): URL {
  const target = new URL("https://placeholder.invalid");
  target.protocol = "https:";
  target.host = TARGET_HOST;
  target.pathname = url.pathname;
  target.search = url.search;
  return target;
}
