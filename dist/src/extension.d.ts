/**
 * Parameter value as carried by a parsed `Sec-WebSocket-Extensions` offer.
 * `true` represents a flag-style parameter without a value
 * (e.g. `permessage-deflate; client_no_context_takeover`); strings carry
 * the literal parameter value (quoted-strings are unescaped).
 */
export type IExtensionParamValue = string | true;
/** Map of parameter name → list of values seen on a single offer. */
export type IExtensionParams = Record<string, IExtensionParamValue[]>;
/**
 * Map of extension name → list of offers parsed from the header. Each entry
 * in the array is one comma-separated offer (extensions may be advertised
 * multiple times with different parameter sets).
 *
 * https://datatracker.ietf.org/doc/html/rfc6455#section-9.1
 */
export type IExtensions = Record<string, IExtensionParams[]>;
/**
 * Parse a `Sec-WebSocket-Extensions` header value into a map of extension
 * offers (RFC 6455 §9.1). Strict tokenization; throws on any malformed
 * character, misplaced whitespace, or premature end of input.
 *
 * The result uses `Object.create(null)` so property lookups are not shadowed
 * by names from `Object.prototype` (`hasOwnProperty`, `constructor`, …).
 */
export declare function parse(header: string): IExtensions;
/** Single parameter value (or its scalar/`true` shorthand) accepted by {@link format}. */
export type IFormatParamValue = number | string | true;
/** Map of parameter name to value or list of values. */
export type IFormatParams = Record<
  string,
  IFormatParamValue | IFormatParamValue[]
>;
/** Map of extension name to one or more parameter sets. */
export type IFormatExtensions = Record<string, IFormatParams | IFormatParams[]>;
/**
 * Build a `Sec-WebSocket-Extensions` header value from a structured map.
 * Scalar parameter values are accepted alongside arrays; `true` is encoded
 * as a flag-only parameter (no `=value`).
 */
export declare function format(extensions: IFormatExtensions): string;
