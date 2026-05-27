import { type DeflateRaw, type InflateRaw, type ZlibOptions } from "node:zlib";
import { kStatusCode } from "./constants.js";
import type { IExtensionParams, IFormatParams } from "./extension.js";
declare const kPerMessageDeflate: unique symbol;
declare const kTotalLength: unique symbol;
declare const kCallback: unique symbol;
declare const kBuffers: unique symbol;
declare const kError: unique symbol;
/**
 * Internal augmentation for a zlib stream that participates in the
 * permessage-deflate pipeline. Each stream carries a small bundle of
 * symbol-keyed state (back-reference to its owner, error slot, callback,
 * buffered chunks).
 */
interface IAugmentedZlibStream {
  [kPerMessageDeflate]?: PerMessageDeflate;
  [kTotalLength]: number;
  [kBuffers]: Buffer[];
  [kCallback]: IZlibCallback | null;
  [kError]?: IStatusCodeError | null;
}
type IAugmentedInflate = InflateRaw & IAugmentedZlibStream;
type IAugmentedDeflate = DeflateRaw & IAugmentedZlibStream;
/** Callback shape for both `compress` and `decompress`. */
export type IZlibCallback = (err: Error | null, data?: Buffer) => void;
/** Error type augmented with the WebSocket close status code. */
export interface IStatusCodeError extends Error {
  code?: string;
  [kStatusCode]?: number;
}
/** Configuration accepted by {@link PerMessageDeflate}. */
export interface IPerMessageDeflateOptions {
  /** Advertise support for, or request, a custom client window size. */
  clientMaxWindowBits?: boolean | number;
  /** Advertise/acknowledge disabling of client context takeover. */
  clientNoContextTakeover?: boolean;
  /** Number of concurrent calls to zlib. Defaults to 10. */
  concurrencyLimit?: number;
  /** Create the instance in either server or client mode. */
  isServer?: boolean;
  /** Maximum allowed message length. `0` disables the limit. */
  maxPayload?: number;
  /** Request/confirm the use of a custom server window size. */
  serverMaxWindowBits?: boolean | number;
  /** Request/accept disabling of server context takeover. */
  serverNoContextTakeover?: boolean;
  /**
   * Size (in bytes) below which messages should not be compressed if
   * context takeover is disabled. Defaults to 1024.
   */
  threshold?: number;
  /** Options passed through to zlib's deflate side. */
  zlibDeflateOptions?: ZlibOptions;
  /** Options passed through to zlib's inflate side. */
  zlibInflateOptions?: ZlibOptions;
}
/**
 * Parameter value carried by a normalized permessage-deflate offer.
 *  - `true` is a flag-only parameter (e.g. `client_no_context_takeover`).
 *  - `number` is a window-bits value.
 */
export type INormalizedParamValue = number | true;
/** Normalized offer: scalar values rather than the parser's arrays. */
export type INormalizedExtensionParams = Record<string, INormalizedParamValue>;
/**
 * `permessage-deflate` extension implementation (RFC 7692).
 *
 * https://datatracker.ietf.org/doc/html/rfc7692
 */
export declare class PerMessageDeflate {
  params: INormalizedExtensionParams | null;
  readonly _options: IPerMessageDeflateOptions;
  readonly _threshold: number;
  readonly _maxPayload: number;
  readonly _isServer: boolean;
  _deflate: IAugmentedDeflate | null;
  _inflate: IAugmentedInflate | null;
  constructor(options?: IPerMessageDeflateOptions);
  /** RFC 7692 extension token. */
  static get extensionName(): string;
  /** Create an extension negotiation offer. */
  offer(): IFormatParams;
  /** Accept an extension negotiation offer/response. */
  accept(configurations: IExtensionParams[]): INormalizedExtensionParams;
  /** Releases all resources used by the extension. */
  cleanup(): void;
  /** Accept an extension negotiation offer (server-side). */
  private acceptAsServer;
  /** Accept the extension negotiation response (client-side). */
  private acceptAsClient;
  /**
   * Reduce parser arrays to scalars and validate each parameter name and
   * value per RFC 7692 §7.
   */
  private normalizeParams;
  /** Decompress data. Concurrency-limited. */
  decompress(data: Buffer, fin: boolean, callback: IZlibCallback): void;
  /**
   * Compress data. Concurrency-limited.
   *
   * Strings are passed through to the underlying zlib `DeflateRaw` stream,
   * which encodes them as UTF-8 before deflating (matching how the
   * websocket sender handles them).
   */
  compress(data: Buffer | string, fin: boolean, callback: IZlibCallback): void;
  /** Decompress data. */
  private _decompress;
  /** Compress data. */
  private _compress;
}
export {};
