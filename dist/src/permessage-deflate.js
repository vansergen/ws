/* eslint-disable @typescript-eslint/no-non-null-assertion, no-underscore-dangle */
import {
  constants as zlibConstants,
  createDeflateRaw,
  createInflateRaw,
} from "node:zlib";
const { Z_DEFAULT_WINDOWBITS, Z_SYNC_FLUSH } = zlibConstants;
import { concat } from "./buffer-util.js";
import { kStatusCode } from "./constants.js";
import { Limiter } from "./limiter.js";
const FastBuffer = Buffer[Symbol.species];
const TRAILER = Buffer.from([0x00, 0x00, 0xff, 0xff]);
const kPerMessageDeflate = Symbol("permessage-deflate");
const kTotalLength = Symbol("total-length");
const kCallback = Symbol("callback");
const kBuffers = Symbol("buffers");
const kError = Symbol("error");
/**
 * Concurrency-limited zlib gate. Intentionally global: it's the global
 * thread pool we want to throttle. See
 * https://github.com/nodejs/node/issues/8871#issuecomment-250915913 and
 * https://github.com/websockets/ws/issues/1202.
 */
// eslint-disable-next-line init-declarations
let zlibLimiter;
function deflateOnData(chunk) {
  this[kBuffers].push(chunk);
  this[kTotalLength] += chunk.length;
}
function inflateOnData(chunk) {
  this[kTotalLength] += chunk.length;
  const owner = this[kPerMessageDeflate];
  if (
    typeof owner === "undefined" ||
    owner._maxPayload < 1 ||
    this[kTotalLength] <= owner._maxPayload
  ) {
    this[kBuffers].push(chunk);
    return;
  }
  const err = new RangeError("Max payload size exceeded");
  err.code = "WS_ERR_UNSUPPORTED_MESSAGE_LENGTH";
  err[kStatusCode] = 1009;
  this[kError] = err;
  this.removeListener("data", inflateOnData);
  // `zlib.reset()` rather than `close()` so the pending `flush()` callback
  // still fires on Node < 13.10.0.
  this.reset();
}
function inflateOnError(err) {
  // No need to call `close()` — the handle is closed automatically when an
  // error is emitted.
  const owner = this[kPerMessageDeflate];
  if (typeof owner !== "undefined") {
    owner._inflate = null;
  }
  const stashed = this[kError];
  const callback = this[kCallback];
  if (typeof stashed !== "undefined" && stashed !== null) {
    callback?.(stashed);
    return;
  }
  err[kStatusCode] = 1007;
  callback?.(err);
}
/**
 * `permessage-deflate` extension implementation (RFC 7692).
 *
 * https://datatracker.ietf.org/doc/html/rfc7692
 */
export class PerMessageDeflate {
  params;
  _options;
  _threshold;
  _maxPayload;
  _isServer;
  _deflate;
  _inflate;
  constructor(options) {
    this._options = options ?? {};
    this._threshold = this._options.threshold ?? 1024;
    this._maxPayload = Math.trunc(this._options.maxPayload ?? 0);
    this._isServer = this._options.isServer === true;
    this._deflate = null;
    this._inflate = null;
    this.params = null;
    if (typeof zlibLimiter === "undefined") {
      const concurrency = this._options.concurrencyLimit ?? 10;
      zlibLimiter = new Limiter(concurrency);
    }
  }
  /** RFC 7692 extension token. */
  static get extensionName() {
    return "permessage-deflate";
  }
  /** Create an extension negotiation offer. */
  offer() {
    const params = {};
    if (this._options.serverNoContextTakeover === true) {
      params.server_no_context_takeover = true;
    }
    if (this._options.clientNoContextTakeover === true) {
      params.client_no_context_takeover = true;
    }
    if (
      typeof this._options.serverMaxWindowBits === "number" &&
      this._options.serverMaxWindowBits !== 0
    ) {
      params.server_max_window_bits = this._options.serverMaxWindowBits;
    }
    if (
      typeof this._options.clientMaxWindowBits === "number" &&
      this._options.clientMaxWindowBits !== 0
    ) {
      params.client_max_window_bits = this._options.clientMaxWindowBits;
    } else if (typeof this._options.clientMaxWindowBits === "undefined") {
      params.client_max_window_bits = true;
    }
    return params;
  }
  /** Accept an extension negotiation offer/response. */
  accept(configurations) {
    const normalized = this.normalizeParams(configurations);
    this.params = this._isServer
      ? this.acceptAsServer(normalized)
      : this.acceptAsClient(normalized);
    return this.params;
  }
  /** Releases all resources used by the extension. */
  cleanup() {
    if (this._inflate !== null) {
      this._inflate.close();
      this._inflate = null;
    }
    if (this._deflate !== null) {
      const callback = this._deflate[kCallback];
      this._deflate.close();
      this._deflate = null;
      if (callback !== null) {
        callback(
          new Error(
            "The deflate stream was closed while data was being processed",
          ),
        );
      }
    }
  }
  /** Accept an extension negotiation offer (server-side). */
  acceptAsServer(offers) {
    const opts = this._options;
    const accepted = offers.find((params) => {
      if (
        (opts.serverNoContextTakeover === false &&
          params.server_no_context_takeover === true) ||
        (typeof params.server_max_window_bits !== "undefined" &&
          (opts.serverMaxWindowBits === false ||
            (typeof opts.serverMaxWindowBits === "number" &&
              typeof params.server_max_window_bits === "number" &&
              opts.serverMaxWindowBits > params.server_max_window_bits))) ||
        (typeof opts.clientMaxWindowBits === "number" &&
          typeof params.client_max_window_bits === "undefined")
      ) {
        return false;
      }
      return true;
    });
    if (typeof accepted === "undefined") {
      throw new Error("None of the extension offers can be accepted");
    }
    if (opts.serverNoContextTakeover === true) {
      accepted.server_no_context_takeover = true;
    }
    if (opts.clientNoContextTakeover === true) {
      accepted.client_no_context_takeover = true;
    }
    if (typeof opts.serverMaxWindowBits === "number") {
      accepted.server_max_window_bits = opts.serverMaxWindowBits;
    }
    if (typeof opts.clientMaxWindowBits === "number") {
      accepted.client_max_window_bits = opts.clientMaxWindowBits;
    } else if (
      accepted.client_max_window_bits === true ||
      opts.clientMaxWindowBits === false
    ) {
      delete accepted.client_max_window_bits;
    }
    return accepted;
  }
  /** Accept the extension negotiation response (client-side). */
  acceptAsClient(response) {
    const [params] = response;
    if (
      this._options.clientNoContextTakeover === false &&
      params.client_no_context_takeover === true
    ) {
      throw new Error('Unexpected parameter "client_no_context_takeover"');
    }
    if (typeof params.client_max_window_bits === "undefined") {
      if (typeof this._options.clientMaxWindowBits === "number") {
        params.client_max_window_bits = this._options.clientMaxWindowBits;
      }
    } else if (
      this._options.clientMaxWindowBits === false ||
      (typeof this._options.clientMaxWindowBits === "number" &&
        typeof params.client_max_window_bits === "number" &&
        params.client_max_window_bits > this._options.clientMaxWindowBits)
    ) {
      throw new Error(
        'Unexpected or invalid parameter "client_max_window_bits"',
      );
    }
    return params;
  }
  /**
   * Reduce parser arrays to scalars and validate each parameter name and
   * value per RFC 7692 §7.
   */
  normalizeParams(configurations) {
    return configurations.map((params) => {
      const out = {};
      for (const key of Object.keys(params)) {
        const values = params[key];
        if (values.length > 1) {
          throw new Error(`Parameter "${key}" must have only a single value`);
        }
        const [raw] = values;
        if (key === "client_max_window_bits") {
          if (raw !== true) {
            const num = Number(raw);
            if (!Number.isInteger(num) || num < 8 || num > 15) {
              throw new TypeError(
                `Invalid value for parameter "${key}": ${raw}`,
              );
            }
            out[key] = num;
          } else if (this._isServer) {
            out[key] = true;
          } else {
            throw new TypeError(`Invalid value for parameter "${key}": ${raw}`);
          }
        } else if (key === "server_max_window_bits") {
          const num = Number(raw);
          if (!Number.isInteger(num) || num < 8 || num > 15) {
            throw new TypeError(`Invalid value for parameter "${key}": ${raw}`);
          }
          out[key] = num;
        } else if (
          key === "client_no_context_takeover" ||
          key === "server_no_context_takeover"
        ) {
          if (raw !== true) {
            throw new TypeError(`Invalid value for parameter "${key}": ${raw}`);
          }
          out[key] = true;
        } else {
          throw new Error(`Unknown parameter "${key}"`);
        }
      }
      return out;
    });
  }
  /** Decompress data. Concurrency-limited. */
  decompress(data, fin, callback) {
    zlibLimiter.add((done) => {
      this._decompress(data, fin, (err, result) => {
        done();
        callback(err, result);
      });
    });
  }
  /**
   * Compress data. Concurrency-limited.
   *
   * Strings are passed through to the underlying zlib `DeflateRaw` stream,
   * which encodes them as UTF-8 before deflating (matching how the
   * websocket sender handles them).
   */
  compress(data, fin, callback) {
    zlibLimiter.add((done) => {
      this._compress(data, fin, (err, result) => {
        done();
        callback(err, result);
      });
    });
  }
  /** Decompress data. */
  _decompress(data, fin, callback) {
    const endpoint = this._isServer ? "client" : "server";
    if (this._inflate === null) {
      const key = `${endpoint}_max_window_bits`;
      const candidate = this.params[key];
      const windowBits =
        typeof candidate === "number" ? candidate : Z_DEFAULT_WINDOWBITS;
      const inflate = createInflateRaw({
        ...this._options.zlibInflateOptions,
        windowBits,
      });
      inflate[kPerMessageDeflate] = this;
      inflate[kTotalLength] = 0;
      inflate[kBuffers] = [];
      inflate[kCallback] = null;
      inflate[kError] = null;
      inflate.on("error", inflateOnError);
      inflate.on("data", inflateOnData);
      this._inflate = inflate;
    }
    this._inflate[kCallback] = callback;
    this._inflate.write(data);
    if (fin) {
      this._inflate.write(TRAILER);
    }
    this._inflate.flush(() => {
      const inflate = this._inflate;
      if (inflate === null) {
        return;
      }
      const err = inflate[kError];
      if (typeof err !== "undefined" && err !== null) {
        inflate.close();
        this._inflate = null;
        callback(err);
        return;
      }
      const out = concat(inflate[kBuffers], inflate[kTotalLength]);
      if (inflate._readableState.endEmitted) {
        inflate.close();
        this._inflate = null;
      } else {
        inflate[kTotalLength] = 0;
        inflate[kBuffers] = [];
        if (fin && this.params[`${endpoint}_no_context_takeover`] === true) {
          inflate.reset();
        }
      }
      callback(null, out);
    });
  }
  /** Compress data. */
  _compress(data, fin, callback) {
    const endpoint = this._isServer ? "server" : "client";
    if (this._deflate === null) {
      const key = `${endpoint}_max_window_bits`;
      const candidate = this.params[key];
      const windowBits =
        typeof candidate === "number" ? candidate : Z_DEFAULT_WINDOWBITS;
      const deflate = createDeflateRaw({
        ...this._options.zlibDeflateOptions,
        windowBits,
      });
      deflate[kTotalLength] = 0;
      deflate[kBuffers] = [];
      deflate[kCallback] = null;
      deflate.on("data", deflateOnData);
      this._deflate = deflate;
    }
    this._deflate[kCallback] = callback;
    this._deflate.write(data);
    this._deflate.flush(Z_SYNC_FLUSH, () => {
      const deflate = this._deflate;
      if (deflate === null) {
        return;
      }
      let out = concat(deflate[kBuffers], deflate[kTotalLength]);
      if (fin) {
        out = new FastBuffer(out.buffer, out.byteOffset, out.length - 4);
      }
      deflate[kCallback] = null;
      deflate[kTotalLength] = 0;
      deflate[kBuffers] = [];
      if (fin && this.params[`${endpoint}_no_context_takeover`] === true) {
        deflate.reset();
      }
      callback(null, out);
    });
  }
}
