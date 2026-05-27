/* eslint-disable @typescript-eslint/no-non-null-assertion, no-underscore-dangle */
import { randomFillSync } from "node:crypto";
import { types } from "node:util";
import { mask as applyMask, toBuffer } from "./buffer-util.js";
import { EMPTY_BUFFER, kWebSocket, NOOP } from "./constants.js";
import { PerMessageDeflate } from "./permessage-deflate.js";
import { isBlob, isValidStatusCode } from "./validation.js";
const { isUint8Array } = types;
const kByteLength = Symbol("kByteLength");
const maskBuffer = Buffer.alloc(4);
const RANDOM_POOL_SIZE = 8 * 1024;
let randomPool = null;
let randomPoolPointer = RANDOM_POOL_SIZE;
const DEFAULT = 0;
const DEFLATING = 1;
const GET_BLOB_DATA = 2;
function callCallbacks(sender, err, cb) {
  if (typeof cb === "function") {
    cb(err);
  }
  for (const entry of sender._queue) {
    if (typeof entry.cb === "function") {
      entry.cb(err);
    }
  }
}
function onError(sender, err, cb) {
  callCallbacks(sender, err, cb);
  sender.onerror(err);
}
function snapshotPayload(data) {
  if (typeof data === "string") {
    return {
      byteLength: Buffer.byteLength(data),
      readOnly: false,
      stringPayload: data,
    };
  }
  if (isBlob(data)) {
    return { byteLength: data.size, readOnly: false, blobPayload: data };
  }
  const buf = toBuffer(data);
  return {
    byteLength: buf.length,
    readOnly: toBuffer.readOnly,
    bufferPayload: buf,
  };
}
/** Encode the close-frame body from a `code` + optional `data`. */
function buildCloseBuffer(code, data) {
  if (typeof code === "undefined") {
    return EMPTY_BUFFER;
  }
  if (typeof code !== "number" || !isValidStatusCode(code)) {
    throw new TypeError("First argument must be a valid error code number");
  }
  if (typeof data === "undefined" || data.length === 0) {
    const buf = Buffer.allocUnsafe(2);
    buf.writeUInt16BE(code, 0);
    return buf;
  }
  const length = Buffer.byteLength(data);
  if (length > 123) {
    throw new RangeError("The message must not be greater than 123 bytes");
  }
  const buf = Buffer.allocUnsafe(2 + length);
  buf.writeUInt16BE(code, 0);
  if (typeof data === "string") {
    buf.write(data, 2);
  } else if (isUint8Array(data)) {
    buf.set(data, 2);
  } else {
    throw new TypeError("Second argument must be a string or a Uint8Array");
  }
  return buf;
}
/**
 * HyBi (RFC 6455) frame sender.
 *
 * Holds the outgoing-side state machine: framing, masking, queueing while a
 * deflate / blob read is in flight, and writing onto the underlying socket.
 */
export class Sender {
  _extensions;
  _generateMask;
  _maskBuffer;
  _socket;
  _firstFragment;
  _compress;
  _bufferedBytes;
  _queue;
  _state;
  onerror;
  [kWebSocket];
  constructor(socket, extensions, generateMask) {
    this._extensions = extensions ?? {};
    if (typeof generateMask === "function") {
      this._generateMask = generateMask;
      this._maskBuffer = Buffer.alloc(4);
    }
    this._socket = socket;
    this._firstFragment = true;
    this._compress = false;
    this._bufferedBytes = 0;
    this._queue = [];
    this._state = DEFAULT;
    this.onerror = NOOP;
    this[kWebSocket] = null;
  }
  /** Frame `data` according to the HyBi WebSocket protocol. */
  static frame(data, options) {
    let mask = null;
    let merge = false;
    let offset = 2;
    let skipMasking = false;
    if (options.mask === true) {
      mask = options.maskBuffer ?? maskBuffer;
      if (typeof options.generateMask === "function") {
        options.generateMask(mask);
      } else {
        if (randomPoolPointer === RANDOM_POOL_SIZE) {
          // Lazily allocated: server-sent frames don't use masking so this
          // pool may never be touched.
          randomPool ??= Buffer.alloc(RANDOM_POOL_SIZE);
          randomFillSync(randomPool, 0, RANDOM_POOL_SIZE);
          randomPoolPointer = 0;
        }
        mask[0] = randomPool[randomPoolPointer];
        mask[1] = randomPool[randomPoolPointer + 1];
        mask[2] = randomPool[randomPoolPointer + 2];
        mask[3] = randomPool[randomPoolPointer + 3];
        randomPoolPointer += 4;
      }
      skipMasking = (mask[0] | mask[1] | mask[2] | mask[3]) === 0;
      offset = 6;
    }
    // eslint-disable-next-line init-declarations
    let dataLength;
    let payload = data;
    if (typeof payload === "string") {
      if (
        (options.mask !== true || skipMasking) &&
        typeof options[kByteLength] === "number"
      ) {
        dataLength = options[kByteLength];
      } else {
        payload = Buffer.from(payload);
        dataLength = payload.length;
      }
    } else {
      dataLength = payload.length;
      merge =
        options.mask === true && options.readOnly === true && !skipMasking;
    }
    let payloadLength = dataLength;
    if (dataLength >= 65536) {
      offset += 8;
      payloadLength = 127;
    } else if (dataLength > 125) {
      offset += 2;
      payloadLength = 126;
    }
    const target = Buffer.allocUnsafe(merge ? dataLength + offset : offset);
    target[0] = options.fin === true ? options.opcode | 0x80 : options.opcode;
    if (options.rsv1 === true) {
      target[0] |= 0x40;
    }
    target[1] = payloadLength;
    if (payloadLength === 126) {
      target.writeUInt16BE(dataLength, 2);
    } else if (payloadLength === 127) {
      target[2] = 0;
      target[3] = 0;
      target.writeUIntBE(dataLength, 4, 6);
    }
    if (options.mask !== true) {
      return [target, payload];
    }
    target[1] |= 0x80;
    const [m0, m1, m2, m3] = mask;
    target[offset - 4] = m0;
    target[offset - 3] = m1;
    target[offset - 2] = m2;
    target[offset - 1] = m3;
    if (skipMasking) {
      return [target, payload];
    }
    if (merge) {
      applyMask(payload, mask, target, offset, dataLength);
      return [target];
    }
    applyMask(payload, mask, payload, 0, dataLength);
    return [target, payload];
  }
  /** Send a close message. */
  close(code, data, mask, cb) {
    const buf = buildCloseBuffer(code, data);
    const options = {
      [kByteLength]: buf.length,
      fin: true,
      generateMask: this._generateMask,
      mask,
      maskBuffer: this._maskBuffer,
      opcode: 0x08,
      readOnly: false,
      rsv1: false,
    };
    if (this._state === DEFAULT) {
      this.sendFrame(Sender.frame(buf, options), cb);
    } else {
      this.enqueue({
        run: () => {
          this.dispatch(buf, false, options, cb);
        },
        byteLength: buf.length,
        cb,
      });
    }
  }
  /** Send a ping. */
  ping(data, mask, cb) {
    this.sendControl(0x09, data, mask, cb);
  }
  /** Send a pong. */
  pong(data, mask, cb) {
    this.sendControl(0x0a, data, mask, cb);
  }
  sendControl(opcode, data, mask, cb) {
    const snapshot = snapshotPayload(data);
    if (snapshot.byteLength > 125) {
      throw new RangeError("The data size must not be greater than 125 bytes");
    }
    const options = {
      [kByteLength]: snapshot.byteLength,
      fin: true,
      generateMask: this._generateMask,
      maskBuffer: this._maskBuffer,
      mask,
      opcode,
      readOnly: snapshot.readOnly,
      rsv1: false,
    };
    if (typeof snapshot.blobPayload !== "undefined") {
      const blob = snapshot.blobPayload;
      if (this._state === DEFAULT) {
        this.getBlobData(blob, false, options, cb);
      } else {
        this.enqueue({
          run: () => {
            this.getBlobData(blob, false, options, cb);
          },
          byteLength: snapshot.byteLength,
          cb,
        });
      }
      return;
    }
    const payload =
      typeof snapshot.stringPayload === "string"
        ? snapshot.stringPayload
        : snapshot.bufferPayload;
    if (this._state === DEFAULT) {
      this.sendFrame(Sender.frame(payload, options), cb);
    } else {
      this.enqueue({
        run: () => {
          this.dispatch(payload, false, options, cb);
        },
        byteLength: snapshot.byteLength,
        cb,
      });
    }
  }
  /** Send a data message. */
  send(data, options, cb) {
    const perMessageDeflate = this._extensions[PerMessageDeflate.extensionName];
    let opcode = options.binary === true ? 2 : 1;
    let rsv1 = options.compress === true;
    const snapshot = snapshotPayload(data);
    if (this._firstFragment) {
      this._firstFragment = false;
      if (rsv1 && typeof perMessageDeflate !== "undefined") {
        const noTakeoverKey = perMessageDeflate._isServer
          ? "server_no_context_takeover"
          : "client_no_context_takeover";
        if (perMessageDeflate.params[noTakeoverKey] === true) {
          rsv1 = snapshot.byteLength >= perMessageDeflate._threshold;
        }
      }
      this._compress = rsv1;
    } else {
      rsv1 = false;
      opcode = 0;
    }
    if (options.fin === true) {
      this._firstFragment = true;
    }
    const opts = {
      [kByteLength]: snapshot.byteLength,
      fin: options.fin,
      generateMask: this._generateMask,
      mask: options.mask,
      maskBuffer: this._maskBuffer,
      opcode,
      readOnly: snapshot.readOnly,
      rsv1,
    };
    if (typeof snapshot.blobPayload !== "undefined") {
      const blob = snapshot.blobPayload;
      const compress = this._compress;
      if (this._state === DEFAULT) {
        this.getBlobData(blob, compress, opts, cb);
      } else {
        this.enqueue({
          run: () => {
            this.getBlobData(blob, compress, opts, cb);
          },
          byteLength: snapshot.byteLength,
          cb,
        });
      }
      return;
    }
    const payload =
      typeof snapshot.stringPayload === "string"
        ? snapshot.stringPayload
        : snapshot.bufferPayload;
    const compress = this._compress;
    if (this._state === DEFAULT) {
      this.dispatch(payload, compress, opts, cb);
    } else {
      this.enqueue({
        run: () => {
          this.dispatch(payload, compress, opts, cb);
        },
        byteLength: snapshot.byteLength,
        cb,
      });
    }
  }
  /** Read a Blob, then frame and dispatch its bytes. */
  getBlobData(blob, compress, options, cb) {
    this._bufferedBytes += options[kByteLength] ?? 0;
    this._state = GET_BLOB_DATA;
    blob
      .arrayBuffer()
      .then((arrayBuffer) => {
        if (this._socket.destroyed) {
          const err = new Error(
            "The socket was closed while the blob was being read",
          );
          // Defer to the next tick so callback errors propagate as
          // uncaught throws rather than promise rejections.
          process.nextTick(callCallbacks, this, err, cb);
          return;
        }
        this._bufferedBytes -= options[kByteLength] ?? 0;
        const data = toBuffer(arrayBuffer);
        if (compress) {
          this.dispatch(data, compress, options, cb);
        } else {
          this._state = DEFAULT;
          this.sendFrame(Sender.frame(data, options), cb);
          this.dequeue();
        }
      })
      .catch((err) => {
        process.nextTick(onError, this, err, cb);
      });
  }
  /** Frame and write (or compress-then-frame) `data`. */
  dispatch(data, compress, options, cb) {
    if (!compress) {
      this.sendFrame(Sender.frame(data, options), cb);
      return;
    }
    const perMessageDeflate = this._extensions[PerMessageDeflate.extensionName];
    this._bufferedBytes += options[kByteLength] ?? 0;
    this._state = DEFLATING;
    perMessageDeflate.compress(data, options.fin === true, (_, buf) => {
      if (this._socket.destroyed) {
        const err = new Error(
          "The socket was closed while data was being compressed",
        );
        callCallbacks(this, err, cb);
        return;
      }
      this._bufferedBytes -= options[kByteLength] ?? 0;
      this._state = DEFAULT;
      options.readOnly = false;
      this.sendFrame(Sender.frame(buf, options), cb);
      this.dequeue();
    });
  }
  /** Drain the pending queue. */
  dequeue() {
    while (this._state === DEFAULT && this._queue.length > 0) {
      const entry = this._queue.shift();
      this._bufferedBytes -= entry.byteLength;
      entry.run();
    }
  }
  /** Push a pending send onto the queue. */
  enqueue(entry) {
    this._bufferedBytes += entry.byteLength;
    this._queue.push(entry);
  }
  /** Write a framed list to the socket. */
  sendFrame(list, cb) {
    if (list.length === 2) {
      this._socket.cork();
      this._socket.write(list[0]);
      this._socket.write(list[1], cb);
      this._socket.uncork();
    } else {
      this._socket.write(list[0], cb);
    }
  }
}
