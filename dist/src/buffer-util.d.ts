/**
 * Merge an array of buffers into a single new buffer.
 *
 * `totalLength` is the sum of `list[i].length` and is supplied by the caller
 * so we can do a single allocation; if the running offset comes up short
 * (e.g. because a trailing buffer was empty) we slice the underlying memory
 * to the actual length.
 */
export declare function concat(
  list: readonly Buffer[],
  totalLength: number,
): Buffer;
/** Signature of both the pure-JS and native masking implementations. */
export type IMaskFn = (
  source: Buffer,
  mask: Buffer,
  output: Buffer,
  offset: number,
  length: number,
) => void;
/** Signature of both the pure-JS and native unmasking implementations. */
export type IUnmaskFn = (buffer: Buffer, mask: Buffer) => void;
export declare const mask: IMaskFn, unmask: IUnmaskFn;
/**
 * View a `Buffer` as a plain `ArrayBuffer`. Returns the underlying buffer
 * directly when it spans the whole region, otherwise slices a copy.
 */
export declare function toArrayBuffer(buf: Buffer): ArrayBuffer;
/**
 * Stateful flag set as a side-effect of `toBuffer()`: `true` when the
 * returned `Buffer` aliases the input (no copy was performed), `false`
 * when a copy was made via `Buffer.from(...)`.
 *
 * Callers read this immediately after invoking `toBuffer()` to decide
 * whether they may safely mutate the result (e.g. mask it in place).
 */
export interface IToBufferFn {
  (
    data: ArrayBufferLike | ArrayBufferView | string | readonly number[],
  ): Buffer;
  readOnly: boolean;
}
export declare const toBuffer: IToBufferFn;
