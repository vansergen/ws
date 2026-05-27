import { Writable, type WritableOptions } from "node:stream";
import { type IBinaryType, kStatusCode, kWebSocket } from "./constants.js";
import { PerMessageDeflate } from "./permessage-deflate.js";
declare const GET_INFO = 0;
declare const GET_PAYLOAD_LENGTH_16 = 1;
declare const GET_PAYLOAD_LENGTH_64 = 2;
declare const GET_MASK = 3;
declare const GET_DATA = 4;
declare const INFLATING = 5;
declare const DEFER_EVENT = 6;
type IReceiverState =
  | typeof GET_INFO
  | typeof GET_PAYLOAD_LENGTH_16
  | typeof GET_PAYLOAD_LENGTH_64
  | typeof GET_MASK
  | typeof GET_DATA
  | typeof INFLATING
  | typeof DEFER_EVENT;
/** Options accepted by {@link Receiver}. */
export interface IReceiverOptions {
  /**
   * Whether `'message'`, `'ping'`, and `'pong'` may be emitted more than once
   * in the same tick. Defaults to `true`.
   */
  allowSynchronousEvents?: boolean | undefined;
  /** Coerced runtime type for incoming binary frames. */
  binaryType?: IBinaryType | undefined;
  /** Map of negotiated extensions. */
  extensions?: Record<string, PerMessageDeflate> | undefined;
  /** Operate as a server (expect masked frames). */
  isServer?: boolean | undefined;
  /** Maximum number of chunks buffered before backpressure errors. */
  maxBufferedChunks?: number | undefined;
  /** Maximum number of fragments per message. */
  maxFragments?: number | undefined;
  /** Maximum allowed message length. `0` disables the limit. */
  maxPayload?: number | undefined;
  /** Skip UTF-8 validation for text/close frames. */
  skipUTF8Validation?: boolean | undefined;
}
/** Error type augmented with the WebSocket close status code. */
export interface IReceiverError extends Error {
  code?: string;
  [kStatusCode]?: number;
}
type IReceiverCb = (err?: Error | null) => void;
/**
 * HyBi (RFC 6455) frame receiver.
 *
 * A Writable stream that parses incoming WebSocket frames and emits
 * `'message'`, `'ping'`, `'pong'`, and `'conclude'` events for the
 * surrounding `WebSocket` to relay.
 */
export declare class Receiver extends Writable {
  _allowSynchronousEvents: boolean;
  _binaryType: IBinaryType;
  _extensions: Record<string, PerMessageDeflate>;
  _isServer: boolean;
  _maxBufferedChunks: number;
  _maxFragments: number;
  _maxPayload: number;
  _skipUTF8Validation: boolean;
  [kWebSocket]: unknown;
  _bufferedBytes: number;
  _buffers: Buffer[];
  _compressed: boolean;
  _payloadLength: number;
  _mask: Buffer | null;
  _fragmented: number;
  _masked: boolean;
  _fin: boolean;
  _opcode: number;
  _totalPayloadLength: number;
  _messageLength: number;
  _fragments: Buffer[];
  _errored: boolean;
  _loop: boolean;
  _state: IReceiverState;
  constructor(options?: IReceiverOptions & WritableOptions);
  _write(chunk: Buffer, _encoding: BufferEncoding, cb: IReceiverCb): void;
  /** Pull `n` bytes off the buffered queue, copying only when necessary. */
  private consume;
  /** Run the state machine until we need more bytes or yield to async work. */
  private startLoop;
  /** Parse the first two bytes of a frame. */
  private getInfo;
  /** Read the 16-bit extended payload length. */
  private getPayloadLength16;
  /** Read the 64-bit extended payload length. */
  private getPayloadLength64;
  /** Common path after the payload length is known. */
  private haveLength;
  /** Read the 4-byte masking key. */
  private getMask;
  /** Read the payload bytes. */
  private getData;
  /** Decompress the current frame payload. */
  private decompress;
  /** Finalize and emit a data message. */
  private dataMessage;
  /** Handle a control frame (close/ping/pong). */
  private controlMessage;
  /** Build a stack-trimmed, code-tagged error. */
  private createError;
}
export {};
