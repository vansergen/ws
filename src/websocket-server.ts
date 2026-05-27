/* eslint-disable @typescript-eslint/no-non-null-assertion, no-underscore-dangle, @typescript-eslint/no-use-before-define, no-undefined, @typescript-eslint/strict-boolean-expressions, @typescript-eslint/unbound-method, prefer-template, prefer-destructuring, no-negated-condition */
import { createHash } from "node:crypto";
import { EventEmitter } from "node:events";
import * as http from "node:http";
import type { IncomingMessage } from "node:http";
import type { Duplex } from "node:stream";
import { CLOSE_TIMEOUT, GUID, kWebSocket } from "./constants.js";
import * as extension from "./extension.js";
import { PerMessageDeflate } from "./permessage-deflate.js";
import * as subprotocol from "./subprotocol.js";
import { WebSocket } from "./websocket.js";

const keyRegex = /^[+/0-9A-Za-z]{22}==$/u;

const RUNNING = 0;
const CLOSING = 1;
const CLOSED = 2;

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
export class WebSocketServer extends EventEmitter {
  public options: IResolvedServerOpts;
  public clients: Set<WebSocket> | undefined;
  public _server: http.Server | null;
  public _state: IServerState;
  public _removeListeners: (() => void) | null;
  public _shouldEmitClose: boolean;

  public constructor(options: IWebSocketServerOptions, callback?: () => void) {
    super();

    const opts: IResolvedServerOpts = {
      allowSynchronousEvents: true,
      autoPong: true,
      maxBufferedChunks: 1024 * 1024,
      maxFragments: 128 * 1024,
      maxPayload: 100 * 1024 * 1024,
      skipUTF8Validation: false,
      perMessageDeflate: false,
      handleProtocols: null,
      clientTracking: true,
      closeTimeout: CLOSE_TIMEOUT,
      verifyClient: null,
      noServer: false,
      // Defer to net.js (default 511).
      backlog: null,
      server: null,
      host: null,
      path: null,
      port: null,
      WebSocket,
      ...options,
    };

    if (
      (opts.port === null && opts.server === null && !opts.noServer) ||
      (opts.port !== null && (opts.server !== null || opts.noServer)) ||
      (opts.server !== null && opts.noServer)
    ) {
      throw new TypeError(
        'One and only one of the "port", "server", or "noServer" options ' +
          "must be specified",
      );
    }

    this._server = null;
    this._removeListeners = null;
    this._shouldEmitClose = false;

    if (opts.port !== null) {
      this._server = http.createServer((_req, res) => {
        const body = http.STATUS_CODES[426]!;
        res.writeHead(426, {
          "Content-Length": body.length,
          "Content-Type": "text/plain",
        });
        res.end(body);
      });
      this._server.listen(
        opts.port,
        opts.host ?? undefined,
        opts.backlog ?? undefined,
        callback,
      );
    } else if (opts.server) {
      this._server = opts.server;
    }

    if (this._server !== null) {
      const emitConnection = this.emit.bind(this, "connection");
      this._removeListeners = addListeners(this._server, {
        listening: this.emit.bind(this, "listening"),
        error: this.emit.bind(this, "error"),
        upgrade: (req: IncomingMessage, socket: Duplex, head: Buffer): void => {
          this.handleUpgrade(req, socket, head, emitConnection);
        },
      });
    }

    if (opts.perMessageDeflate === true) {
      opts.perMessageDeflate = {};
    }
    if (opts.clientTracking) {
      this.clients = new Set();
      this._shouldEmitClose = false;
    }

    this.options = opts;
    this._state = RUNNING;
  }

  /** Bound address of the underlying HTTP server. */
  public address():
    | { address: string; family: string; port: number }
    | string
    | null {
    if (this.options.noServer) {
      throw new Error('The server is operating in "noServer" mode');
    }
    if (this._server === null) {
      return null;
    }
    return this._server.address();
  }

  /** Stop accepting new connections. */
  public close(cb?: (err?: Error) => void): void {
    if (this._state === CLOSED) {
      if (typeof cb === "function") {
        this.once("close", () => {
          cb(new Error("The server is not running"));
        });
      }
      process.nextTick(emitClose, this);
      return;
    }

    if (typeof cb === "function") {
      this.once("close", cb);
    }

    if (this._state === CLOSING) {
      return;
    }
    this._state = CLOSING;

    if (this.options.noServer || this.options.server) {
      if (this._server !== null) {
        this._removeListeners!();
        this._removeListeners = null;
        this._server = null;
      }

      if (typeof this.clients !== "undefined") {
        if (this.clients.size === 0) {
          process.nextTick(emitClose, this);
        } else {
          this._shouldEmitClose = true;
        }
      } else {
        process.nextTick(emitClose, this);
      }
    } else {
      const server = this._server!;
      this._removeListeners!();
      this._removeListeners = null;
      this._server = null;

      // We created the HTTP server; close it and rely on its `'close'` event.
      server.close(() => {
        emitClose(this);
      });
    }
  }

  /** Whether `req` should be handled by this server. */
  public shouldHandle(req: IncomingMessage): boolean {
    if (typeof this.options.path === "string") {
      const url = req.url ?? "";
      const index = url.indexOf("?");
      const pathname = index !== -1 ? url.slice(0, index) : url;
      if (pathname !== this.options.path) {
        return false;
      }
    }
    return true;
  }

  /** Validate an HTTP Upgrade and hand control to {@link completeUpgrade}. */
  public handleUpgrade(
    req: IncomingMessage,
    socket: Duplex,
    head: Buffer,
    cb: (ws: WebSocket, req: IncomingMessage) => void,
  ): void {
    socket.on("error", socketOnError);

    const key = req.headers["sec-websocket-key"];
    const upgrade = req.headers.upgrade;
    const version = Number(req.headers["sec-websocket-version"]);

    if (req.method !== "GET") {
      abortHandshakeOrEmitwsClientError(
        this,
        req,
        socket,
        405,
        "Invalid HTTP method",
      );
      return;
    }

    if (typeof upgrade !== "string" || upgrade.toLowerCase() !== "websocket") {
      abortHandshakeOrEmitwsClientError(
        this,
        req,
        socket,
        400,
        "Invalid Upgrade header",
      );
      return;
    }

    if (typeof key !== "string" || !keyRegex.test(key)) {
      abortHandshakeOrEmitwsClientError(
        this,
        req,
        socket,
        400,
        "Missing or invalid Sec-WebSocket-Key header",
      );
      return;
    }

    if (version !== 13 && version !== 8) {
      abortHandshakeOrEmitwsClientError(
        this,
        req,
        socket,
        400,
        "Missing or invalid Sec-WebSocket-Version header",
        { "Sec-WebSocket-Version": "13, 8" },
      );
      return;
    }

    if (!this.shouldHandle(req)) {
      abortHandshake(socket, 400);
      return;
    }

    const secWebSocketProtocol = req.headers["sec-websocket-protocol"];
    let protocols = new Set<string>();

    if (typeof secWebSocketProtocol === "string") {
      try {
        protocols = subprotocol.parse(secWebSocketProtocol);
      } catch {
        abortHandshakeOrEmitwsClientError(
          this,
          req,
          socket,
          400,
          "Invalid Sec-WebSocket-Protocol header",
        );
        return;
      }
    }

    const secWebSocketExtensions = req.headers["sec-websocket-extensions"];
    const extensions: Record<string, PerMessageDeflate> = {};

    if (
      this.options.perMessageDeflate &&
      typeof secWebSocketExtensions === "string"
    ) {
      const perMessageDeflate = new PerMessageDeflate({
        ...(typeof this.options.perMessageDeflate === "object"
          ? this.options.perMessageDeflate
          : {}),
        isServer: true,
        maxPayload: this.options.maxPayload,
      });

      try {
        const offers = extension.parse(secWebSocketExtensions);
        if (typeof offers[PerMessageDeflate.extensionName] !== "undefined") {
          perMessageDeflate.accept(offers[PerMessageDeflate.extensionName]);
          extensions[PerMessageDeflate.extensionName] = perMessageDeflate;
        }
      } catch {
        abortHandshakeOrEmitwsClientError(
          this,
          req,
          socket,
          400,
          "Invalid or unacceptable Sec-WebSocket-Extensions header",
        );
        return;
      }
    }

    // Optional external client verification.
    if (this.options.verifyClient) {
      const reqSocket = req.socket as unknown as {
        authorized?: boolean;
        encrypted?: boolean;
      };
      const info: IVerifyClientInfo = {
        origin: req.headers[
          version === 8 ? "sec-websocket-origin" : "origin"
        ] as string | undefined,
        secure: Boolean(reqSocket.authorized ?? reqSocket.encrypted),
        req,
      };

      if (this.options.verifyClient.length === 2) {
        const verifier: IVerifyClientCallback = this.options.verifyClient;
        verifier(info, (verified, code, message, headers) => {
          if (!verified) {
            abortHandshake(
              socket,
              typeof code === "number" ? code : 401,
              message,
              headers,
            );
            return;
          }
          this.completeUpgrade(
            extensions,
            key,
            protocols,
            req,
            socket,
            head,
            cb,
          );
        });
        return;
      }

      if (!(this.options.verifyClient as IVerifyClientSync)(info)) {
        abortHandshake(socket, 401);
        return;
      }
    }

    this.completeUpgrade(extensions, key, protocols, req, socket, head, cb);
  }

  /** Finish the handshake and instantiate the per-connection WebSocket. */
  public completeUpgrade(
    extensions: Record<string, PerMessageDeflate>,
    key: string,
    protocols: Set<string>,
    req: IncomingMessage,
    socket: Duplex,
    head: Buffer,
    cb: (ws: WebSocket, req: IncomingMessage) => void,
  ): void {
    // Destroy the socket if the client has already sent a FIN packet.
    if (!socket.readable || !socket.writable) {
      socket.destroy();
      return;
    }

    if (
      typeof (socket as unknown as { [kWebSocket]?: WebSocket })[kWebSocket] !==
      "undefined"
    ) {
      throw new Error(
        "server.handleUpgrade() was called more than once with the same " +
          "socket, possibly due to a misconfiguration",
      );
    }

    if (this._state > RUNNING) {
      abortHandshake(socket, 503);
      return;
    }

    const digest = createHash("sha1")
      .update(key + GUID)
      .digest("base64");

    const headers = [
      "HTTP/1.1 101 Switching Protocols",
      "Upgrade: websocket",
      "Connection: Upgrade",
      `Sec-WebSocket-Accept: ${digest}`,
    ];

    const ws = new this.options.WebSocket(null, undefined, this.options);

    if (protocols.size > 0) {
      // Optional external protocol selection.
      const protocol =
        typeof this.options.handleProtocols === "function"
          ? this.options.handleProtocols(protocols, req)
          : protocols.values().next().value;

      if (typeof protocol === "string" && protocol.length > 0) {
        headers.push(`Sec-WebSocket-Protocol: ${protocol}`);
        ws._protocol = protocol;
      }
    }

    if (typeof extensions[PerMessageDeflate.extensionName] !== "undefined") {
      const { params } = extensions[PerMessageDeflate.extensionName];
      const value = extension.format({
        [PerMessageDeflate.extensionName]: [params!],
      });
      headers.push(`Sec-WebSocket-Extensions: ${value}`);
      ws._extensions = extensions;
    }

    // Allow external modification/inspection of handshake headers.
    this.emit("headers", headers, req);

    socket.write(headers.concat("\r\n").join("\r\n"));
    socket.removeListener("error", socketOnError);

    ws.setSocket(socket, head, {
      allowSynchronousEvents: this.options.allowSynchronousEvents,
      maxBufferedChunks: this.options.maxBufferedChunks,
      maxFragments: this.options.maxFragments,
      maxPayload: this.options.maxPayload,
      skipUTF8Validation: this.options.skipUTF8Validation,
    });

    if (typeof this.clients !== "undefined") {
      this.clients.add(ws);
      ws.on("close", () => {
        this.clients!.delete(ws);
        if (this._shouldEmitClose && this.clients!.size === 0) {
          process.nextTick(emitClose, this);
        }
      });
    }

    cb(ws, req);
  }
}

/** Subscribe to multiple events on `server`, returning an unsubscribe fn. */
function addListeners(
  server: EventEmitter,
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  map: Record<string, (...args: any[]) => void>,
): () => void {
  for (const event of Object.keys(map)) {
    server.on(event, map[event]);
  }

  return function removeListeners(): void {
    for (const event of Object.keys(map)) {
      server.removeListener(event, map[event]);
    }
  };
}

function emitClose(server: WebSocketServer): void {
  server._state = CLOSED;
  server.emit("close");
}

function socketOnError(this: Duplex): void {
  this.destroy();
}

/** Reject the upgrade by writing an HTTP error response. */
function abortHandshake(
  socket: Duplex,
  code: number,
  message?: string,
  extraHeaders?: Record<string, string | number>,
): void {
  // The socket is writable unless user code destroyed/ended it before
  // `handleUpgrade()` or inside `verifyClient`. Worst-case, some user-
  // queued bytes get dropped when we call `socket.end()` below.
  const finalMessage = message ?? http.STATUS_CODES[code]!;
  const headers: Record<string, string | number> = {
    Connection: "close",
    "Content-Type": "text/html",
    "Content-Length": Buffer.byteLength(finalMessage),
    ...extraHeaders,
  };

  socket.once("finish", socket.destroy);

  socket.end(
    `HTTP/1.1 ${code} ${http.STATUS_CODES[code]!}\r\n` +
      Object.keys(headers)
        .map((h) => `${h}: ${headers[h]}`)
        .join("\r\n") +
      "\r\n\r\n" +
      finalMessage,
  );
}

/**
 * Emit `'wsClientError'` if the server has a listener for it; otherwise
 * fall back to writing an HTTP error response.
 */
function abortHandshakeOrEmitwsClientError(
  server: WebSocketServer,
  req: IncomingMessage,
  socket: Duplex,
  code: number,
  message: string,
  headers?: Record<string, string>,
): void {
  if (server.listenerCount("wsClientError") > 0) {
    const err = new Error(message);
    Error.captureStackTrace(err, abortHandshakeOrEmitwsClientError);
    server.emit("wsClientError", err, socket, req);
  } else {
    abortHandshake(socket, code, message, headers);
  }
}
