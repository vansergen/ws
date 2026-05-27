import type { EventEmitter } from "node:events";
import { Duplex, type DuplexOptions } from "node:stream";
/**
 * Minimal `WebSocket`-shaped surface that {@link createWebSocketStream}
 * requires. The full {@link WebSocket} class implements this — but we
 * accept anything structurally compatible so the stream module stays
 * decoupled from the heavyweight WebSocket implementation.
 *
 * `_socket` is typed as a generic Node stream; internally we access
 * its hidden `_writableState.finished` to know when writes have drained.
 */
export interface IWebSocketLike extends EventEmitter {
  readonly CONNECTING: number;
  readonly OPEN: number;
  readonly CLOSING: number;
  readonly CLOSED: number;
  readyState: number;
  isPaused: boolean;
  _socket: NodeJS.WritableStream | null;
  send(data: unknown, cb?: (err?: Error | null) => void): void;
  pause(): void;
  resume(): void;
  close(code?: number, reason?: string): void;
  terminate(): void;
}
/**
 * Wrap a `WebSocket` in a Duplex stream. Reads on the duplex map to
 * `'message'` events; writes pipe through `ws.send()`. Backpressure
 * is honored via `ws.pause()` / `ws.resume()`.
 */
export declare function createWebSocketStream(
  ws: IWebSocketLike,
  options?: DuplexOptions,
): Duplex;
