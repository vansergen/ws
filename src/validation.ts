/* eslint-disable line-comment-position, no-inline-comments */
import { isUtf8 } from "node:buffer";

/**
 * Lookup table for HTTP token characters, indexed by codepoint.
 *
 * Allowed: `!`, `#`, `$`, `%`, `&`, `'`, `*`, `+`, `-`, `.`, digits `0-9`,
 * uppercase `A-Z`, `^`, `_`, `` ` ``, lowercase `a-z`, `|`, `~`.
 *
 * `tokenChars[code] === 1` means the character is allowed in an HTTP token.
 * Source: RFC 7230 §3.2.6.
 */
// prettier-ignore
export const tokenChars: readonly number[] = [
  0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, // 0 - 15
  0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, // 16 - 31
  0, 1, 0, 1, 1, 1, 1, 1, 0, 0, 1, 1, 0, 1, 1, 0, // 32 - 47
  1, 1, 1, 1, 1, 1, 1, 1, 1, 1, 0, 0, 0, 0, 0, 0, // 48 - 63
  0, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1, // 64 - 79
  1, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1, 0, 0, 0, 1, 1, // 80 - 95
  1, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1, // 96 - 111
  1, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1, 0, 1, 0, 1, 0, // 112 - 127
];

/**
 * Tests whether a numeric close-frame status code is allowed by RFC 6455 §7.4.
 * Codes 1004, 1005, 1006 are reserved and must not appear on the wire.
 */
export function isValidStatusCode(code: number): boolean {
  return (
    (code >= 1000 &&
      code <= 1014 &&
      code !== 1004 &&
      code !== 1005 &&
      code !== 1006) ||
    (code >= 3000 && code <= 4999)
  );
}

/**
 * Pure-JS UTF-8 validator. Ported from
 * https://www.cl.cam.ac.uk/~mgk25/ucs/utf8_check.c by Markus Kuhn.
 *
 * Used as a fast path for short buffers where the overhead of calling out
 * to the native validator outweighs the savings.
 */
function jsIsValidUTF8(buf: Buffer): boolean {
  const len = buf.length;
  let i = 0;
  while (i < len) {
    const b0 = buf[i];
    if ((b0 & 0x80) === 0) {
      i += 1;
    } else if ((b0 & 0xe0) === 0xc0) {
      // 110xxxxx 10xxxxxx
      if (
        i + 1 === len ||
        (buf[i + 1] & 0xc0) !== 0x80 ||
        (b0 & 0xfe) === 0xc0 // overlong
      ) {
        return false;
      }
      i += 2;
    } else if ((b0 & 0xf0) === 0xe0) {
      // 1110xxxx 10xxxxxx 10xxxxxx
      const b1 = buf[i + 1];
      if (
        i + 2 >= len ||
        (b1 & 0xc0) !== 0x80 ||
        (buf[i + 2] & 0xc0) !== 0x80 ||
        (b0 === 0xe0 && (b1 & 0xe0) === 0x80) || // overlong
        (b0 === 0xed && (b1 & 0xe0) === 0xa0) // U+D800–U+DFFF
      ) {
        return false;
      }
      i += 3;
    } else if ((b0 & 0xf8) === 0xf0) {
      // 11110xxx 10xxxxxx 10xxxxxx 10xxxxxx
      const b1 = buf[i + 1];
      if (
        i + 3 >= len ||
        (b1 & 0xc0) !== 0x80 ||
        (buf[i + 2] & 0xc0) !== 0x80 ||
        (buf[i + 3] & 0xc0) !== 0x80 ||
        (b0 === 0xf0 && (b1 & 0xf0) === 0x80) || // overlong
        (b0 === 0xf4 && b1 > 0x8f) ||
        b0 > 0xf4 // > U+10FFFF
      ) {
        return false;
      }
      i += 4;
    } else {
      return false;
    }
  }
  return true;
}

export type IUtf8Validator = (buf: Buffer) => boolean;

/**
 * Pick the fastest UTF-8 validator at load time:
 *
 *   1. `buffer.isUtf8` (built into Node ≥ 18.14) for buffers ≥ 24 bytes.
 *   2. The optional native `utf-8-validate` add-on for buffers ≥ 32 bytes.
 *   3. The pure-JS fallback for everything else.
 *
 * Set `WS_NO_UTF_8_VALIDATE` to any non-empty value to skip the native
 * add-on (matches upstream's truthy-check behavior).
 */
async function pickIsValidUTF8(): Promise<IUtf8Validator> {
  if (typeof isUtf8 === "function") {
    return function builtinUtf8(buf: Buffer): boolean {
      return buf.length < 24 ? jsIsValidUTF8(buf) : isUtf8(buf);
    };
  }
  if (
    typeof process.env.WS_NO_UTF_8_VALIDATE !== "string" ||
    process.env.WS_NO_UTF_8_VALIDATE.length === 0
  ) {
    try {
      const { default: native } = await import("utf-8-validate");
      return function nativeUtf8(buf: Buffer): boolean {
        return buf.length < 32 ? jsIsValidUTF8(buf) : native(buf);
      };
    } catch {
      // Optional dependency missing — fall through.
    }
  }
  return jsIsValidUTF8;
}

export const isValidUTF8: IUtf8Validator = await pickIsValidUTF8();

/**
 * Duck-types a `Blob` (or `File`, which extends `Blob`). Used by `send()` to
 * decide whether to read the payload via `arrayBuffer()`.
 */
export function isBlob(value: unknown): value is Blob {
  if (typeof value !== "object" || value === null) {
    return false;
  }
  const candidate = value as Blob & { [Symbol.toStringTag]?: string };
  return (
    typeof candidate.arrayBuffer === "function" &&
    typeof candidate.type === "string" &&
    typeof candidate.stream === "function" &&
    (candidate[Symbol.toStringTag] === "Blob" ||
      candidate[Symbol.toStringTag] === "File")
  );
}
