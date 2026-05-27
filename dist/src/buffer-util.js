import { EMPTY_BUFFER } from "./constants.js";
const FastBuffer = Buffer[Symbol.species];
/**
 * Merge an array of buffers into a single new buffer.
 *
 * `totalLength` is the sum of `list[i].length` and is supplied by the caller
 * so we can do a single allocation; if the running offset comes up short
 * (e.g. because a trailing buffer was empty) we slice the underlying memory
 * to the actual length.
 */
export function concat(list, totalLength) {
  if (list.length === 0) {
    return EMPTY_BUFFER;
  }
  if (list.length === 1) {
    return list[0];
  }
  const target = Buffer.allocUnsafe(totalLength);
  let offset = 0;
  for (const buf of list) {
    target.set(buf, offset);
    offset += buf.length;
  }
  if (offset < totalLength) {
    return new FastBuffer(target.buffer, target.byteOffset, offset);
  }
  return target;
}
/**
 * Pure-JS XOR mask. The native `bufferutil.mask` is faster past ~48 bytes
 * but the overhead of crossing the JS/C++ boundary makes the JS path the
 * winner for short payloads, so the public `mask` chooses between them.
 */
function jsMask(source, mask, output, offset, length) {
  for (let i = 0; i < length; i += 1) {
    output[offset + i] = source[i] ^ mask[i & 3];
  }
}
/** Pure-JS in-place XOR unmask. */
function jsUnmask(buffer, mask) {
  for (let i = 0; i < buffer.length; i += 1) {
    buffer[i] ^= mask[i & 3];
  }
}
async function pickMaskFns() {
  // Match upstream behavior: any non-empty value opts out.
  if (
    typeof process.env.WS_NO_BUFFER_UTIL === "string" &&
    process.env.WS_NO_BUFFER_UTIL.length > 0
  ) {
    return { mask: jsMask, unmask: jsUnmask };
  }
  try {
    const bufferUtil = await import("bufferutil");
    return {
      mask(source, mask, output, offset, length) {
        if (length < 48) {
          jsMask(source, mask, output, offset, length);
        } else {
          bufferUtil.mask(source, mask, output, offset, length);
        }
      },
      unmask(buffer, mask) {
        if (buffer.length < 32) {
          jsUnmask(buffer, mask);
        } else {
          bufferUtil.unmask(buffer, mask);
        }
      },
    };
  } catch {
    return { mask: jsMask, unmask: jsUnmask };
  }
}
export const { mask, unmask } = await pickMaskFns();
/**
 * View a `Buffer` as a plain `ArrayBuffer`. Returns the underlying buffer
 * directly when it spans the whole region, otherwise slices a copy.
 */
export function toArrayBuffer(buf) {
  if (buf.length === buf.buffer.byteLength) {
    return buf.buffer;
  }
  return buf.buffer.slice(buf.byteOffset, buf.byteOffset + buf.length);
}
const toBufferImpl = function toBuffer(data) {
  toBufferImpl.readOnly = true;
  if (Buffer.isBuffer(data)) {
    return data;
  }
  if (data instanceof ArrayBuffer) {
    return new FastBuffer(data);
  }
  if (ArrayBuffer.isView(data)) {
    return new FastBuffer(data.buffer, data.byteOffset, data.byteLength);
  }
  toBufferImpl.readOnly = false;
  return Buffer.from(data);
};
toBufferImpl.readOnly = false;
export const toBuffer = toBufferImpl;
