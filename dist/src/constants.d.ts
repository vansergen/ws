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
export declare const BINARY_TYPES: readonly IBinaryType[];
/**
 * Default delay (ms) the WebSocket waits for the peer's close frame before
 * forcibly terminating the connection.
 */
export declare const CLOSE_TIMEOUT = 30000;
/** A single shared empty `Buffer` used to avoid repeated allocations. */
export declare const EMPTY_BUFFER: Buffer;
/**
 * Globally unique identifier used in the opening handshake to compute the
 * `Sec-WebSocket-Accept` header (RFC 6455 §1.3).
 */
export declare const GUID = "258EAFA5-E914-47DA-95CA-C5AB0DC85B11";
/**
 * Internal marker symbols used to tag hidden properties on EventTarget
 * listeners and frame payloads. Exposed only for cross-module access; they
 * are not part of the public API.
 */
export declare const kForOnEventAttribute: unique symbol;
export declare const kListener: unique symbol;
export declare const kStatusCode: unique symbol;
export declare const kWebSocket: unique symbol;
/** No-op callback shared across the codebase. */
export declare const NOOP: () => void;
