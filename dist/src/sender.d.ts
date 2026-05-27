import type { Duplex } from "node:stream";
import { kWebSocket } from "./constants.js";
import { PerMessageDeflate } from "./permessage-deflate.js";
declare const kByteLength: unique symbol;
declare const DEFAULT = 0;
declare const DEFLATING = 1;
declare const GET_BLOB_DATA = 2;
type ISenderState = typeof DEFAULT | typeof DEFLATING | typeof GET_BLOB_DATA;
/** Function that fills a 4-byte buffer with a fresh masking key. */
export type IGenerateMask = (mask: Buffer) => void;
/** Optional completion callback used by all the `send*` entry points. */
export type ISendCallback = (err?: Error | null) => void;
/** Map of negotiated extensions keyed by their RFC token. */
export type ISenderExtensions = Record<string, PerMessageDeflate>;
/** Options used by {@link Sender.frame}. */
export interface IFrameOptions {
  fin?: boolean | undefined;
  generateMask?: IGenerateMask | undefined;
  mask?: boolean | undefined;
  maskBuffer?: Buffer | undefined;
  opcode: number;
  readOnly?: boolean | undefined;
  rsv1?: boolean | undefined;
  [kByteLength]?: number | undefined;
}
/** Options accepted by {@link Sender#send}. */
export interface ISendOptions {
  binary?: boolean;
  compress?: boolean;
  fin?: boolean;
  mask?: boolean;
}
/**
 * Queued send operation: a thunk that resumes the work once the sender
 * leaves the `DEFAULT` state, plus the bookkeeping needed for backpressure
 * accounting and error notification.
 */
interface IQueueEntry {
  run(): void;
  byteLength: number;
  cb: ISendCallback | undefined;
}
/**
 * HyBi (RFC 6455) frame sender.
 *
 * Holds the outgoing-side state machine: framing, masking, queueing while a
 * deflate / blob read is in flight, and writing onto the underlying socket.
 */
export declare class Sender {
  readonly _extensions: ISenderExtensions;
  readonly _generateMask?: IGenerateMask;
  readonly _maskBuffer?: Buffer;
  readonly _socket: Duplex;
  _firstFragment: boolean;
  _compress: boolean;
  _bufferedBytes: number;
  _queue: IQueueEntry[];
  _state: ISenderState;
  onerror: (err: Error) => void;
  [kWebSocket]: unknown;
  constructor(
    socket: Duplex,
    extensions?: ISenderExtensions,
    generateMask?: IGenerateMask,
  );
  /** Frame `data` according to the HyBi WebSocket protocol. */
  static frame(
    data: Buffer | string,
    options: IFrameOptions,
  ): (Buffer | string)[];
  /** Send a close message. */
  close(
    code?: number,
    data?: string | Buffer,
    mask?: boolean,
    cb?: ISendCallback,
  ): void;
  /** Send a ping. */
  ping(data: unknown, mask?: boolean, cb?: ISendCallback): void;
  /** Send a pong. */
  pong(data: unknown, mask?: boolean, cb?: ISendCallback): void;
  private sendControl;
  /** Send a data message. */
  send(data: unknown, options: ISendOptions, cb?: ISendCallback): void;
  /** Read a Blob, then frame and dispatch its bytes. */
  private getBlobData;
  /** Frame and write (or compress-then-frame) `data`. */
  private dispatch;
  /** Drain the pending queue. */
  private dequeue;
  /** Push a pending send onto the queue. */
  private enqueue;
  /** Write a framed list to the socket. */
  private sendFrame;
}
export {};
