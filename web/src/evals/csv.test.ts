import { test } from "bun:test";
import { assertEquals } from "../../../tools/test-assert.ts";
import { csvField, csvFileName, toCsv } from "./csv";

test("RFC 4180 quotes only fields with a comma, quote, CR or LF and doubles quotes", () => {
  assertEquals(csvField("plain"), "plain");
  assertEquals(csvField("a,b"), '"a,b"');
  assertEquals(csvField('say "hi"'), '"say ""hi"""');
  assertEquals(csvField("line\nbreak"), '"line\nbreak"');
  assertEquals(csvField("cr\rhere"), '"cr\rhere"');
  assertEquals(csvField(" padded "), " padded ");
  assertEquals(csvField(null), "");
  assertEquals(csvField(undefined), "");
  assertEquals(csvField(Number.NaN), "");
  assertEquals(csvField(0.25), "0.25");
  assertEquals(csvField(false), "false");
});

test("records end with CRLF, including the last one", () => {
  assertEquals(
    toCsv(
      ["metric", "note"],
      [
        ["cache_hit_ratio", 'a "b", c'],
        ["x", null],
      ],
    ),
    'metric,note\r\ncache_hit_ratio,"a ""b"", c"\r\nx,\r\n',
  );
});

test("file names are slugged and stamped with the read time", () => {
  assertEquals(
    csvFileName("Drilldown by provider", Date.UTC(2026, 11, 12, 15, 4)),
    "matrix-evals-drilldown-by-provider-202612121504.csv",
  );
  assertEquals(csvFileName("!!", undefined), "matrix-evals-evals.csv");
});
