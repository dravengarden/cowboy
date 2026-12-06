import { test, expect } from "bun:test";
import { pinyinFields } from "./fuzzyPinyin";
test("pinyin full and initials map to original character offsets", () => {
  expect(pinyinFields("s", "书架")).toEqual([
    { text: "shujia", indices: [0, 0, 0, 1, 1, 1] },
    { text: "sj", indices: [0, 1] },
  ]);
  expect(pinyinFields("s", "ascii")).toEqual([]);
});
