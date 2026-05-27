import { EventEmitter } from "node:events";
import * as http from "node:http";
import type { Duplex } from "node:stream";
import { URL } from "node:url";
import { type IBinaryType } from "./constants.js";
import { EventTarget } from "./event-target.js";
import { PerMessageDeflate } from "./permessage-deflate.js";
import { Receiver } from "./receiver.js";
import { Sender, type IGenerateMask } from "./sender.js";
declare const kAborted: unique symbol;
/** Options accepted by the WebSocket client constructor. */
export interface IWebSocketOptions extends Omit<
  http.RequestOptions,
  "createConnection"
> {
  allowSynchronousEvents?: boolean;
  autoPong?: boolean;
  closeTimeout?: number;
  finishRequest?: (req: http.ClientRequest, websocket: WebSocket) => void;
  followRedirects?: boolean;
  generateMask?: IGenerateMask;
  handshakeTimeout?: number;
  maxBufferedChunks?: number;
  maxFragments?: number;
  maxPayload?: number;
  maxRedirects?: number;
  origin?: string;
  perMessageDeflate?: boolean | Record<string, unknown>;
  protocolVersion?: number;
  skipUTF8Validation?: boolean;
  createConnection?: (options: IConnectOpts) => Duplex;
}
/** Options passed to {@link WebSocket#setSocket}. */
export interface ISetSocketOptions {
  allowSynchronousEvents?: boolean;
  generateMask?: IGenerateMask;
  maxBufferedChunks?: number;
  maxFragments?: number;
  maxPayload?: number;
  skipUTF8Validation?: boolean;
}
/** Options passed to {@link WebSocket#send}. */
export interface IWebSocketSendOptions {
  binary?: boolean;
  compress?: boolean;
  fin?: boolean;
  mask?: boolean;
}
type ISendCb = (err?: Error | null) => void;
interface IRequestAbortable extends http.ClientRequest {
  [kAborted]?: boolean;
}
/** RFC 6455 WebSocket client. */
export declare class WebSocket extends EventEmitter {
  static readonly CONNECTING = 0;
  static readonly OPEN = 1;
  static readonly CLOSING = 2;
  static readonly CLOSED = 3;
  readonly CONNECTING = 0;
  readonly OPEN = 1;
  readonly CLOSING = 2;
  readonly CLOSED = 3;
  _binaryType: IBinaryType;
  _closeCode: number;
  _closeFrameReceived: boolean;
  _closeFrameSent: boolean;
  _closeMessage: Buffer;
  _closeTimer: NodeJS.Timeout | null;
  _closeTimeout: number;
  _errorEmitted: boolean;
  _extensions: Record<string, PerMessageDeflate>;
  _paused: boolean;
  _protocol: string;
  _readyState: number;
  _receiver: Receiver | null;
  _sender: Sender | null;
  _socket: Duplex | null;
  _autoPong: boolean;
  _isServer: boolean;
  _bufferedAmount: number;
  _redirects: number;
  _url: string;
  _req: IRequestAbortable | null;
  _originalIpc: boolean;
  _originalSecure: boolean;
  _originalHostOrSocketPath: string | null;
  constructor(
    address: string | URL | null,
    protocols?: string | string[] | IWebSocketOptions,
    options?: IWebSocketOptions,
  );
  get binaryType(): IBinaryType;
  set binaryType(type: IBinaryType);
  get bufferedAmount(): number;
  get extensions(): string;
  get isPaused(): boolean;
  onclose: ((event: CloseEvent) => void) | null;
  onerror: ((event: ErrorEvent) => void) | null;
  onopen: ((event: Event) => void) | null;
  onmessage: ((event: MessageEvent) => void) | null;
  get protocol(): string;
  get readyState(): number;
  get url(): string;
  /** Wire up the negotiated socket and start parsing frames. */
  setSocket(socket: Duplex, head: Buffer, options: ISetSocketOptions): void;
  /** Emit the `'close'` event. */
  emitClose(): void;
  /** Start the closing handshake. */
  close(code?: number, data?: string | Buffer): void;
  /** Pause the underlying socket. */
  pause(): void;
  /** Send a ping. */
  ping(data?: unknown, mask?: boolean, cb?: ISendCb): void;
  /** Send a pong. */
  pong(data?: unknown, mask?: boolean, cb?: ISendCb): void;
  /** Resume the underlying socket. */
  resume(): void;
  /** Send a data message. */
  send(
    data: unknown,
    options?: IWebSocketSendOptions | ISendCb,
    cb?: ISendCb,
  ): void;
  /** Forcibly close the connection. */
  terminate(): void;
  addEventListener: typeof EventTarget.addEventListener;
  removeEventListener: typeof EventTarget.removeEventListener;
}
interface IConnectOpts {
  socketPath?: string | undefined;
  path?: string | undefined;
  host?: string | undefined;
  port?: number | undefined;
  servername?: string | undefined;
  [key: string]: unknown;
}
export {};
