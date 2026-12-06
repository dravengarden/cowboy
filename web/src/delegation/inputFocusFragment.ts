// `/?session=<parent>#input=<child>:<request>`: the push notification for a
// delegated executor's owner input opens the parent with that row focused
// (web/public/sw.js `notificationUrl` writes the whole value with
// encodeURIComponent). Pure string handling: other fragment parameters, such
// as a Tasks deep link's `task=`, are left exactly as they are.

export interface InputFocusTarget {
  child: string;
  request: string;
}

/** The same session id alphabet the service worker accepts. */
const SAFE_SESSION_ID = /^[A-Za-z0-9_-]{1,160}$/;

/** C0/C1 controls and lone surrogates, rejected like the service worker. */
function hasControl(value: string): boolean {
  for (const char of value) {
    const code = char.codePointAt(0) ?? 0;
    if (code < 32 || (code >= 127 && code <= 159) || (code >= 0xd800 && code <= 0xdfff)) {
      return true;
    }
  }
  return false;
}

function parameters(hash: string): string[] {
  const body = hash.startsWith("#") ? hash.slice(1) : hash;
  return body === "" ? [] : body.split("&");
}

/** The input a fragment focuses, or null when it names none or a malformed
 *  one. The request id is opaque; only the child is split off. */
export function inputFocusTarget(hash: string): InputFocusTarget | null {
  const part = parameters(hash).find((entry) => entry.startsWith("input="));
  if (part === undefined) return null;
  let value: string;
  try {
    value = decodeURIComponent(part.slice("input=".length));
  } catch {
    return null;
  }
  const colon = value.indexOf(":");
  if (colon < 1) return null;
  const child = value.slice(0, colon);
  const request = value.slice(colon + 1);
  if (!SAFE_SESSION_ID.test(child)) return null;
  if (request.length === 0 || request.length > 512 || hasControl(request)) return null;
  return { child, request };
}

/** The fragment without its `input=` parameter, keeping every other one in
 *  order; "" when nothing is left. */
export function withoutInputFocus(hash: string): string {
  const rest = parameters(hash).filter((entry) => entry !== "" && !entry.startsWith("input="));
  return rest.length > 0 ? `#${rest.join("&")}` : "";
}

/** The fragment a parent row deep link carries. */
export function inputFocusHash(child: string, request: string): string {
  return `#input=${encodeURIComponent(`${child}:${request}`)}`;
}

/** The address to replace the current one with once a focus is consumed,
 *  or null when it names no input. */
export function addressWithoutInputFocus(
  location: { pathname: string; search: string; hash: string },
): string | null {
  if (!parameters(location.hash).some((entry) => entry.startsWith("input="))) return null;
  return `${location.pathname}${location.search}${withoutInputFocus(location.hash)}`;
}
