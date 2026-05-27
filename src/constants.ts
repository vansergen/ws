/**
 * Constants shared by the WebSocket client and server implementations.
 *
 * See RFC 6455 §1.3 for the GUID and §4 for the binary type discussion.
 * https://datatracker.ietf.org/doc/html/rfc6455
 */

/**
 * Wire-level representation chosen for incoming binary frames. Maps the
 * runtime constructor we hand to user code via the `binaryType` setter.
 */
export type IBinaryType = "arraybuffer" | "blob" | "fragments" | "nodebuffer";

/** Allowed values for `WebSocket#binaryType`. */
export const BINARY_TYPES: readonly IBinaryType[] = [
  "nodebuffer",
  "arraybuffer",
  "fragments",
  "blob",
] as const;

/**
 * Default delay (ms) the WebSocket waits for the peer's close frame before
 * forcibly terminating the connection.
 */
export const CLOSE_TIMEOUT = 30_000;

/** A single shared empty `Buffer` used to avoid repeated allocations. */
export const EMPTY_BUFFER: Buffer = Buffer.alloc(0);

/**
 * Globally unique identifier used in the opening handshake to compute the
 * `Sec-WebSocket-Accept` header (RFC 6455 §1.3).
 */
export const GUID = "258EAFA5-E914-47DA-95CA-C5AB0DC85B11";

/**
 * Internal marker symbols used to tag hidden properties on EventTarget
 * listeners and frame payloads. Exposed only for cross-module access; they
 * are not part of the public API.
 */
export const kForOnEventAttribute: unique symbol = Symbol(
  "kIsForOnEventAttribute",
);
export const kListener: unique symbol = Symbol("kListener");
export const kStatusCode: unique symbol = Symbol("status-code");
export const kWebSocket: unique symbol = Symbol("websocket");

/** No-op callback shared across the codebase. */
export const NOOP = (): void => {
  /* intentionally empty */
};
