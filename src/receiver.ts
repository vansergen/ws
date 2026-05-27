/* eslint-disable @typescript-eslint/no-non-null-assertion, no-underscore-dangle */
import { Writable, type WritableOptions } from "node:stream";
import { concat, toArrayBuffer, unmask } from "./buffer-util.js";
import {
  BINARY_TYPES,
  EMPTY_BUFFER,
  type IBinaryType,
  kStatusCode,
  kWebSocket,
} from "./constants.js";
import { PerMessageDeflate } from "./permessage-deflate.js";
import { isValidStatusCode, isValidUTF8 } from "./validation.js";

interface IFastBufferCtor {
  new (buffer: ArrayBufferLike, byteOffset?: number, length?: number): Buffer;
  new (typedArray: ArrayBufferView): Buffer;
}
const FastBuffer = (Buffer as unknown as { [Symbol.species]: IFastBufferCtor })[
  Symbol.species
];

const GET_INFO = 0;
const GET_PAYLOAD_LENGTH_16 = 1;
const GET_PAYLOAD_LENGTH_64 = 2;
const GET_MASK = 3;
const GET_DATA = 4;
const INFLATING = 5;
const DEFER_EVENT = 6;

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

type IErrorCtor = new (message: string) => Error;
type IReceiverCb = (err?: Error | null) => void;

/**
 * HyBi (RFC 6455) frame receiver.
 *
 * A Writable stream that parses incoming WebSocket frames and emits
 * `'message'`, `'ping'`, `'pong'`, and `'conclude'` events for the
 * surrounding `WebSocket` to relay.
 */
export class Receiver extends Writable {
  public _allowSynchronousEvents: boolean;
  public _binaryType: IBinaryType;
  public _extensions: Record<string, PerMessageDeflate>;
  public _isServer: boolean;
  public _maxBufferedChunks: number;
  public _maxFragments: number;
  public _maxPayload: number;
  public _skipUTF8Validation: boolean;
  public [kWebSocket]: unknown;

  public _bufferedBytes: number;
  public _buffers: Buffer[];

  public _compressed: boolean;
  public _payloadLength: number;
  public _mask: Buffer | null;
  public _fragmented: number;
  public _masked: boolean;
  public _fin: boolean;
  public _opcode: number;

  public _totalPayloadLength: number;
  public _messageLength: number;
  public _fragments: Buffer[];

  public _errored: boolean;
  public _loop: boolean;
  public _state: IReceiverState;

  public constructor(options: IReceiverOptions & WritableOptions = {}) {
    super(options);

    this._allowSynchronousEvents = options.allowSynchronousEvents !== false;
    this._binaryType = options.binaryType ?? BINARY_TYPES[0];
    this._extensions = options.extensions ?? {};
    this._isServer = options.isServer === true;
    this._maxBufferedChunks = Math.trunc(options.maxBufferedChunks ?? 0);
    this._maxFragments = Math.trunc(options.maxFragments ?? 0);
    this._maxPayload = Math.trunc(options.maxPayload ?? 0);
    this._skipUTF8Validation = options.skipUTF8Validation === true;
    this[kWebSocket] = null;

    this._bufferedBytes = 0;
    this._buffers = [];

    this._compressed = false;
    this._payloadLength = 0;
    this._mask = null;
    this._fragmented = 0;
    this._masked = false;
    this._fin = false;
    this._opcode = 0;

    this._totalPayloadLength = 0;
    this._messageLength = 0;
    this._fragments = [];

    this._errored = false;
    this._loop = false;
    this._state = GET_INFO;
  }

  public override _write(
    chunk: Buffer,
    _encoding: BufferEncoding,
    cb: IReceiverCb,
  ): void {
    if (this._opcode === 0x08 && this._state === GET_INFO) {
      cb();
      return;
    }

    if (
      this._maxBufferedChunks > 0 &&
      this._buffers.length >= this._maxBufferedChunks
    ) {
      cb(
        this.createError(
          RangeError,
          "Too many buffered chunks",
          false,
          1008,
          "WS_ERR_TOO_MANY_BUFFERED_PARTS",
        ),
      );
      return;
    }

    this._bufferedBytes += chunk.length;
    this._buffers.push(chunk);
    this.startLoop(cb);
  }

  /** Pull `n` bytes off the buffered queue, copying only when necessary. */
  private consume(n: number): Buffer {
    this._bufferedBytes -= n;

    if (n === this._buffers[0].length) {
      return this._buffers.shift()!;
    }

    if (n < this._buffers[0].length) {
      const [buf] = this._buffers;
      this._buffers[0] = new FastBuffer(
        buf.buffer,
        buf.byteOffset + n,
        buf.length - n,
      );

      return new FastBuffer(buf.buffer, buf.byteOffset, n);
    }

    const dst = Buffer.allocUnsafe(n);
    let remaining = n;

    do {
      const [buf] = this._buffers;
      const offset = dst.length - remaining;

      if (remaining >= buf.length) {
        dst.set(this._buffers.shift()!, offset);
      } else {
        dst.set(new Uint8Array(buf.buffer, buf.byteOffset, remaining), offset);
        this._buffers[0] = new FastBuffer(
          buf.buffer,
          buf.byteOffset + remaining,
          buf.length - remaining,
        );
      }

      remaining -= buf.length;
    } while (remaining > 0);

    return dst;
  }

  /** Run the state machine until we need more bytes or yield to async work. */
  private startLoop(cb: IReceiverCb): void {
    this._loop = true;

    do {
      switch (this._state) {
        case GET_INFO:
          this.getInfo(cb);
          break;
        case GET_PAYLOAD_LENGTH_16:
          this.getPayloadLength16(cb);
          break;
        case GET_PAYLOAD_LENGTH_64:
          this.getPayloadLength64(cb);
          break;
        case GET_MASK:
          this.getMask();
          break;
        case GET_DATA:
          this.getData(cb);
          break;
        case INFLATING:
        case DEFER_EVENT:
          this._loop = false;
          return;
        default:
          this._loop = false;
          return;
      }
      // eslint-disable-next-line @typescript-eslint/no-unnecessary-condition
    } while (this._loop);

    if (!this._errored) {
      cb();
    }
  }

  /** Parse the first two bytes of a frame. */
  private getInfo(cb: IReceiverCb): void {
    if (this._bufferedBytes < 2) {
      this._loop = false;
      return;
    }

    const buf = this.consume(2);

    if ((buf[0] & 0x30) !== 0x00) {
      cb(
        this.createError(
          RangeError,
          "RSV2 and RSV3 must be clear",
          true,
          1002,
          "WS_ERR_UNEXPECTED_RSV_2_3",
        ),
      );
      return;
    }

    const compressed = (buf[0] & 0x40) === 0x40;

    if (
      compressed &&
      typeof this._extensions[PerMessageDeflate.extensionName] === "undefined"
    ) {
      cb(
        this.createError(
          RangeError,
          "RSV1 must be clear",
          true,
          1002,
          "WS_ERR_UNEXPECTED_RSV_1",
        ),
      );
      return;
    }

    this._fin = (buf[0] & 0x80) === 0x80;
    this._opcode = buf[0] & 0x0f;
    this._payloadLength = buf[1] & 0x7f;

    if (this._opcode === 0x00) {
      if (compressed) {
        cb(
          this.createError(
            RangeError,
            "RSV1 must be clear",
            true,
            1002,
            "WS_ERR_UNEXPECTED_RSV_1",
          ),
        );
        return;
      }

      if (this._fragmented === 0) {
        cb(
          this.createError(
            RangeError,
            "invalid opcode 0",
            true,
            1002,
            "WS_ERR_INVALID_OPCODE",
          ),
        );
        return;
      }

      this._opcode = this._fragmented;
    } else if (this._opcode === 0x01 || this._opcode === 0x02) {
      if (this._fragmented !== 0) {
        cb(
          this.createError(
            RangeError,
            `invalid opcode ${this._opcode}`,
            true,
            1002,
            "WS_ERR_INVALID_OPCODE",
          ),
        );
        return;
      }

      this._compressed = compressed;
    } else if (this._opcode > 0x07 && this._opcode < 0x0b) {
      if (!this._fin) {
        cb(
          this.createError(
            RangeError,
            "FIN must be set",
            true,
            1002,
            "WS_ERR_EXPECTED_FIN",
          ),
        );
        return;
      }

      if (compressed) {
        cb(
          this.createError(
            RangeError,
            "RSV1 must be clear",
            true,
            1002,
            "WS_ERR_UNEXPECTED_RSV_1",
          ),
        );
        return;
      }

      if (
        this._payloadLength > 0x7d ||
        (this._opcode === 0x08 && this._payloadLength === 1)
      ) {
        cb(
          this.createError(
            RangeError,
            `invalid payload length ${this._payloadLength}`,
            true,
            1002,
            "WS_ERR_INVALID_CONTROL_PAYLOAD_LENGTH",
          ),
        );
        return;
      }
    } else {
      cb(
        this.createError(
          RangeError,
          `invalid opcode ${this._opcode}`,
          true,
          1002,
          "WS_ERR_INVALID_OPCODE",
        ),
      );
      return;
    }

    if (!this._fin && this._fragmented === 0) {
      this._fragmented = this._opcode;
    }
    this._masked = (buf[1] & 0x80) === 0x80;

    if (this._isServer) {
      if (!this._masked) {
        cb(
          this.createError(
            RangeError,
            "MASK must be set",
            true,
            1002,
            "WS_ERR_EXPECTED_MASK",
          ),
        );
        return;
      }
    } else if (this._masked) {
      cb(
        this.createError(
          RangeError,
          "MASK must be clear",
          true,
          1002,
          "WS_ERR_UNEXPECTED_MASK",
        ),
      );
      return;
    }

    if (this._payloadLength === 126) {
      this._state = GET_PAYLOAD_LENGTH_16;
    } else if (this._payloadLength === 127) {
      this._state = GET_PAYLOAD_LENGTH_64;
    } else {
      this.haveLength(cb);
    }
  }

  /** Read the 16-bit extended payload length. */
  private getPayloadLength16(cb: IReceiverCb): void {
    if (this._bufferedBytes < 2) {
      this._loop = false;
      return;
    }

    this._payloadLength = this.consume(2).readUInt16BE(0);
    this.haveLength(cb);
  }

  /** Read the 64-bit extended payload length. */
  private getPayloadLength64(cb: IReceiverCb): void {
    if (this._bufferedBytes < 8) {
      this._loop = false;
      return;
    }

    const buf = this.consume(8);
    const num = buf.readUInt32BE(0);

    // JS safe integer cap (2^53 - 1).
    if (num > 2 ** (53 - 32) - 1) {
      cb(
        this.createError(
          RangeError,
          "Unsupported WebSocket frame: payload length > 2^53 - 1",
          false,
          1009,
          "WS_ERR_UNSUPPORTED_DATA_PAYLOAD_LENGTH",
        ),
      );
      return;
    }

    this._payloadLength = num * 2 ** 32 + buf.readUInt32BE(4);
    this.haveLength(cb);
  }

  /** Common path after the payload length is known. */
  private haveLength(cb: IReceiverCb): void {
    if (this._payloadLength > 0 && this._opcode < 0x08) {
      this._totalPayloadLength += this._payloadLength;
      if (this._totalPayloadLength > this._maxPayload && this._maxPayload > 0) {
        cb(
          this.createError(
            RangeError,
            "Max payload size exceeded",
            false,
            1009,
            "WS_ERR_UNSUPPORTED_MESSAGE_LENGTH",
          ),
        );
        return;
      }
    }

    this._state = this._masked ? GET_MASK : GET_DATA;
  }

  /** Read the 4-byte masking key. */
  private getMask(): void {
    if (this._bufferedBytes < 4) {
      this._loop = false;
      return;
    }

    this._mask = this.consume(4);
    this._state = GET_DATA;
  }

  /** Read the payload bytes. */
  private getData(cb: IReceiverCb): void {
    let data: Buffer = EMPTY_BUFFER;

    if (this._payloadLength > 0) {
      if (this._bufferedBytes < this._payloadLength) {
        this._loop = false;
        return;
      }

      data = this.consume(this._payloadLength);

      if (
        this._masked &&
        this._mask !== null &&
        (this._mask[0] | this._mask[1] | this._mask[2] | this._mask[3]) !== 0
      ) {
        unmask(data, this._mask);
      }
    }

    if (this._opcode > 0x07) {
      this.controlMessage(data, cb);
      return;
    }

    if (this._compressed) {
      this._state = INFLATING;
      this.decompress(data, cb);
      return;
    }

    if (data.length > 0) {
      if (
        this._maxFragments > 0 &&
        this._fragments.length >= this._maxFragments
      ) {
        cb(
          this.createError(
            RangeError,
            "Too many message fragments",
            false,
            1008,
            "WS_ERR_TOO_MANY_BUFFERED_PARTS",
          ),
        );
        return;
      }

      // Uncompressed message length is just the sum of all fragment payloads.
      this._messageLength = this._totalPayloadLength;
      this._fragments.push(data);
    }

    this.dataMessage(cb);
  }

  /** Decompress the current frame payload. */
  private decompress(data: Buffer, cb: IReceiverCb): void {
    const perMessageDeflate = this._extensions[PerMessageDeflate.extensionName];

    perMessageDeflate.decompress(data, this._fin, (err, buf) => {
      if (err) {
        cb(err);
        return;
      }

      const out = buf!;

      if (out.length > 0) {
        this._messageLength += out.length;
        if (this._messageLength > this._maxPayload && this._maxPayload > 0) {
          cb(
            this.createError(
              RangeError,
              "Max payload size exceeded",
              false,
              1009,
              "WS_ERR_UNSUPPORTED_MESSAGE_LENGTH",
            ),
          );
          return;
        }

        if (
          this._maxFragments > 0 &&
          this._fragments.length >= this._maxFragments
        ) {
          cb(
            this.createError(
              RangeError,
              "Too many message fragments",
              false,
              1008,
              "WS_ERR_TOO_MANY_BUFFERED_PARTS",
            ),
          );
          return;
        }

        this._fragments.push(out);
      }

      this.dataMessage(cb);
      if (this._state === GET_INFO) {
        this.startLoop(cb);
      }
    });
  }

  /** Finalize and emit a data message. */
  private dataMessage(cb: IReceiverCb): void {
    if (!this._fin) {
      this._state = GET_INFO;
      return;
    }

    const messageLength = this._messageLength;
    const fragments = this._fragments;

    this._totalPayloadLength = 0;
    this._messageLength = 0;
    this._fragmented = 0;
    this._fragments = [];

    if (this._opcode === 2) {
      // eslint-disable-next-line init-declarations
      let data: Buffer | Buffer[] | ArrayBuffer | Blob;

      if (this._binaryType === "nodebuffer") {
        data = concat(fragments, messageLength);
      } else if (this._binaryType === "arraybuffer") {
        data = toArrayBuffer(concat(fragments, messageLength));
      } else if (this._binaryType === "blob") {
        data = new Blob(fragments as unknown as BlobPart[]);
      } else {
        data = fragments;
      }

      if (this._allowSynchronousEvents) {
        this.emit("message", data, true);
        this._state = GET_INFO;
      } else {
        this._state = DEFER_EVENT;
        setImmediate(() => {
          this.emit("message", data, true);
          this._state = GET_INFO;
          this.startLoop(cb);
        });
      }
    } else {
      const buf = concat(fragments, messageLength);

      if (!this._skipUTF8Validation && !isValidUTF8(buf)) {
        cb(
          this.createError(
            Error,
            "invalid UTF-8 sequence",
            true,
            1007,
            "WS_ERR_INVALID_UTF8",
          ),
        );
        return;
      }

      if (this._state === INFLATING || this._allowSynchronousEvents) {
        this.emit("message", buf, false);
        this._state = GET_INFO;
      } else {
        this._state = DEFER_EVENT;
        setImmediate(() => {
          this.emit("message", buf, false);
          this._state = GET_INFO;
          this.startLoop(cb);
        });
      }
    }
  }

  /** Handle a control frame (close/ping/pong). */
  private controlMessage(data: Buffer, cb: IReceiverCb): void {
    if (this._opcode === 0x08) {
      if (data.length === 0) {
        this._loop = false;
        this.emit("conclude", 1005, EMPTY_BUFFER);
        this.end();
      } else {
        const code = data.readUInt16BE(0);

        if (!isValidStatusCode(code)) {
          cb(
            this.createError(
              RangeError,
              `invalid status code ${code}`,
              true,
              1002,
              "WS_ERR_INVALID_CLOSE_CODE",
            ),
          );
          return;
        }

        const buf = new FastBuffer(
          data.buffer,
          data.byteOffset + 2,
          data.length - 2,
        );

        if (!this._skipUTF8Validation && !isValidUTF8(buf)) {
          cb(
            this.createError(
              Error,
              "invalid UTF-8 sequence",
              true,
              1007,
              "WS_ERR_INVALID_UTF8",
            ),
          );
          return;
        }

        this._loop = false;
        this.emit("conclude", code, buf);
        this.end();
      }

      this._state = GET_INFO;
      return;
    }

    if (this._allowSynchronousEvents) {
      this.emit(this._opcode === 0x09 ? "ping" : "pong", data);
      this._state = GET_INFO;
    } else {
      this._state = DEFER_EVENT;
      setImmediate(() => {
        this.emit(this._opcode === 0x09 ? "ping" : "pong", data);
        this._state = GET_INFO;
        this.startLoop(cb);
      });
    }
  }

  /** Build a stack-trimmed, code-tagged error. */
  private createError(
    ErrorCtor: IErrorCtor,
    message: string,
    prefix: boolean,
    statusCode: number,
    errorCode: string,
  ): IReceiverError {
    this._loop = false;
    this._errored = true;

    const err = new ErrorCtor(
      prefix ? `Invalid WebSocket frame: ${message}` : message,
    ) as IReceiverError;

    // eslint-disable-next-line @typescript-eslint/unbound-method
    Error.captureStackTrace(err, this.createError);
    err.code = errorCode;
    err[kStatusCode] = statusCode;
    return err;
  }
}
