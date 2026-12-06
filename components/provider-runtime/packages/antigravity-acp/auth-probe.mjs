// Signed Antigravity authentication observation. No vendor CLI starts here:
// it could redeem a refresh token. Neither this probe nor the portable quota
// read writes to the projected home or follows a redirect.
import { constants, realpathSync } from "node:fs";
import { open } from "node:fs/promises";
import { get } from "node:https";
import { isAbsolute, join } from "node:path";
import { pathToFileURL } from "node:url";
import {
  cloudFailure,
  fetchModels,
  fetchQuota,
  geminiGroup,
  quotaDocument,
  userAgent,
  withGemini,
} from "./usage.mjs";

const TOKEN_LIMIT = 64 * 1024;
const TOKEN_FILE = ".gemini/antigravity-cli/antigravity-oauth-token";
const validToken = (value) => typeof value === "string" && /^[\x21-\x7e]{1,8192}$/.test(value);

// agy's OAuth token document has the Go OAuth token expiry ("expiry"),
// with millisecond and Unix timestamp variants accepted for retained homes.
function expiry(token) {
  for (const key of ["expiry", "expiry_date", "expires_at"]) {
    if (!(key in token)) continue;
    const value = token[key];
    const time =
      typeof value === "string"
        ? Date.parse(value)
        : typeof value === "number"
          ? value * (key === "expires_at" && value < 1e12 ? 1000 : 1)
          : NaN;
    if (!Number.isFinite(time)) throw new Error("invalid token expiry");
    return time;
  }
  return undefined;
}

export async function readToken(home) {
  if (typeof home !== "string" || !isAbsolute(home)) return undefined;
  try {
    const file = await open(join(home, TOKEN_FILE), constants.O_RDONLY | constants.O_NOFOLLOW);
    try {
      const stat = await file.stat();
      if (!stat.isFile() || stat.size > TOKEN_LIMIT) return undefined;
      const bytes = Buffer.alloc(TOKEN_LIMIT + 1);
      const { bytesRead } = await file.read(bytes, 0, bytes.length, 0);
      if (bytesRead > TOKEN_LIMIT) return undefined;
      const doc = JSON.parse(bytes.subarray(0, bytesRead).toString("utf8"));
      const token = doc?.token;
      if (!token || typeof token !== "object" || Array.isArray(token)) return undefined;
      if (!validToken(token.refresh_token)) return undefined;
      if (
        token.access_token != null &&
        token.access_token !== "" &&
        !validToken(token.access_token)
      ) {
        return undefined;
      }
      return { access: token.access_token || undefined, expires: expiry(token) };
    } finally {
      await file.close();
    }
  } catch {
    return undefined;
  }
}

// One request to Google's own tokeninfo service, no retries, redirects or
// response/URL logging. The credential never enters argv or stdout.
function tokenInfo(access) {
  const url = new URL("https://oauth2.googleapis.com/tokeninfo");
  url.searchParams.set("access_token", access);
  return new Promise((resolve) => {
    const request = get(url, { family: 4, signal: AbortSignal.timeout(3000) }, (response) => {
      if (response.statusCode !== 200) {
        response.destroy();
        resolve(false);
        return;
      }
      let length = 0;
      const chunks = [];
      response.on("data", (chunk) => {
        length += chunk.length;
        if (length > TOKEN_LIMIT) {
          response.destroy();
          resolve(false);
        } else chunks.push(chunk);
      });
      response.on("error", () => resolve(false));
      response.on("aborted", () => resolve(false));
      response.on("end", () => {
        try {
          const info = JSON.parse(Buffer.concat(chunks).toString("utf8"));
          resolve(length <= TOKEN_LIMIT && Number(info.expires_in) > 0);
        } catch {
          resolve(false);
        }
      });
    });
    request.on("error", () => resolve(false));
  });
}

export async function probe(home, { now = Date.now(), inspect = tokenInfo } = {}) {
  const token = await readToken(home);
  if (!token) return false;
  // An expired (or absent) access token does not invalidate the durable
  // refresh credential. Leave all renewal to the admitted runtime.
  if (!token.access || (token.expires !== undefined && token.expires <= now)) return true;
  return await inspect(token.access);
}

export async function portableUsage(
  home,
  version,
  { now = Date.now(), quota = fetchQuota, models = fetchModels } = {},
) {
  const token = await readToken(home);
  if (!token?.access || (token.expires !== undefined && token.expires <= now)) {
    return { status: "ERROR", error: "Authentication required" };
  }
  const statuses = [];
  const client = { userAgent: userAgent(version), onStatus: (status) => statuses.push(status) };
  const [summary, catalogue] = await Promise.all([
    quota(token.access, client),
    models(token.access, client),
  ]);
  const failure = cloudFailure(statuses);
  if (failure) return { status: "ERROR", error: failure };
  const document = quotaDocument(summary);
  if (!document) return { status: "ERROR", error: "Quota unavailable" };
  return {
    status: "SUCCESS",
    num_turns: 0,
    command: { name: "/usage", data: withGemini(document, geminiGroup(catalogue)) },
  };
}

function invokedDirectly() {
  try {
    return (
      !!process.argv[1] && import.meta.url === pathToFileURL(realpathSync(process.argv[1])).href
    );
  } catch {
    return false;
  }
}

if (invokedDirectly()) {
  try {
    if (
      process.argv.length === 4 &&
      process.argv[2] === "--cowboy-portable-usage" &&
      /^[0-9]+(?:\.[0-9]+){1,3}$/.test(process.argv[3] ?? "")
    ) {
      const report = await portableUsage(process.env.HOME, process.argv[3]);
      await new Promise((done) => process.stdout.write(JSON.stringify(report) + "\n", done));
      process.exitCode = report.status === "SUCCESS" ? 0 : 1;
    } else if (process.argv.length === 3 && process.argv[2] === "--cowboy-auth-probe") {
      process.exitCode = (await probe(process.env.HOME)) ? 0 : 1;
    } else {
      process.exitCode = 1;
    }
  } catch {
    process.exitCode = 1;
  }
}
