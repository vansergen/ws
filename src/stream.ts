/* eslint-disable no-underscore-dangle */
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

interface IInternalSocket extends NodeJS.WritableStream {
  _writableState: { finished: boolean };
}

function emitClose(stream: Duplex): void {
  stream.emit("close");
}

function duplexOnEnd(this: Duplex): void {
  if (
    !this.destroyed &&
    (this as unknown as { _writableState: { finished: boolean } })
      ._writableState.finished
  ) {
    this.destroy();
  }
}

function duplexOnError(this: Duplex, err: Error): void {
  this.removeListener("error", duplexOnError);
  this.destroy();
  if (this.listenerCount("error") === 0) {
    // Preserve the throwing behavior when no error listener is attached.
    this.emit("error", err);
  }
}

/**
 * Wrap a `WebSocket` in a Duplex stream. Reads on the duplex map to
 * `'message'` events; writes pipe through `ws.send()`. Backpressure
 * is honored via `ws.pause()` / `ws.resume()`.
 */
export function createWebSocketStream(
  ws: IWebSocketLike,
  options?: DuplexOptions,
): Duplex {
  let terminateOnDestroy = true;

  const duplex = new Duplex({
    ...options,
    autoDestroy: false,
    emitClose: false,
    objectMode: false,
    writableObjectMode: false,
  });

  ws.on("message", (msg: Buffer | string, isBinary: boolean) => {
    const readableState = (
      duplex as unknown as { _readableState: { objectMode: boolean } }
    )._readableState;
    const data =
      !isBinary && readableState.objectMode ? (msg as Buffer).toString() : msg;

    if (!duplex.push(data)) {
      ws.pause();
    }
  });

  ws.once("error", (err: Error) => {
    if (duplex.destroyed) {
      return;
    }

    // Prevent `ws.terminate()` from being called by `duplex._destroy()`:
    //
    // - If `'error'` fires before `'open'`, `ws.terminate()` is a noop
    //   because no socket has been assigned.
    // - Otherwise the error is also re-emitted by the receiver's error
    //   listener, which already calls `ws.close()` so a close frame is
    //   actually sent. Calling `ws.terminate()` right after would race
    //   with the close frame.
    terminateOnDestroy = false;
    duplex.destroy(err);
  });

  ws.once("close", () => {
    if (duplex.destroyed) {
      return;
    }
    duplex.push(null);
  });

  duplex._destroy = function _destroy(
    err: Error | null,
    callback: (err?: Error | null) => void,
  ): void {
    if (ws.readyState === ws.CLOSED) {
      callback(err);
      process.nextTick(emitClose, duplex);
      return;
    }

    let called = false;

    ws.once("error", (innerErr: Error) => {
      called = true;
      callback(innerErr);
    });

    ws.once("close", () => {
      if (!called) {
        callback(err);
      }
      process.nextTick(emitClose, duplex);
    });

    if (terminateOnDestroy) {
      ws.terminate();
    }
  };

  duplex._final = function _final(
    callback: (err?: Error | null) => void,
  ): void {
    if (ws.readyState === ws.CONNECTING) {
      ws.once("open", () => {
        duplex._final(callback);
      });
      return;
    }

    // If `_socket` is `null` the client handshake failed: no socket was ever
    // assigned. Wait for the `'error'` event the websocket will emit.
    if (ws._socket === null) {
      return;
    }

    const internalSocket = ws._socket as IInternalSocket;
    if (internalSocket._writableState.finished) {
      callback();
      if (
        (duplex as unknown as { _readableState: { endEmitted: boolean } })
          ._readableState.endEmitted
      ) {
        duplex.destroy();
      }
    } else {
      internalSocket.once("finish", () => {
        // No `duplex.destroy()` here: the `'end'` event will fire after the
        // `'finish'` event below, and the EOF chunk gets pushed when the
        // websocket emits `'close'`.
        callback();
      });
      ws.close();
    }
  };

  duplex._read = function _read(): void {
    if (ws.isPaused) {
      ws.resume();
    }
  };

  duplex._write = function _write(
    chunk: unknown,
    encoding: BufferEncoding,
    callback: (err?: Error | null) => void,
  ): void {
    if (ws.readyState === ws.CONNECTING) {
      ws.once("open", () => {
        duplex._write(chunk, encoding, callback);
      });
      return;
    }

    ws.send(chunk, callback);
  };

  duplex.on("end", duplexOnEnd);
  duplex.on("error", duplexOnError);
  return duplex;
}
