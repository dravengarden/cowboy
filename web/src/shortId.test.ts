import { expect, test } from "bun:test";
import {
  encodeCrockfordBits,
  isShortId,
  mintShortId,
  SHORT_ID_TIER_L,
  SHORT_ID_TIER_M,
  SHORT_ID_TIER_S,
} from "./shortId";

test("matches Rust CR-13 vectors and ignores trailing bits", () => {
  const bytes = Uint8Array.of(0x01, 0x23, 0x45, 0x67, 0x89, 0xab, 0xcd, 0xef);
  expect(encodeCrockfordBits(bytes, SHORT_ID_TIER_M)).toBe("04hmasw9");
  expect(encodeCrockfordBits(bytes.slice(0, 5), SHORT_ID_TIER_M)).toBe("04hmasw9");
  expect(encodeCrockfordBits(new Uint8Array(4), SHORT_ID_TIER_S)).toBe("000000");
  expect(encodeCrockfordBits(new Uint8Array(7).fill(255), SHORT_ID_TIER_L)).toBe("zzzzzzzzzz");
  expect(encodeCrockfordBits(Uint8Array.of(0, 0, 0, 3), SHORT_ID_TIER_S)).toBe("000000");
  expect(encodeCrockfordBits(Uint8Array.of(0, 0, 0, 4), SHORT_ID_TIER_S)).toBe("000001");
  expect(() => encodeCrockfordBits(Uint8Array.of(0), SHORT_ID_TIER_M)).toThrow();
});

test("all five-bit values encode to the exact lowercase alphabet", () => {
  const alphabet = Array.from({ length: 32 }, (_, i) =>
    encodeCrockfordBits(Uint8Array.of(i << 3), 1),
  ).join("");
  expect(alphabet).toBe("0123456789abcdefghjkmnpqrstvwxyz");
  for (const body of ["iiiiii", "llllll", "oooooo", "uuuuuu", "ABCDEF", "abcde-", "12345"]) {
    expect(isShortId(`f-${body}`, "f", SHORT_ID_TIER_S)).toBe(false);
  }
  for (const len of [SHORT_ID_TIER_S, SHORT_ID_TIER_M, SHORT_ID_TIER_L]) {
    expect(isShortId(mintShortId("test", len), "test", len)).toBe(true);
  }
});
