/* eslint-disable no-underscore-dangle, @typescript-eslint/no-non-null-assertion */
// Adapted from
// https://github.com/nodejs/node/blob/c506660f3267/test/common/duplexpair.js
// Copyright Node.js contributors. All rights reserved. MIT License.
import { strict as assert } from "node:assert";
import { Duplex } from "node:stream";

const kCallback: unique symbol = Symbol("Callback");
const kOtherSide: unique symbol = Symbol("Other");

class DuplexSocket extends Duplex {
  public [kCallback]: ((err?: Error | null) => void) | null = null;
  public [kOtherSide]: DuplexSocket | null = null;

  public override _read(): void {
    const callback = this[kCallback];
    if (callback !== null) {
      this[kCallback] = null;
      callback();
    }
  }

  public override _write(
    chunk: Buffer,
    _encoding: BufferEncoding,
    callback: (err?: Error | null) => void,
  ): void {
    assert.notStrictEqual(this[kOtherSide], null);
    assert.strictEqual(this[kOtherSide]![kCallback], null);
    if (chunk.length === 0) {
      process.nextTick(callback);
    } else {
      this[kOtherSide]!.push(chunk);
      this[kOtherSide]![kCallback] = callback;
    }
  }

  public override _final(callback: (err?: Error | null) => void): void {
    this[kOtherSide]!.on("end", callback);
    this[kOtherSide]!.push(null);
  }
}

/** Returns two `Duplex` streams piped to each other. */
export function makeDuplexPair(): {
  clientSide: Duplex;
  serverSide: Duplex;
} {
  const clientSide = new DuplexSocket();
  const serverSide = new DuplexSocket();
  clientSide[kOtherSide] = serverSide;
  serverSide[kOtherSide] = clientSide;
  return { clientSide, serverSide };
}
