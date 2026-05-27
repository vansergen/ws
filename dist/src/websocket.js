/* eslint-disable @typescript-eslint/no-non-null-assertion, no-underscore-dangle, @typescript-eslint/no-explicit-any, @typescript-eslint/no-unsafe-assignment, @typescript-eslint/no-unsafe-member-access, @typescript-eslint/no-unsafe-argument, @typescript-eslint/no-unsafe-call, @typescript-eslint/no-use-before-define, no-undefined, @typescript-eslint/strict-boolean-expressions, @typescript-eslint/no-unnecessary-condition, @typescript-eslint/unbound-method, no-multi-assign, prefer-template, @typescript-eslint/dot-notation, @typescript-eslint/method-signature-style, prefer-destructuring, @typescript-eslint/no-unnecessary-type-assertion, no-negated-condition, init-declarations */
import { createHash, randomBytes } from "node:crypto";
import { EventEmitter } from "node:events";
import * as http from "node:http";
import * as https from "node:https";
import * as net from "node:net";
import * as tls from "node:tls";
import { URL } from "node:url";
import { toBuffer } from "./buffer-util.js";
import {
  BINARY_TYPES,
  CLOSE_TIMEOUT,
  EMPTY_BUFFER,
  GUID,
  kForOnEventAttribute,
  kListener,
  kStatusCode,
  kWebSocket,
  NOOP,
} from "./constants.js";
import { EventTarget } from "./event-target.js";
import { format, parse } from "./extension.js";
import { PerMessageDeflate } from "./permessage-deflate.js";
import { Receiver } from "./receiver.js";
import { Sender } from "./sender.js";
import { isBlob } from "./validation.js";
const kAborted = Symbol("kAborted");
const protocolVersions = [8, 13];
const readyStates = ["CONNECTING", "OPEN", "CLOSING", "CLOSED"];
const subprotocolRegex = /^[!#$%&'*+\-.0-9A-Z^_`|a-z~]+$/u;
const CONNECTING = 0;
const OPEN = 1;
const CLOSING = 2;
const CLOSED = 3;
/** RFC 6455 WebSocket client. */
export class WebSocket extends EventEmitter {
  static CONNECTING = CONNECTING;
  static OPEN = OPEN;
  static CLOSING = CLOSING;
  static CLOSED = CLOSED;
  CONNECTING = CONNECTING;
  OPEN = OPEN;
  CLOSING = CLOSING;
  CLOSED = CLOSED;
  _binaryType;
  _closeCode;
  _closeFrameReceived;
  _closeFrameSent;
  _closeMessage;
  _closeTimer;
  _closeTimeout;
  _errorEmitted;
  _extensions;
  _paused;
  _protocol;
  _readyState;
  _receiver;
  _sender;
  _socket;
  _autoPong;
  _isServer;
  _bufferedAmount;
  _redirects;
  _url;
  _req;
  _originalIpc;
  _originalSecure;
  _originalHostOrSocketPath;
  constructor(address, protocols, options) {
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
      let protocolList;
      let opts = options;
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
  get binaryType() {
    return this._binaryType;
  }
  set binaryType(type) {
    if (!BINARY_TYPES.includes(type)) {
      return;
    }
    this._binaryType = type;
    if (this._receiver !== null) {
      this._receiver._binaryType = type;
    }
  }
  get bufferedAmount() {
    if (this._socket === null) {
      return this._bufferedAmount;
    }
    return (
      this._socket._writableState.length + (this._sender?._bufferedBytes ?? 0)
    );
  }
  get extensions() {
    return Object.keys(this._extensions).join();
  }
  get isPaused() {
    return this._paused;
  }
  get protocol() {
    return this._protocol;
  }
  get readyState() {
    return this._readyState;
  }
  get url() {
    return this._url;
  }
  /** Wire up the negotiated socket and start parsing frames. */
  setSocket(socket, head, options) {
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
    socket[kWebSocket] = this;
    receiver.on("conclude", receiverOnConclude);
    receiver.on("drain", receiverOnDrain);
    receiver.on("error", receiverOnError);
    receiver.on("message", receiverOnMessage);
    receiver.on("ping", receiverOnPing);
    receiver.on("pong", receiverOnPong);
    sender.onerror = senderOnError;
    const socketWithSettings = socket;
    if (typeof socketWithSettings.setTimeout === "function") {
      socketWithSettings.setTimeout(0);
    }
    if (typeof socketWithSettings.setNoDelay === "function") {
      socketWithSettings.setNoDelay();
    }
    if (head.length > 0) {
      socket.unshift(head);
    }
    socket.on("close", socketOnClose);
    socket.on("data", socketOnData);
    socket.on("end", socketOnEnd);
    socket.on("error", socketOnError);
    this._readyState = WebSocket.OPEN;
    this.emit("open");
  }
  /** Emit the `'close'` event. */
  emitClose() {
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
  close(code, data) {
    if (this.readyState === WebSocket.CLOSED) {
      return;
    }
    if (this.readyState === WebSocket.CONNECTING) {
      const msg = "WebSocket was closed before the connection was established";
      abortHandshake(this, this._req, msg);
      return;
    }
    if (this.readyState === WebSocket.CLOSING) {
      if (
        this._closeFrameSent &&
        (this._closeFrameReceived || this._receiver._writableState.errorEmitted)
      ) {
        this._socket?.end();
      }
      return;
    }
    this._readyState = WebSocket.CLOSING;
    this._sender.close(code, data, !this._isServer, (err) => {
      // The error is reported by the socket's `'error'` listener; we only
      // care here about whether the close frame went out.
      if (err) {
        return;
      }
      this._closeFrameSent = true;
      if (
        this._closeFrameReceived ||
        this._receiver._writableState.errorEmitted
      ) {
        this._socket?.end();
      }
    });
    setCloseTimer(this);
  }
  /** Pause the underlying socket. */
  pause() {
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
  ping(data, mask, cb) {
    if (this.readyState === WebSocket.CONNECTING) {
      throw new Error("WebSocket is not open: readyState 0 (CONNECTING)");
    }
    let actualData = data;
    let actualMask = mask;
    let actualCb = cb;
    if (typeof actualData === "function") {
      actualCb = actualData;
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
    this._sender.ping(actualData ?? EMPTY_BUFFER, actualMask, actualCb);
  }
  /** Send a pong. */
  pong(data, mask, cb) {
    if (this.readyState === WebSocket.CONNECTING) {
      throw new Error("WebSocket is not open: readyState 0 (CONNECTING)");
    }
    let actualData = data;
    let actualMask = mask;
    let actualCb = cb;
    if (typeof actualData === "function") {
      actualCb = actualData;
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
    this._sender.pong(actualData ?? EMPTY_BUFFER, actualMask, actualCb);
  }
  /** Resume the underlying socket. */
  resume() {
    if (
      this.readyState === WebSocket.CONNECTING ||
      this.readyState === WebSocket.CLOSED
    ) {
      return;
    }
    this._paused = false;
    if (!this._receiver._writableState.needDrain) {
      this._socket?.resume();
    }
  }
  /** Send a data message. */
  send(data, options, cb) {
    if (this.readyState === WebSocket.CONNECTING) {
      throw new Error("WebSocket is not open: readyState 0 (CONNECTING)");
    }
    let actualOptions = {};
    let actualCb = cb;
    let actualData = data;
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
    const opts = {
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
    this._sender.send(actualData ?? EMPTY_BUFFER, opts, actualCb);
  }
  /** Forcibly close the connection. */
  terminate() {
    if (this.readyState === WebSocket.CLOSED) {
      return;
    }
    if (this.readyState === WebSocket.CONNECTING) {
      const msg = "WebSocket was closed before the connection was established";
      abortHandshake(this, this._req, msg);
      return;
    }
    if (this._socket !== null) {
      this._readyState = WebSocket.CLOSING;
      this._socket.destroy();
    }
  }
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
]) {
  Object.defineProperty(WebSocket.prototype, property, { enumerable: true });
}
// `on*` attribute-style handlers per the HTML spec.
// https://html.spec.whatwg.org/multipage/comms.html#the-websocket-interface
for (const method of ["open", "error", "close", "message"]) {
  Object.defineProperty(WebSocket.prototype, `on${method}`, {
    enumerable: true,
    get() {
      for (const listener of this.listeners(method)) {
        if (listener[kForOnEventAttribute] === true) {
          return listener[kListener] ?? null;
        }
      }
      return null;
    },
    set(handler) {
      for (const listener of this.listeners(method)) {
        if (listener[kForOnEventAttribute] === true) {
          this.removeListener(method, listener);
          break;
        }
      }
      if (typeof handler !== "function") {
        return;
      }
      this.addEventListener(method, handler, {
        [kForOnEventAttribute]: true,
      });
    },
  });
}
WebSocket.prototype.addEventListener = EventTarget.addEventListener;
WebSocket.prototype.removeEventListener = EventTarget.removeEventListener;
function initAsClient(websocket, address, protocols, options) {
  // The opts object accumulates user-provided options plus the connection
  // parameters we'll populate below. Its shape is large and freely mutated
  // (e.g. `opts.headers["Sec-WebSocket-*"] = …`), so we keep it as `any`
  // inside this function rather than fighting Node's overlapping `http`
  // / `tls` / `net` option types.
  const opts = {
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
  if (!protocolVersions.includes(opts.protocolVersion)) {
    throw new RangeError(
      `Unsupported protocol version: ${opts.protocolVersion} ` +
        `(supported versions: ${protocolVersions.join(", ")})`,
    );
  }
  let parsedUrl;
  if (address instanceof URL) {
    parsedUrl = address;
  } else {
    try {
      parsedUrl = new URL(address);
    } catch {
      throw new SyntaxError(`Invalid URL: ${address}`);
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
  let invalidUrlMessage;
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
  const protocolSet = new Set();
  let perMessageDeflate;
  opts.createConnection ??= isSecure ? tlsConnect : netConnect;
  opts.defaultPort ??= defaultPort;
  opts.port = parsedUrl.port.length > 0 ? Number(parsedUrl.port) : defaultPort;
  opts.host = parsedUrl.hostname.startsWith("[")
    ? parsedUrl.hostname.slice(1, -1)
    : parsedUrl.hostname;
  opts.headers = {
    ...opts.headers,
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
    const parts = opts.path.split(":");
    opts.socketPath = parts[0];
    opts.path = parts[1];
  }
  let req;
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
          opts2.headers[headerKey.toLowerCase()] = value;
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
      typeof opts2.headers?.["authorization"] === "undefined"
    ) {
      opts2.headers.authorization =
        "Basic " + Buffer.from(opts.auth).toString("base64");
    }
    req = websocket._req = request(opts);
    if (websocket._redirects > 0) {
      websocket.emit("redirect", websocket.url, req);
    }
  } else {
    req = websocket._req = request(opts);
  }
  if (typeof opts.timeout === "number" && opts.timeout > 0) {
    req.on("timeout", () => {
      abortHandshake(websocket, req, "Opening handshake has timed out");
    });
  }
  req.on("error", (err) => {
    if (req === null || req[kAborted] === true) {
      return;
    }
    req = websocket._req = null;
    emitErrorAndClose(websocket, err);
  });
  req.on("response", (res) => {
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
        abortHandshake(websocket, req, "Maximum redirects exceeded");
        return;
      }
      // Use `req.abort()` rather than `destroy()` to match upstream
      // behavior: only `abort()` causes `kAborted` to be set on the
      // request (the `error` listener checks for that).
      req.abort();
      let addr;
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
        req,
        `Unexpected server response: ${statusCode}`,
      );
    }
  });
  req.on("upgrade", (res, socket, head) => {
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
    let protError;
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
      let extensions;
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
function emitErrorAndClose(websocket, err) {
  websocket._readyState = WebSocket.CLOSING;
  // Practically useless assignment kept for consistency with upstream.
  websocket._errorEmitted = true;
  websocket.emit("error", err);
  websocket.emitClose();
}
function netConnect(options) {
  options.path = options.socketPath;
  return net.connect(options);
}
function tlsConnect(options) {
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
  return tls.connect(options);
}
function abortHandshake(websocket, stream, message) {
  websocket._readyState = WebSocket.CLOSING;
  const err = new Error(message);
  Error.captureStackTrace(err, abortHandshake);
  const asRequest = stream;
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
    const duplexStream = stream;
    duplexStream.destroy(err);
    duplexStream.once("error", websocket.emit.bind(websocket, "error"));
    duplexStream.once("close", websocket.emitClose.bind(websocket));
  }
}
function sendAfterClose(websocket, data, cb) {
  if (typeof data !== "undefined" && data !== null) {
    const length = isBlob(data) ? data.size : toBuffer(data).length;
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
function receiverOnConclude(code, reason) {
  const websocket = this[kWebSocket];
  websocket._closeFrameReceived = true;
  websocket._closeMessage = reason;
  websocket._closeCode = code;
  if (typeof websocket._socket[kWebSocket] === "undefined") {
    return;
  }
  websocket._socket.removeListener("data", socketOnData);
  process.nextTick(resume, websocket._socket);
  if (code === 1005) {
    websocket.close();
  } else {
    websocket.close(code, reason);
  }
}
function receiverOnDrain() {
  const websocket = this[kWebSocket];
  if (!websocket.isPaused) {
    websocket._socket?.resume();
  }
}
function receiverOnError(err) {
  const websocket = this[kWebSocket];
  if (typeof websocket._socket[kWebSocket] !== "undefined") {
    websocket._socket.removeListener("data", socketOnData);
    process.nextTick(resume, websocket._socket);
    websocket.close(err[kStatusCode]);
  }
  if (!websocket._errorEmitted) {
    websocket._errorEmitted = true;
    websocket.emit("error", err);
  }
}
function receiverOnFinish() {
  this[kWebSocket].emitClose();
}
function receiverOnMessage(data, isBinary) {
  this[kWebSocket].emit("message", data, isBinary);
}
function receiverOnPing(data) {
  const websocket = this[kWebSocket];
  if (websocket._autoPong) {
    websocket.pong(data, !this._isServer, NOOP);
  }
  websocket.emit("ping", data);
}
function receiverOnPong(data) {
  this[kWebSocket].emit("pong", data);
}
function resume(stream) {
  stream.resume();
}
function senderOnError(err) {
  const websocket = this[kWebSocket];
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
function setCloseTimer(websocket) {
  websocket._closeTimer = setTimeout(
    websocket._socket.destroy.bind(websocket._socket),
    websocket._closeTimeout,
  );
}
function socketOnClose() {
  const socket = this;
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
    !websocket._receiver._writableState.errorEmitted &&
    socket._readableState.length !== 0
  ) {
    const chunk = socket.read(socket._readableState.length);
    websocket._receiver.write(chunk);
  }
  websocket._receiver.end();
  socket[kWebSocket] = undefined;
  if (websocket._closeTimer !== null) {
    clearTimeout(websocket._closeTimer);
  }
  const receiverWritableState = websocket._receiver._writableState;
  if (receiverWritableState.finished || receiverWritableState.errorEmitted) {
    websocket.emitClose();
  } else {
    websocket._receiver.on("error", receiverOnFinish);
    websocket._receiver.on("finish", receiverOnFinish);
  }
}
function socketOnData(chunk) {
  const websocket = this[kWebSocket];
  if (!websocket?._receiver?.write(chunk)) {
    this.pause();
  }
}
function socketOnEnd() {
  const websocket = this[kWebSocket];
  if (typeof websocket === "undefined") {
    return;
  }
  websocket._readyState = WebSocket.CLOSING;
  websocket._receiver?.end();
  this.end();
}
function socketOnError() {
  const websocket = this[kWebSocket];
  this.removeListener("error", socketOnError);
  this.on("error", NOOP);
  if (typeof websocket !== "undefined") {
    websocket._readyState = WebSocket.CLOSING;
    this.destroy();
  }
}
