/**
 * Parse a `Sec-WebSocket-Protocol` header value into the set of subprotocol
 * names it advertises. Performs the strict tokenization required by
 * RFC 6455 §4.1 and rejects duplicates.
 *
 * @throws {SyntaxError} On any malformed character, empty entry, or
 *   duplicate subprotocol name.
 */
export declare function parse(header: string): Set<string>;
