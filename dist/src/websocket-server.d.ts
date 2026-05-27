import { EventEmitter } from "node:events";
import * as http from "node:http";
import type { IncomingMessage } from "node:http";
import type { Duplex } from "node:stream";
import { PerMessageDeflate } from "./permessage-deflate.js";
import { WebSocket } from "./websocket.js";
declare const RUNNING = 0;
declare const CLOSING = 1;
declare const CLOSED = 2;
type IServerState = typeof RUNNING | typeof CLOSING | typeof CLOSED;
/** Information passed to a `verifyClient` synchronous callback. */
export interface IVerifyClientInfo {
  origin: string | undefined;
  secure: boolean;
  req: IncomingMessage;
}
/** Callback form of `verifyClient` accepted by the server. */
export type IVerifyClientCallback = (
  info: IVerifyClientInfo,
  done: (
    verified: boolean,
    code?: number,
    message?: string,
    headers?: Record<string, string>,
  ) => void,
) => void;
/** Sync form of `verifyClient`. */
export type IVerifyClientSync = (info: IVerifyClientInfo) => boolean;
/** Hook to choose a subprotocol from the client's offers. */
export type IHandleProtocols = (
  protocols: Set<string>,
  req: IncomingMessage,
) => string | false;
/** Options accepted by {@link WebSocketServer}. */
export interface IWebSocketServerOptions {
  allowSynchronousEvents?: boolean;
  autoPong?: boolean;
  backlog?: number;
  clientTracking?: boolean;
  closeTimeout?: number;
  handleProtocols?: IHandleProtocols | null;
  host?: string;
  maxBufferedChunks?: number;
  maxFragments?: number;
  maxPayload?: number;
  noServer?: boolean;
  path?: string;
  perMessageDeflate?: boolean | Record<string, unknown>;
  port?: number;
  server?: http.Server;
  skipUTF8Validation?: boolean;
  verifyClient?: IVerifyClientCallback | IVerifyClientSync | null;
  WebSocket?: typeof WebSocket;
}
/**
 * Internal: fully-populated option record. Each user-facing field from
 * {@link IWebSocketServerOptions} is present here with its default applied
 * (or `null` for slots that stay opt-in like `server`/`port`).
 */
interface IResolvedServerOpts {
  allowSynchronousEvents: boolean;
  autoPong: boolean;
  backlog: number | null;
  clientTracking: boolean;
  closeTimeout: number;
  handleProtocols: IHandleProtocols | null;
  host: string | null;
  maxBufferedChunks: number;
  maxFragments: number;
  maxPayload: number;
  noServer: boolean;
  path: string | null;
  perMessageDeflate: boolean | Record<string, unknown>;
  port: number | null;
  server: http.Server | null;
  skipUTF8Validation: boolean;
  verifyClient: IVerifyClientCallback | IVerifyClientSync | null;
  WebSocket: typeof WebSocket;
}
/**
 * RFC 6455 WebSocket server.
 *
 * Listens for HTTP upgrade requests, validates them, and emits the upgraded
 * `WebSocket` instances via the `'connection'` event.
 */
export declare class WebSocketServer extends EventEmitter {
  options: IResolvedServerOpts;
  clients: Set<WebSocket> | undefined;
  _server: http.Server | null;
  _state: IServerState;
  _removeListeners: (() => void) | null;
  _shouldEmitClose: boolean;
  constructor(options: IWebSocketServerOptions, callback?: () => void);
  /** Bound address of the underlying HTTP server. */
  address():
    | {
        address: string;
        family: string;
        port: number;
      }
    | string
    | null;
  /** Stop accepting new connections. */
  close(cb?: (err?: Error) => void): void;
  /** Whether `req` should be handled by this server. */
  shouldHandle(req: IncomingMessage): boolean;
  /** Validate an HTTP Upgrade and hand control to {@link completeUpgrade}. */
  handleUpgrade(
    req: IncomingMessage,
    socket: Duplex,
    head: Buffer,
    cb: (ws: WebSocket, req: IncomingMessage) => void,
  ): void;
  /** Finish the handshake and instantiate the per-connection WebSocket. */
  completeUpgrade(
    extensions: Record<string, PerMessageDeflate>,
    key: string,
    protocols: Set<string>,
    req: IncomingMessage,
    socket: Duplex,
    head: Buffer,
    cb: (ws: WebSocket, req: IncomingMessage) => void,
  ): void;
}
export {};
