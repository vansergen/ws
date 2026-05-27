/* eslint-disable @typescript-eslint/no-non-null-assertion, no-underscore-dangle */
import { randomFillSync } from "node:crypto";
import type { Duplex } from "node:stream";
import { types } from "node:util";
import { mask as applyMask, toBuffer } from "./buffer-util.js";
import { EMPTY_BUFFER, kWebSocket, NOOP } from "./constants.js";
import { PerMessageDeflate } from "./permessage-deflate.js";
import { isBlob, isValidStatusCode } from "./validation.js";

const { isUint8Array } = types;

const kByteLength = Symbol("kByteLength");
const maskBuffer = Buffer.alloc(4);
const RANDOM_POOL_SIZE = 8 * 1024;

let randomPool: Buffer | null = null;
let randomPoolPointer = RANDOM_POOL_SIZE;

const DEFAULT = 0;
const DEFLATING = 1;
const GET_BLOB_DATA = 2;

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

function callCallbacks(
  sender: Sender,
  err: Error,
  cb: ISendCallback | undefined,
): void {
  if (typeof cb === "function") {
    cb(err);
  }
  for (const entry of sender._queue) {
    if (typeof entry.cb === "function") {
      entry.cb(err);
    }
  }
}

function onError(
  sender: Sender,
  err: Error,
  cb: ISendCallback | undefined,
): void {
  callCallbacks(sender, err, cb);
  sender.onerror(err);
}

/** Snapshot of the payload after coercion: at most one of the three is set. */
interface IPayloadSnapshot {
  byteLength: number;
  readOnly: boolean;
  stringPayload?: string;
  bufferPayload?: Buffer;
  blobPayload?: Blob;
}

function snapshotPayload(data: unknown): IPayloadSnapshot {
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
  const buf = toBuffer(data as Parameters<typeof toBuffer>[0]);
  return {
    byteLength: buf.length,
    readOnly: toBuffer.readOnly,
    bufferPayload: buf,
  };
}

/** Encode the close-frame body from a `code` + optional `data`. */
function buildCloseBuffer(
  code: number | undefined,
  data: string | Buffer | undefined,
): Buffer {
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
  public readonly _extensions: ISenderExtensions;
  public readonly _generateMask?: IGenerateMask;
  public readonly _maskBuffer?: Buffer;
  public readonly _socket: Duplex;
  public _firstFragment: boolean;
  public _compress: boolean;
  public _bufferedBytes: number;
  public _queue: IQueueEntry[];
  public _state: ISenderState;
  public onerror: (err: Error) => void;
  public [kWebSocket]: unknown;

  public constructor(
    socket: Duplex,
    extensions?: ISenderExtensions,
    generateMask?: IGenerateMask,
  ) {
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
  public static frame(
    data: Buffer | string,
    options: IFrameOptions,
  ): (Buffer | string)[] {
    let mask: Buffer | null = null;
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

        mask[0] = randomPool![randomPoolPointer];
        mask[1] = randomPool![randomPoolPointer + 1];
        mask[2] = randomPool![randomPoolPointer + 2];
        mask[3] = randomPool![randomPoolPointer + 3];
        randomPoolPointer += 4;
      }

      skipMasking = (mask[0] | mask[1] | mask[2] | mask[3]) === 0;
      offset = 6;
    }

    // eslint-disable-next-line init-declarations
    let dataLength: number;
    let payload: Buffer | string = data;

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
    const [m0, m1, m2, m3] = mask!;
    target[offset - 4] = m0;
    target[offset - 3] = m1;
    target[offset - 2] = m2;
    target[offset - 1] = m3;

    if (skipMasking) {
      return [target, payload];
    }

    if (merge) {
      applyMask(payload as Buffer, mask!, target, offset, dataLength);
      return [target];
    }

    applyMask(payload as Buffer, mask!, payload as Buffer, 0, dataLength);
    return [target, payload];
  }

  /** Send a close message. */
  public close(
    code?: number,
    data?: string | Buffer,
    mask?: boolean,
    cb?: ISendCallback,
  ): void {
    const buf = buildCloseBuffer(code, data);

    const options: IFrameOptions = {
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
  public ping(data: unknown, mask?: boolean, cb?: ISendCallback): void {
    this.sendControl(0x09, data, mask, cb);
  }

  /** Send a pong. */
  public pong(data: unknown, mask?: boolean, cb?: ISendCallback): void {
    this.sendControl(0x0a, data, mask, cb);
  }

  private sendControl(
    opcode: number,
    data: unknown,
    mask: boolean | undefined,
    cb: ISendCallback | undefined,
  ): void {
    const snapshot = snapshotPayload(data);

    if (snapshot.byteLength > 125) {
      throw new RangeError("The data size must not be greater than 125 bytes");
    }

    const options: IFrameOptions = {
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

    const payload: Buffer | string =
      typeof snapshot.stringPayload === "string"
        ? snapshot.stringPayload
        : snapshot.bufferPayload!;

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
  public send(data: unknown, options: ISendOptions, cb?: ISendCallback): void {
    const perMessageDeflate: PerMessageDeflate | undefined =
      this._extensions[PerMessageDeflate.extensionName];
    let opcode = options.binary === true ? 2 : 1;
    let rsv1 = options.compress === true;
    const snapshot = snapshotPayload(data);

    if (this._firstFragment) {
      this._firstFragment = false;
      if (rsv1 && typeof perMessageDeflate !== "undefined") {
        const noTakeoverKey = perMessageDeflate._isServer
          ? "server_no_context_takeover"
          : "client_no_context_takeover";
        if (perMessageDeflate.params![noTakeoverKey] === true) {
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

    const opts: IFrameOptions = {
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

    const payload: Buffer | string =
      typeof snapshot.stringPayload === "string"
        ? snapshot.stringPayload
        : snapshot.bufferPayload!;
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
  private getBlobData(
    blob: Blob,
    compress: boolean,
    options: IFrameOptions,
    cb: ISendCallback | undefined,
  ): void {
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
      .catch((err: Error) => {
        process.nextTick(onError, this, err, cb);
      });
  }

  /** Frame and write (or compress-then-frame) `data`. */
  private dispatch(
    data: Buffer | string,
    compress: boolean,
    options: IFrameOptions,
    cb: ISendCallback | undefined,
  ): void {
    if (!compress) {
      this.sendFrame(Sender.frame(data, options), cb);
      return;
    }

    const perMessageDeflate: PerMessageDeflate =
      this._extensions[PerMessageDeflate.extensionName];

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
      this.sendFrame(Sender.frame(buf as Buffer, options), cb);
      this.dequeue();
    });
  }

  /** Drain the pending queue. */
  private dequeue(): void {
    while (this._state === DEFAULT && this._queue.length > 0) {
      const entry = this._queue.shift()!;
      this._bufferedBytes -= entry.byteLength;
      entry.run();
    }
  }

  /** Push a pending send onto the queue. */
  private enqueue(entry: IQueueEntry): void {
    this._bufferedBytes += entry.byteLength;
    this._queue.push(entry);
  }

  /** Write a framed list to the socket. */
  private sendFrame(
    list: (Buffer | string)[],
    cb: ISendCallback | undefined,
  ): void {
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
