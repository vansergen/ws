/* eslint-disable @typescript-eslint/no-non-null-assertion, no-underscore-dangle, @typescript-eslint/no-explicit-any, @typescript-eslint/no-unsafe-assignment, @typescript-eslint/no-unsafe-member-access, @typescript-eslint/no-unsafe-argument, @typescript-eslint/no-unsafe-call, @typescript-eslint/no-use-before-define, no-undefined, @typescript-eslint/strict-boolean-expressions, @typescript-eslint/no-unnecessary-condition, @typescript-eslint/unbound-method, no-multi-assign, prefer-template, @typescript-eslint/dot-notation, @typescript-eslint/method-signature-style, prefer-destructuring, @typescript-eslint/no-unnecessary-type-assertion, no-negated-condition, init-declarations */
import { createHash, randomBytes } from "node:crypto";
import { EventEmitter } from "node:events";
import * as http from "node:http";
import type { IncomingMessage, OutgoingHttpHeaders } from "node:http";
import * as https from "node:https";
import * as net from "node:net";
import type { Duplex, Readable } from "node:stream";
import * as tls from "node:tls";
import { URL } from "node:url";
import { toBuffer } from "./buffer-util.js";
import {
  BINARY_TYPES,
  CLOSE_TIMEOUT,
  EMPTY_BUFFER,
  GUID,
  type IBinaryType,
  kForOnEventAttribute,
  kListener,
  kStatusCode,
  kWebSocket,
  NOOP,
} from "./constants.js";
import { EventTarget } from "./event-target.js";
import { format, parse, type IExtensionParams } from "./extension.js";
import { PerMessageDeflate } from "./permessage-deflate.js";
import { Receiver } from "./receiver.js";
import { Sender, type IGenerateMask } from "./sender.js";
import { isBlob } from "./validation.js";

const kAborted = Symbol("kAborted");
const protocolVersions = [8, 13] as const;
const readyStates = ["CONNECTING", "OPEN", "CLOSING", "CLOSED"] as const;
const subprotocolRegex = /^[!#$%&'*+\-.0-9A-Z^_`|a-z~]+$/u;

const CONNECTING = 0;
const OPEN = 1;
const CLOSING = 2;
const CLOSED = 3;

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
export class WebSocket extends EventEmitter {
  public static readonly CONNECTING = CONNECTING;
  public static readonly OPEN = OPEN;
  public static readonly CLOSING = CLOSING;
  public static readonly CLOSED = CLOSED;

  public readonly CONNECTING = CONNECTING;
  public readonly OPEN = OPEN;
  public readonly CLOSING = CLOSING;
  public readonly CLOSED = CLOSED;

  public _binaryType: IBinaryType;
  public _closeCode: number;
  public _closeFrameReceived: boolean;
  public _closeFrameSent: boolean;
  public _closeMessage: Buffer;
  public _closeTimer: NodeJS.Timeout | null;
  public _closeTimeout: number;
  public _errorEmitted: boolean;
  public _extensions: Record<string, PerMessageDeflate>;
  public _paused: boolean;
  public _protocol: string;
  public _readyState: number;
  public _receiver: Receiver | null;
  public _sender: Sender | null;
  public _socket: Duplex | null;
  public _autoPong: boolean;
  public _isServer: boolean;
  public _bufferedAmount: number;
  public _redirects: number;
  public _url: string;
  public _req: IRequestAbortable | null;
  public _originalIpc: boolean;
  public _originalSecure: boolean;
  public _originalHostOrSocketPath: string | null;

  public constructor(
    address: string | URL | null,
    protocols?: string | string[] | IWebSocketOptions,
    options?: IWebSocketOptions,
  ) {
    super();

    this._binaryType = BINARY_TYPES[0];
    this._closeCode = 1006;
    this._closeFrameReceived = false;
    this._closeFrameSent = false;
    this._closeMessage = EMPTY_BUFFER;
    this._closeTimer = null;
    this._closeTimeout = CLOSE_TIMEOUT;
    this._errorEmitted = false;
    this._extensions = {};
    this._paused = false;
    this._protocol = "";
    this._readyState = WebSocket.CONNECTING;
    this._receiver = null;
    this._sender = null;
    this._socket = null;
    this._autoPong = true;
    this._isServer = false;
    this._bufferedAmount = 0;
    this._redirects = 0;
    this._url = "";
    this._req = null;
    this._originalIpc = false;
    this._originalSecure = false;
    this._originalHostOrSocketPath = null;

    if (address !== null) {
      let protocolList: string[];
      let opts: IWebSocketOptions | undefined = options;

      if (typeof protocols === "undefined") {
        protocolList = [];
      } else if (Array.isArray(protocols)) {
        protocolList = protocols;
      } else if (typeof protocols === "object" && protocols !== null) {
        opts = protocols;
        protocolList = [];
      } else {
        protocolList = [protocols];
      }

      initAsClient(this, address, protocolList, opts);
    } else {
      this._autoPong = options?.autoPong ?? true;
      this._closeTimeout = options?.closeTimeout ?? CLOSE_TIMEOUT;
      this._isServer = true;
    }
  }

  public get binaryType(): IBinaryType {
    return this._binaryType;
  }

  public set binaryType(type: IBinaryType) {
    if (!BINARY_TYPES.includes(type)) {
      return;
    }
    this._binaryType = type;
    if (this._receiver !== null) {
      this._receiver._binaryType = type;
    }
  }

  public get bufferedAmount(): number {
    if (this._socket === null) {
      return this._bufferedAmount;
    }
    return (
      (this._socket as unknown as { _writableState: { length: number } })
        ._writableState.length + (this._sender?._bufferedBytes ?? 0)
    );
  }

  public get extensions(): string {
    return Object.keys(this._extensions).join();
  }

  public get isPaused(): boolean {
    return this._paused;
  }

  // DOM-style `on*` attribute-style handlers. The real getter/setter is
  // installed via `Object.defineProperty` below the class body so that the
  // handler is wired through {@link EventTarget.addEventListener} (which
  // wraps the function into an event-emitting listener).
  //
  // These are `declare` so TypeScript emits no runtime field — otherwise
  // (with `useDefineForClassFields: true`) every instance would get an
  // own `onopen: undefined` property that shadows the prototype accessor.
  declare public onclose: ((event: CloseEvent) => void) | null;
  declare public onerror: ((event: ErrorEvent) => void) | null;
  declare public onopen: ((event: Event) => void) | null;
  declare public onmessage: ((event: MessageEvent) => void) | null;

  public get protocol(): string {
    return this._protocol;
  }

  public get readyState(): number {
    return this._readyState;
  }

  public get url(): string {
    return this._url;
  }

  /** Wire up the negotiated socket and start parsing frames. */
  public setSocket(
    socket: Duplex,
    head: Buffer,
    options: ISetSocketOptions,
  ): void {
    const receiver = new Receiver({
      allowSynchronousEvents: options.allowSynchronousEvents,
      binaryType: this.binaryType,
      extensions: this._extensions,
      isServer: this._isServer,
      maxBufferedChunks: options.maxBufferedChunks,
      maxFragments: options.maxFragments,
      maxPayload: options.maxPayload,
      skipUTF8Validation: options.skipUTF8Validation,
    });

    const sender = new Sender(socket, this._extensions, options.generateMask);

    this._receiver = receiver;
    this._sender = sender;
    this._socket = socket;

    receiver[kWebSocket] = this;
    sender[kWebSocket] = this;
    (socket as unknown as { [kWebSocket]?: WebSocket })[kWebSocket] = this;

    receiver.on("conclude", receiverOnConclude);
    receiver.on("drain", receiverOnDrain);
    receiver.on("error", receiverOnError);
    receiver.on("message", receiverOnMessage);
    receiver.on("ping", receiverOnPing);
    receiver.on("pong", receiverOnPong);

    sender.onerror = senderOnError;

    const socketWithSettings = socket as unknown as {
      setTimeout?: (ms: number) => void;
      setNoDelay?: () => void;
    };
    if (typeof socketWithSettings.setTimeout === "function") {
      socketWithSettings.setTimeout(0);
    }
    if (typeof socketWithSettings.setNoDelay === "function") {
      socketWithSettings.setNoDelay();
    }

    if (head.length > 0) {
      (socket as unknown as { unshift(chunk: Buffer): void }).unshift(head);
    }

    socket.on("close", socketOnClose);
    socket.on("data", socketOnData);
    socket.on("end", socketOnEnd);
    socket.on("error", socketOnError);

    this._readyState = WebSocket.OPEN;
    this.emit("open");
  }

  /** Emit the `'close'` event. */
  public emitClose(): void {
    if (this._socket === null) {
      this._readyState = WebSocket.CLOSED;
      this.emit("close", this._closeCode, this._closeMessage);
      return;
    }

    const pmd = this._extensions[PerMessageDeflate.extensionName];
    if (typeof pmd !== "undefined") {
      pmd.cleanup();
    }

    this._receiver?.removeAllListeners();
    this._readyState = WebSocket.CLOSED;
    this.emit("close", this._closeCode, this._closeMessage);
  }

  /** Start the closing handshake. */
  public close(code?: number, data?: string | Buffer): void {
    if (this.readyState === WebSocket.CLOSED) {
      return;
    }
    if (this.readyState === WebSocket.CONNECTING) {
      const msg = "WebSocket was closed before the connection was established";
      abortHandshake(this, this._req!, msg);
      return;
    }

    if (this.readyState === WebSocket.CLOSING) {
      if (
        this._closeFrameSent &&
        (this._closeFrameReceived ||
          (
            this._receiver as unknown as {
              _writableState: { errorEmitted: boolean };
            }
          )._writableState.errorEmitted)
      ) {
        this._socket?.end();
      }
      return;
    }

    this._readyState = WebSocket.CLOSING;
    this._sender!.close(code, data, !this._isServer, (err) => {
      // The error is reported by the socket's `'error'` listener; we only
      // care here about whether the close frame went out.
      if (err) {
        return;
      }

      this._closeFrameSent = true;

      if (
        this._closeFrameReceived ||
        (
          this._receiver as unknown as {
            _writableState: { errorEmitted: boolean };
          }
        )._writableState.errorEmitted
      ) {
        this._socket?.end();
      }
    });

    setCloseTimer(this);
  }

  /** Pause the underlying socket. */
  public pause(): void {
    if (
      this.readyState === WebSocket.CONNECTING ||
      this.readyState === WebSocket.CLOSED
    ) {
      return;
    }

    this._paused = true;
    this._socket?.pause();
  }

  /** Send a ping. */
  public ping(data?: unknown, mask?: boolean, cb?: ISendCb): void {
    if (this.readyState === WebSocket.CONNECTING) {
      throw new Error("WebSocket is not open: readyState 0 (CONNECTING)");
    }

    let actualData: unknown = data;
    let actualMask = mask;
    let actualCb = cb;

    if (typeof actualData === "function") {
      actualCb = actualData as ISendCb;
      actualData = undefined;
      actualMask = undefined;
    } else if (typeof actualMask === "function") {
      actualCb = actualMask;
      actualMask = undefined;
    }

    if (typeof actualData === "number") {
      actualData = String(actualData);
    }

    if (this.readyState !== WebSocket.OPEN) {
      sendAfterClose(this, actualData, actualCb);
      return;
    }

    if (typeof actualMask === "undefined") {
      actualMask = !this._isServer;
    }
    this._sender!.ping(actualData ?? EMPTY_BUFFER, actualMask, actualCb);
  }

  /** Send a pong. */
  public pong(data?: unknown, mask?: boolean, cb?: ISendCb): void {
    if (this.readyState === WebSocket.CONNECTING) {
      throw new Error("WebSocket is not open: readyState 0 (CONNECTING)");
    }

    let actualData: unknown = data;
    let actualMask = mask;
    let actualCb = cb;

    if (typeof actualData === "function") {
      actualCb = actualData as ISendCb;
      actualData = undefined;
      actualMask = undefined;
    } else if (typeof actualMask === "function") {
      actualCb = actualMask;
      actualMask = undefined;
    }

    if (typeof actualData === "number") {
      actualData = String(actualData);
    }

    if (this.readyState !== WebSocket.OPEN) {
      sendAfterClose(this, actualData, actualCb);
      return;
    }

    if (typeof actualMask === "undefined") {
      actualMask = !this._isServer;
    }
    this._sender!.pong(actualData ?? EMPTY_BUFFER, actualMask, actualCb);
  }

  /** Resume the underlying socket. */
  public resume(): void {
    if (
      this.readyState === WebSocket.CONNECTING ||
      this.readyState === WebSocket.CLOSED
    ) {
      return;
    }

    this._paused = false;
    if (
      !(
        this._receiver as unknown as {
          _writableState: { needDrain: boolean };
        }
      )._writableState.needDrain
    ) {
      this._socket?.resume();
    }
  }

  /** Send a data message. */
  public send(
    data: unknown,
    options?: IWebSocketSendOptions | ISendCb,
    cb?: ISendCb,
  ): void {
    if (this.readyState === WebSocket.CONNECTING) {
      throw new Error("WebSocket is not open: readyState 0 (CONNECTING)");
    }

    let actualOptions: IWebSocketSendOptions = {};
    let actualCb = cb;
    let actualData: unknown = data;

    if (typeof options === "function") {
      actualCb = options;
    } else if (typeof options === "object" && options !== null) {
      actualOptions = options;
    }

    if (typeof actualData === "number") {
      actualData = String(actualData);
    }

    if (this.readyState !== WebSocket.OPEN) {
      sendAfterClose(this, actualData, actualCb);
      return;
    }

    const opts: IWebSocketSendOptions = {
      binary: typeof actualData !== "string",
      mask: !this._isServer,
      compress: true,
      fin: true,
      ...actualOptions,
    };

    if (
      typeof this._extensions[PerMessageDeflate.extensionName] === "undefined"
    ) {
      opts.compress = false;
    }

    this._sender!.send(actualData ?? EMPTY_BUFFER, opts, actualCb);
  }

  /** Forcibly close the connection. */
  public terminate(): void {
    if (this.readyState === WebSocket.CLOSED) {
      return;
    }
    if (this.readyState === WebSocket.CONNECTING) {
      const msg = "WebSocket was closed before the connection was established";
      abortHandshake(this, this._req!, msg);
      return;
    }

    if (this._socket !== null) {
      this._readyState = WebSocket.CLOSING;
      this._socket.destroy();
    }
  }

  // EventTarget mixin — assigned onto the prototype below the class body.
  // `declare` keeps TS from emitting an own field that would shadow the
  // prototype method at runtime.
  declare public addEventListener: typeof EventTarget.addEventListener;
  declare public removeEventListener: typeof EventTarget.removeEventListener;
}

// Make the enumerable instance accessor properties match the upstream
// introspection behavior (`for...in`, `JSON.stringify` keys, …).
for (const property of [
  "binaryType",
  "bufferedAmount",
  "extensions",
  "isPaused",
  "protocol",
  "readyState",
  "url",
] as const) {
  Object.defineProperty(WebSocket.prototype, property, { enumerable: true });
}

// `on*` attribute-style handlers per the HTML spec.
// https://html.spec.whatwg.org/multipage/comms.html#the-websocket-interface
for (const method of ["open", "error", "close", "message"] as const) {
  Object.defineProperty(WebSocket.prototype, `on${method}`, {
    enumerable: true,
    get(this: WebSocket): unknown {
      for (const listener of this.listeners(method) as {
        [kForOnEventAttribute]?: boolean;
        [kListener]?: unknown;
      }[]) {
        if (listener[kForOnEventAttribute] === true) {
          return listener[kListener] ?? null;
        }
      }
      return null;
    },
    set(this: WebSocket, handler: unknown): void {
      for (const listener of this.listeners(method) as {
        [kForOnEventAttribute]?: boolean;
      }[]) {
        if (listener[kForOnEventAttribute] === true) {
          this.removeListener(
            method,
            listener as unknown as (...args: unknown[]) => void,
          );
          break;
        }
      }

      if (typeof handler !== "function") {
        return;
      }

      this.addEventListener(method, handler as (event: unknown) => void, {
        [kForOnEventAttribute]: true,
      });
    },
  });
}

WebSocket.prototype.addEventListener = EventTarget.addEventListener;
WebSocket.prototype.removeEventListener = EventTarget.removeEventListener;

function initAsClient(
  websocket: WebSocket,
  address: string | URL,
  protocols: string[],
  options: IWebSocketOptions | undefined,
): void {
  // The opts object accumulates user-provided options plus the connection
  // parameters we'll populate below. Its shape is large and freely mutated
  // (e.g. `opts.headers["Sec-WebSocket-*"] = …`), so we keep it as `any`
  // inside this function rather than fighting Node's overlapping `http`
  // / `tls` / `net` option types.
  const opts: any = {
    allowSynchronousEvents: true,
    autoPong: true,
    closeTimeout: CLOSE_TIMEOUT,
    protocolVersion: protocolVersions[1],
    maxBufferedChunks: 1024 * 1024,
    maxFragments: 128 * 1024,
    maxPayload: 100 * 1024 * 1024,
    skipUTF8Validation: false,
    perMessageDeflate: true,
    followRedirects: false,
    maxRedirects: 10,
    ...options,
    socketPath: undefined,
    hostname: undefined,
    protocol: undefined,
    timeout: undefined,
    method: "GET",
    host: undefined,
    path: undefined,
    port: undefined,
  };

  websocket._autoPong = opts.autoPong;
  websocket._closeTimeout = opts.closeTimeout;

  if (!(protocolVersions as readonly number[]).includes(opts.protocolVersion)) {
    throw new RangeError(
      `Unsupported protocol version: ${opts.protocolVersion} ` +
        `(supported versions: ${protocolVersions.join(", ")})`,
    );
  }

  let parsedUrl: URL;
  if (address instanceof URL) {
    parsedUrl = address;
  } else {
    try {
      parsedUrl = new URL(address);
    } catch {
      throw new SyntaxError(`Invalid URL: ${address as string}`);
    }
  }

  if (parsedUrl.protocol === "http:") {
    parsedUrl.protocol = "ws:";
  } else if (parsedUrl.protocol === "https:") {
    parsedUrl.protocol = "wss:";
  }

  websocket._url = parsedUrl.href;

  const isSecure = parsedUrl.protocol === "wss:";
  const isIpcUrl = parsedUrl.protocol === "ws+unix:";
  let invalidUrlMessage: string | undefined;

  if (parsedUrl.protocol !== "ws:" && !isSecure && !isIpcUrl) {
    invalidUrlMessage =
      'The URL\'s protocol must be one of "ws:", "wss:", ' +
      '"http:", "https:", or "ws+unix:"';
  } else if (isIpcUrl && parsedUrl.pathname.length === 0) {
    invalidUrlMessage = "The URL's pathname is empty";
  } else if (parsedUrl.hash.length > 0) {
    invalidUrlMessage = "The URL contains a fragment identifier";
  }

  if (typeof invalidUrlMessage !== "undefined") {
    const err = new SyntaxError(invalidUrlMessage);
    if (websocket._redirects === 0) {
      throw err;
    }
    emitErrorAndClose(websocket, err);
    return;
  }

  const defaultPort = isSecure ? 443 : 80;
  const key = randomBytes(16).toString("base64");
  const request = isSecure ? https.request : http.request;
  const protocolSet = new Set<string>();
  let perMessageDeflate: PerMessageDeflate | undefined;

  opts.createConnection ??= isSecure ? tlsConnect : netConnect;
  opts.defaultPort ??= defaultPort;
  opts.port = parsedUrl.port.length > 0 ? Number(parsedUrl.port) : defaultPort;
  opts.host = parsedUrl.hostname.startsWith("[")
    ? parsedUrl.hostname.slice(1, -1)
    : parsedUrl.hostname;
  opts.headers = {
    ...(opts.headers as OutgoingHttpHeaders | undefined),
    "Sec-WebSocket-Version": opts.protocolVersion,
    "Sec-WebSocket-Key": key,
    Connection: "Upgrade",
    Upgrade: "websocket",
  };
  opts.path = parsedUrl.pathname + parsedUrl.search;
  opts.timeout = opts.handshakeTimeout;

  if (opts.perMessageDeflate !== false) {
    perMessageDeflate = new PerMessageDeflate({
      ...(typeof opts.perMessageDeflate === "object"
        ? opts.perMessageDeflate
        : {}),
      isServer: false,
      maxPayload: opts.maxPayload,
    });
    opts.headers["Sec-WebSocket-Extensions"] = format({
      [PerMessageDeflate.extensionName]: perMessageDeflate.offer(),
    });
  }
  if (protocols.length > 0) {
    for (const protocol of protocols) {
      if (
        typeof protocol !== "string" ||
        !subprotocolRegex.test(protocol) ||
        protocolSet.has(protocol)
      ) {
        throw new SyntaxError(
          "An invalid or duplicated subprotocol was specified",
        );
      }
      protocolSet.add(protocol);
    }
    opts.headers["Sec-WebSocket-Protocol"] = protocols.join(",");
  }
  if (typeof opts.origin === "string") {
    if (opts.protocolVersion < 13) {
      opts.headers["Sec-WebSocket-Origin"] = opts.origin;
    } else {
      opts.headers.Origin = opts.origin;
    }
  }
  if (parsedUrl.username.length > 0 || parsedUrl.password.length > 0) {
    opts.auth = `${parsedUrl.username}:${parsedUrl.password}`;
  }

  if (isIpcUrl) {
    const parts = (opts.path as string).split(":");
    opts.socketPath = parts[0];
    opts.path = parts[1];
  }

  let req: IRequestAbortable | null;
  let opts2 = options;

  if (opts.followRedirects === true) {
    if (websocket._redirects === 0) {
      websocket._originalIpc = isIpcUrl;
      websocket._originalSecure = isSecure;
      websocket._originalHostOrSocketPath = isIpcUrl
        ? opts.socketPath
        : parsedUrl.host;

      const headers = options?.headers;
      opts2 = { ...options, headers: {} };

      if (typeof headers === "object" && headers !== null) {
        for (const [headerKey, value] of Object.entries(headers)) {
          (opts2.headers as Record<string, unknown>)[headerKey.toLowerCase()] =
            value;
        }
      }
    } else if (websocket.listenerCount("redirect") === 0) {
      const isSameHost = isIpcUrl
        ? websocket._originalIpc
          ? opts.socketPath === websocket._originalHostOrSocketPath
          : false
        : websocket._originalIpc
          ? false
          : parsedUrl.host === websocket._originalHostOrSocketPath;

      if (!isSameHost || (websocket._originalSecure && !isSecure)) {
        // Match curl 7.77.0: drop these headers when following a redirect
        // to a different host or downgrading from https.
        delete opts.headers.authorization;
        delete opts.headers.cookie;
        if (!isSameHost) {
          delete opts.headers.host;
        }
        opts.auth = undefined;
      }
    }

    // First `Authorization` header wins (curl 7.77.0 behavior).
    if (
      typeof opts.auth === "string" &&
      typeof (opts2!.headers as Record<string, unknown> | undefined)?.[
        "authorization"
      ] === "undefined"
    ) {
      (opts2!.headers as Record<string, unknown>).authorization =
        "Basic " + Buffer.from(opts.auth).toString("base64");
    }

    req = websocket._req = request(opts) as IRequestAbortable;

    if (websocket._redirects > 0) {
      websocket.emit("redirect", websocket.url, req);
    }
  } else {
    req = websocket._req = request(opts) as IRequestAbortable;
  }

  if (typeof opts.timeout === "number" && opts.timeout > 0) {
    req.on("timeout", () => {
      abortHandshake(websocket, req!, "Opening handshake has timed out");
    });
  }

  req.on("error", (err: Error) => {
    if (req === null || req[kAborted] === true) {
      return;
    }
    req = websocket._req = null;
    emitErrorAndClose(websocket, err);
  });

  req.on("response", (res: IncomingMessage) => {
    const location = res.headers.location;
    const statusCode = res.statusCode ?? 0;

    if (
      typeof location === "string" &&
      opts.followRedirects === true &&
      statusCode >= 300 &&
      statusCode < 400
    ) {
      websocket._redirects += 1;
      if (websocket._redirects > opts.maxRedirects) {
        abortHandshake(websocket, req!, "Maximum redirects exceeded");
        return;
      }

      // Use `req.abort()` rather than `destroy()` to match upstream
      // behavior: only `abort()` causes `kAborted` to be set on the
      // request (the `error` listener checks for that).
      req!.abort();

      let addr: URL;
      try {
        addr = new URL(location, address);
      } catch {
        emitErrorAndClose(
          websocket,
          new SyntaxError(`Invalid URL: ${location}`),
        );
        return;
      }

      initAsClient(websocket, addr, protocols, opts2);
    } else if (!websocket.emit("unexpected-response", req, res)) {
      abortHandshake(
        websocket,
        req!,
        `Unexpected server response: ${statusCode}`,
      );
    }
  });

  req.on("upgrade", (res: IncomingMessage, socket: Duplex, head: Buffer) => {
    websocket.emit("upgrade", res);

    // The user may have closed the connection from a `'upgrade'` listener.
    if (websocket.readyState !== WebSocket.CONNECTING) {
      return;
    }

    req = websocket._req = null;

    const upgrade = res.headers.upgrade;
    if (typeof upgrade !== "string" || upgrade.toLowerCase() !== "websocket") {
      abortHandshake(websocket, socket, "Invalid Upgrade header");
      return;
    }

    const digest = createHash("sha1")
      .update(key + GUID)
      .digest("base64");

    if (res.headers["sec-websocket-accept"] !== digest) {
      abortHandshake(websocket, socket, "Invalid Sec-WebSocket-Accept header");
      return;
    }

    const serverProt = res.headers["sec-websocket-protocol"];
    let protError: string | undefined;

    if (typeof serverProt !== "undefined") {
      if (protocolSet.size === 0) {
        protError = "Server sent a subprotocol but none was requested";
      } else if (!protocolSet.has(serverProt)) {
        protError = "Server sent an invalid subprotocol";
      }
    } else if (protocolSet.size > 0) {
      protError = "Server sent no subprotocol";
    }

    if (typeof protError === "string") {
      abortHandshake(websocket, socket, protError);
      return;
    }

    if (typeof serverProt === "string") {
      websocket._protocol = serverProt;
    }

    const secWebSocketExtensions = res.headers["sec-websocket-extensions"];

    if (typeof secWebSocketExtensions === "string") {
      if (typeof perMessageDeflate === "undefined") {
        abortHandshake(
          websocket,
          socket,
          "Server sent a Sec-WebSocket-Extensions header but no extension was requested",
        );
        return;
      }

      let extensions: Record<string, IExtensionParams[]>;
      try {
        extensions = parse(secWebSocketExtensions);
      } catch {
        abortHandshake(
          websocket,
          socket,
          "Invalid Sec-WebSocket-Extensions header",
        );
        return;
      }

      const extensionNames = Object.keys(extensions);
      if (
        extensionNames.length !== 1 ||
        extensionNames[0] !== PerMessageDeflate.extensionName
      ) {
        abortHandshake(
          websocket,
          socket,
          "Server indicated an extension that was not requested",
        );
        return;
      }

      try {
        perMessageDeflate.accept(extensions[PerMessageDeflate.extensionName]);
      } catch {
        abortHandshake(
          websocket,
          socket,
          "Invalid Sec-WebSocket-Extensions header",
        );
        return;
      }

      websocket._extensions[PerMessageDeflate.extensionName] =
        perMessageDeflate;
    }

    websocket.setSocket(socket, head, {
      allowSynchronousEvents: opts.allowSynchronousEvents,
      generateMask: opts.generateMask,
      maxBufferedChunks: opts.maxBufferedChunks,
      maxFragments: opts.maxFragments,
      maxPayload: opts.maxPayload,
      skipUTF8Validation: opts.skipUTF8Validation,
    });
  });

  if (typeof opts.finishRequest === "function") {
    opts.finishRequest(req, websocket);
  } else {
    req.end();
  }
}

function emitErrorAndClose(websocket: WebSocket, err: Error): void {
  websocket._readyState = WebSocket.CLOSING;
  // Practically useless assignment kept for consistency with upstream.
  websocket._errorEmitted = true;
  websocket.emit("error", err);
  websocket.emitClose();
}

interface IConnectOpts {
  socketPath?: string | undefined;
  path?: string | undefined;
  host?: string | undefined;
  port?: number | undefined;
  servername?: string | undefined;
  [key: string]: unknown;
}

function netConnect(options: IConnectOpts): net.Socket {
  options.path = options.socketPath;
  return net.connect(options as net.NetConnectOpts);
}

function tlsConnect(options: IConnectOpts): tls.TLSSocket {
  options.path = undefined;

  if (
    typeof options.servername !== "string" ||
    options.servername.length === 0
  ) {
    options.servername =
      typeof options.host === "string" && net.isIP(options.host) !== 0
        ? ""
        : options.host;
  }

  return tls.connect(options as tls.ConnectionOptions);
}

function abortHandshake(
  websocket: WebSocket,
  stream: http.ClientRequest | Duplex,
  message: string,
): void {
  websocket._readyState = WebSocket.CLOSING;

  const err = new Error(message);
  Error.captureStackTrace(err, abortHandshake);

  const asRequest = stream as IRequestAbortable & {
    socket?: net.Socket;
    setHeader?: unknown;
  };

  if (typeof asRequest.setHeader === "function") {
    asRequest[kAborted] = true;
    asRequest.abort();

    if (
      typeof asRequest.socket !== "undefined" &&
      asRequest.socket !== null &&
      !asRequest.socket.destroyed
    ) {
      // On Node.js >= 14.3.0 `request.abort()` does not destroy the socket
      // when called after request completion. See
      // https://github.com/websockets/ws/issues/1869.
      asRequest.socket.destroy();
    }

    process.nextTick(emitErrorAndClose, websocket, err);
  } else {
    const duplexStream = stream as Duplex;
    duplexStream.destroy(err);
    duplexStream.once("error", websocket.emit.bind(websocket, "error"));
    duplexStream.once("close", websocket.emitClose.bind(websocket));
  }
}

function sendAfterClose(
  websocket: WebSocket,
  data: unknown,
  cb: ISendCb | undefined,
): void {
  if (typeof data !== "undefined" && data !== null) {
    const length = isBlob(data)
      ? data.size
      : toBuffer(data as Parameters<typeof toBuffer>[0]).length;

    // `_bufferedAmount` is only relevant before `setSocket()` runs (i.e.
    // when the client handshake fails). After that we track via `_sender`.
    if (websocket._socket !== null && websocket._sender !== null) {
      websocket._sender._bufferedBytes += length;
    } else {
      websocket._bufferedAmount += length;
    }
  }

  if (typeof cb === "function") {
    const err = new Error(
      `WebSocket is not open: readyState ${websocket.readyState} ` +
        `(${readyStates[websocket.readyState]})`,
    );
    process.nextTick(cb, err);
  }
}

function receiverOnConclude(
  this: Receiver,
  code: number,
  reason: Buffer,
): void {
  const websocket = this[kWebSocket] as WebSocket;

  websocket._closeFrameReceived = true;
  websocket._closeMessage = reason;
  websocket._closeCode = code;

  if (
    typeof (websocket._socket as unknown as { [kWebSocket]?: WebSocket })[
      kWebSocket
    ] === "undefined"
  ) {
    return;
  }

  websocket._socket!.removeListener("data", socketOnData);
  process.nextTick(resume, websocket._socket!);

  if (code === 1005) {
    websocket.close();
  } else {
    websocket.close(code, reason);
  }
}

function receiverOnDrain(this: Receiver): void {
  const websocket = this[kWebSocket] as WebSocket;
  if (!websocket.isPaused) {
    websocket._socket?.resume();
  }
}

function receiverOnError(
  this: Receiver,
  err: Error & { [kStatusCode]?: number },
): void {
  const websocket = this[kWebSocket] as WebSocket;

  if (
    typeof (websocket._socket as unknown as { [kWebSocket]?: WebSocket })[
      kWebSocket
    ] !== "undefined"
  ) {
    websocket._socket!.removeListener("data", socketOnData);
    process.nextTick(resume, websocket._socket!);
    websocket.close(err[kStatusCode]);
  }

  if (!websocket._errorEmitted) {
    websocket._errorEmitted = true;
    websocket.emit("error", err);
  }
}

function receiverOnFinish(this: Receiver): void {
  (this[kWebSocket] as WebSocket).emitClose();
}

function receiverOnMessage(
  this: Receiver,
  data: unknown,
  isBinary: boolean,
): void {
  (this[kWebSocket] as WebSocket).emit("message", data, isBinary);
}

function receiverOnPing(this: Receiver, data: Buffer): void {
  const websocket = this[kWebSocket] as WebSocket;
  if (websocket._autoPong) {
    websocket.pong(data, !this._isServer, NOOP);
  }
  websocket.emit("ping", data);
}

function receiverOnPong(this: Receiver, data: Buffer): void {
  (this[kWebSocket] as WebSocket).emit("pong", data);
}

function resume(stream: Readable): void {
  stream.resume();
}

function senderOnError(this: Sender, err: Error): void {
  const websocket = this[kWebSocket] as WebSocket;

  if (websocket.readyState === WebSocket.CLOSED) {
    return;
  }
  if (websocket.readyState === WebSocket.OPEN) {
    websocket._readyState = WebSocket.CLOSING;
    setCloseTimer(websocket);
  }

  // `socket.end()` over `socket.destroy()` lets the peer finish sending its
  // queued data. CLOSING means the close timer is already running or not
  // needed.
  this._socket.end();

  if (!websocket._errorEmitted) {
    websocket._errorEmitted = true;
    websocket.emit("error", err);
  }
}

function setCloseTimer(websocket: WebSocket): void {
  websocket._closeTimer = setTimeout(
    websocket._socket!.destroy.bind(websocket._socket),
    websocket._closeTimeout,
  );
}

function socketOnClose(this: Duplex): void {
  const socket = this as unknown as {
    [kWebSocket]: WebSocket | undefined;
    _readableState: { endEmitted: boolean; length: number };
    read(n: number): Buffer;
  };
  const websocket = socket[kWebSocket];
  if (typeof websocket === "undefined") {
    return;
  }

  this.removeListener("close", socketOnClose);
  this.removeListener("data", socketOnData);
  this.removeListener("end", socketOnEnd);

  websocket._readyState = WebSocket.CLOSING;

  // The close frame may not have arrived (e.g. socket destroyed on error).
  // Flush any remaining buffered bytes into the receiver before closing it.
  if (
    !socket._readableState.endEmitted &&
    !websocket._closeFrameReceived &&
    !(
      websocket._receiver as unknown as {
        _writableState: { errorEmitted: boolean };
      }
    )._writableState.errorEmitted &&
    socket._readableState.length !== 0
  ) {
    const chunk = socket.read(socket._readableState.length);
    websocket._receiver!.write(chunk);
  }

  websocket._receiver!.end();

  socket[kWebSocket] = undefined;

  if (websocket._closeTimer !== null) {
    clearTimeout(websocket._closeTimer);
  }

  const receiverWritableState = (
    websocket._receiver as unknown as {
      _writableState: { finished: boolean; errorEmitted: boolean };
    }
  )._writableState;
  if (receiverWritableState.finished || receiverWritableState.errorEmitted) {
    websocket.emitClose();
  } else {
    websocket._receiver!.on("error", receiverOnFinish);
    websocket._receiver!.on("finish", receiverOnFinish);
  }
}

function socketOnData(this: Duplex, chunk: Buffer): void {
  const websocket = (this as unknown as { [kWebSocket]?: WebSocket })[
    kWebSocket
  ];
  if (!websocket?._receiver?.write(chunk)) {
    this.pause();
  }
}

function socketOnEnd(this: Duplex): void {
  const websocket = (this as unknown as { [kWebSocket]?: WebSocket })[
    kWebSocket
  ];
  if (typeof websocket === "undefined") {
    return;
  }
  websocket._readyState = WebSocket.CLOSING;
  websocket._receiver?.end();
  this.end();
}

function socketOnError(this: Duplex): void {
  const websocket = (this as unknown as { [kWebSocket]?: WebSocket })[
    kWebSocket
  ];

  this.removeListener("error", socketOnError);
  this.on("error", NOOP);

  if (typeof websocket !== "undefined") {
    websocket._readyState = WebSocket.CLOSING;
    this.destroy();
  }
}
