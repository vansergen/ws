/**
 * Lookup table for HTTP token characters, indexed by codepoint.
 *
 * Allowed: `!`, `#`, `$`, `%`, `&`, `'`, `*`, `+`, `-`, `.`, digits `0-9`,
 * uppercase `A-Z`, `^`, `_`, `` ` ``, lowercase `a-z`, `|`, `~`.
 *
 * `tokenChars[code] === 1` means the character is allowed in an HTTP token.
 * Source: RFC 7230 §3.2.6.
 */
export declare const tokenChars: readonly number[];
/**
 * Tests whether a numeric close-frame status code is allowed by RFC 6455 §7.4.
 * Codes 1004, 1005, 1006 are reserved and must not appear on the wire.
 */
export declare function isValidStatusCode(code: number): boolean;
export type IUtf8Validator = (buf: Buffer) => boolean;
export declare const isValidUTF8: IUtf8Validator;
/**
 * Duck-types a `Blob` (or `File`, which extends `Blob`). Used by `send()` to
 * decide whether to read the payload via `arrayBuffer()`.
 */
export declare function isBlob(value: unknown): value is Blob;
