import { tokenChars } from "./validation.js";

/**
 * Parse a `Sec-WebSocket-Protocol` header value into the set of subprotocol
 * names it advertises. Performs the strict tokenization required by
 * RFC 6455 §4.1 and rejects duplicates.
 *
 * @throws {SyntaxError} On any malformed character, empty entry, or
 *   duplicate subprotocol name.
 */
export function parse(header: string): Set<string> {
  const protocols = new Set<string>();
  let start = -1;
  let end = -1;
  let i = 0;

  for (; i < header.length; i += 1) {
    const code = header.charCodeAt(i);

    if (end === -1 && tokenChars[code] === 1) {
      if (start === -1) {
        start = i;
      }
    } else if (i !== 0 && (code === 0x20 || code === 0x09)) {
      // ' ' or '\t' — only legal between tokens.
      if (end === -1 && start !== -1) {
        end = i;
      }
    } else if (code === 0x2c) {
      // ','
      if (start === -1) {
        throw new SyntaxError(`Unexpected character at index ${i}`);
      }
      if (end === -1) {
        end = i;
      }
      const protocol = header.slice(start, end);
      if (protocols.has(protocol)) {
        throw new SyntaxError(`The "${protocol}" subprotocol is duplicated`);
      }
      protocols.add(protocol);
      start = -1;
      end = -1;
    } else {
      throw new SyntaxError(`Unexpected character at index ${i}`);
    }
  }

  if (start === -1 || end !== -1) {
    throw new SyntaxError("Unexpected end of input");
  }

  const protocol = header.slice(start, i);
  if (protocols.has(protocol)) {
    throw new SyntaxError(`The "${protocol}" subprotocol is duplicated`);
  }
  protocols.add(protocol);
  return protocols;
}
