import { test } from "bun:test";
import { assertEquals, assertRejects } from "../../../tools/test-assert.ts";
import {
  ArtifactBrowserError,
  type ArtifactFileResponse,
  type ArtifactTreeResponse,
  fetchArtifactFile,
  fetchArtifactTree,
} from "./artifactBrowserApi";

test("artifact tree requests encode the session and root and retain nullable metadata", async () => {
  const original = globalThis.fetch;
  const signal = new AbortController().signal;
  const remoteTree: ArtifactTreeResponse = {
    root: "work-items/中文 & notes",
    entries: [
      {
        path: "work-items/中文 & notes/item.ts",
        name: "item.ts",
        kind: "file",
        size: null,
        mtime_ms: null,
        mime_hint: "text/typescript",
      },
    ],
    truncated: false,
    total_count: null,
  };
  globalThis.fetch = (input, init) => {
    const url = new URL(String(input), "https://example.invalid");
    assertEquals(url.pathname, "/api/sessions/sess%2Fwith%20spaces/artifacts/tree");
    assertEquals(url.searchParams.get("root"), remoteTree.root);
    assertEquals(init?.cache, "no-store");
    assertEquals(init?.signal, signal);
    return Promise.resolve(Response.json(remoteTree));
  };
  try {
    assertEquals(await fetchArtifactTree("sess/with spaces", remoteTree.root, signal), remoteTree);
  } finally {
    globalThis.fetch = original;
  }
});

test("artifact tree defaults to the workspace root", async () => {
  const original = globalThis.fetch;
  const tree: ArtifactTreeResponse = { root: "", entries: [], truncated: false, total_count: 0 };
  globalThis.fetch = (input) => {
    assertEquals(String(input), "/api/sessions/session/artifacts/tree?root=");
    return Promise.resolve(Response.json(tree));
  };
  try {
    assertEquals(await fetchArtifactTree("session"), tree);
  } finally {
    globalThis.fetch = original;
  }
});

test("artifact file requests preserve text, image and metadata-only previews", async () => {
  const original = globalThis.fetch;
  const signal = new AbortController().signal;
  const metadata = { kind: "file" as const, size: 3, mtime_ms: null, truncated: false };
  const files: ArtifactFileResponse[] = [
    {
      ...metadata,
      path: "evidence/a & b.log",
      name: "a & b.log",
      mime_hint: "text/plain",
      encoding: "utf8",
      text: "ok\n",
    },
    {
      ...metadata,
      path: "evidence/image.png",
      name: "image.png",
      mime_hint: "image/png",
      encoding: "base64",
      base64: "AAEC",
    },
    {
      ...metadata,
      path: "evidence/binary",
      name: "binary",
      size: null,
      mime_hint: "application/octet-stream",
      encoding: "binary",
    },
    {
      ...metadata,
      path: "evidence/large.json",
      name: "large.json",
      size: 8192,
      mime_hint: "application/json",
      truncated: true,
      encoding: "binary",
    },
  ];
  let calls = 0;
  globalThis.fetch = (input, init) => {
    const file = files[calls++];
    assertEquals(
      new URL(String(input), "https://example.invalid").pathname,
      "/api/sessions/s/artifacts/file",
    );
    const query = new URL(String(input), "https://example.invalid").searchParams;
    assertEquals(query.get("path"), file?.path);
    assertEquals(query.get("max_bytes"), "4096");
    assertEquals(init?.signal, signal);
    assertEquals(init?.cache, "no-store");
    return Promise.resolve(Response.json(file));
  };
  try {
    for (const file of files) {
      assertEquals(await fetchArtifactFile("s", file.path, 4096, signal), file);
    }
    assertEquals(calls, files.length);
  } finally {
    globalThis.fetch = original;
  }
});

test("missing files and interrupted scope errors are distinguishable from binary metadata", async () => {
  const original = globalThis.fetch;
  const replies = [
    Response.json({ code: "not_found", error: "Artifact path not found" }, { status: 404 }),
    new Response("code context changed", { status: 410 }),
  ];
  let calls = 0;
  globalThis.fetch = (input) => {
    assertEquals(String(input), "/api/sessions/s/artifacts/file?path=gone.md");
    return Promise.resolve(replies[calls++]!);
  };
  try {
    const missing = await assertRejects(
      () => fetchArtifactFile("s", "gone.md"),
      ArtifactBrowserError,
      "Artifact path not found",
    );
    assertEquals(missing.status, 404);
    assertEquals(missing.code, "not_found");
    const changed = await assertRejects(
      () => fetchArtifactFile("s", "gone.md"),
      ArtifactBrowserError,
      "410",
    );
    assertEquals(changed.status, 410);
    assertEquals(changed.code, null);
    assertEquals(calls, 2);
  } finally {
    globalThis.fetch = original;
  }
});
