/* eslint-disable @typescript-eslint/no-floating-promises */
import { deepStrictEqual } from "node:assert";
import { describe, test } from "node:test";
import { isBlob, isValidStatusCode, isValidUTF8 } from "../src/validation.js";

describe("validation", () => {
  describe("isValidUTF8", () => {
    test("returns false if it finds invalid bytes", () => {
      deepStrictEqual(isValidUTF8(Buffer.from([0xf8])), false);
    });

    test("returns false for overlong encodings", () => {
      deepStrictEqual(isValidUTF8(Buffer.from([0xc0, 0xa0])), false);
      deepStrictEqual(isValidUTF8(Buffer.from([0xe0, 0x80, 0xa0])), false);
      deepStrictEqual(
        isValidUTF8(Buffer.from([0xf0, 0x80, 0x80, 0xa0])),
        false,
      );
    });

    test("returns false for code points in the range U+D800 – U+DFFF", () => {
      for (let i = 0xa0; i < 0xc0; i += 1) {
        for (let j = 0x80; j < 0xc0; j += 1) {
          deepStrictEqual(isValidUTF8(Buffer.from([0xed, i, j])), false);
        }
      }
    });

    test("returns false for code points greater than U+10FFFF", () => {
      deepStrictEqual(
        isValidUTF8(Buffer.from([0xf4, 0x90, 0x80, 0x80])),
        false,
      );
      deepStrictEqual(
        isValidUTF8(Buffer.from([0xf5, 0x80, 0x80, 0x80])),
        false,
      );
    });

    test("returns true for a well-formed UTF-8 byte sequence", () => {
      // €  𐍈  $
      // prettier-ignore
      const buf = Buffer.from([
        0xe2, 0x82, 0xac,
        0xf0, 0x90, 0x8c, 0x88,
        0x24,
      ]);
      deepStrictEqual(isValidUTF8(buf), true);
    });

    test("returns true for an empty buffer", () => {
      deepStrictEqual(isValidUTF8(Buffer.alloc(0)), true);
    });
  });

  describe("isValidStatusCode", () => {
    test("accepts the documented RFC 6455 §7.4 codes", () => {
      for (const code of [1000, 1001, 1002, 1003, 1007, 1008, 1009, 1010]) {
        deepStrictEqual(isValidStatusCode(code), true);
      }
    });

    test("rejects reserved codes 1004/1005/1006", () => {
      deepStrictEqual(isValidStatusCode(1004), false);
      deepStrictEqual(isValidStatusCode(1005), false);
      deepStrictEqual(isValidStatusCode(1006), false);
    });

    test("accepts application range 3000–4999", () => {
      deepStrictEqual(isValidStatusCode(3000), true);
      deepStrictEqual(isValidStatusCode(4999), true);
    });

    test("rejects out-of-range codes", () => {
      deepStrictEqual(isValidStatusCode(999), false);
      deepStrictEqual(isValidStatusCode(1015), false);
      deepStrictEqual(isValidStatusCode(2999), false);
      deepStrictEqual(isValidStatusCode(5000), false);
    });
  });

  describe("isBlob", () => {
    test("returns true for a Blob", () => {
      deepStrictEqual(isBlob(new Blob(["x"])), true);
    });

    test("returns false for non-Blob values", () => {
      const values: unknown[] = [null, "", 0, {}, Buffer.alloc(0)];
      // Cover the `undefined` case without naming the global by reading
      // back an unset object property.
      values.push(({} as { absent?: unknown }).absent);
      for (const value of values) {
        deepStrictEqual(isBlob(value), false);
      }
    });
  });
});
