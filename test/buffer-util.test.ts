/* eslint-disable @typescript-eslint/no-floating-promises */
import { deepStrictEqual, ok } from "node:assert";
import { describe, test } from "node:test";
import {
  concat,
  mask,
  toArrayBuffer,
  toBuffer,
  unmask,
} from "../src/buffer-util.js";
import { EMPTY_BUFFER } from "../src/constants.js";

describe("bufferUtil", () => {
  describe("concat", () => {
    test("returns the shared empty buffer for an empty list", () => {
      deepStrictEqual(concat([], 0), EMPTY_BUFFER);
    });

    test("returns the sole input unchanged for a one-element list", () => {
      const buf = Buffer.from([1, 2, 3]);
      deepStrictEqual(concat([buf], 3), buf);
    });

    test("never returns uninitialized data", () => {
      const buf = concat([Buffer.from([1, 2]), Buffer.from([3, 4])], 6);
      ok(buf.equals(Buffer.from([1, 2, 3, 4])));
    });

    test("concatenates correctly when the total matches exactly", () => {
      const buf = concat([Buffer.from([1, 2]), Buffer.from([3, 4])], 4);
      ok(buf.equals(Buffer.from([1, 2, 3, 4])));
    });
  });

  describe("mask / unmask", () => {
    const key = Buffer.from([0x37, 0xfa, 0x21, 0x3d]);

    test("masking then unmasking restores the original payload", () => {
      const original = Buffer.from("Hello, WebSocket world!");
      const output = Buffer.alloc(original.length);
      mask(original, key, output, 0, original.length);
      ok(!output.equals(original), "mask should mutate the bytes");
      unmask(output, key);
      ok(output.equals(original));
    });

    test("supports short payloads that take the JS fast-path", () => {
      const short = Buffer.from([1, 2]);
      const out = Buffer.alloc(2);
      mask(short, key, out, 0, 2);
      deepStrictEqual(out[0], 1 ^ key[0]);
      deepStrictEqual(out[1], 2 ^ key[1]);
    });

    test("supports long payloads that may exercise the native path", () => {
      const long = Buffer.alloc(256, 0xab);
      const out = Buffer.alloc(256);
      mask(long, key, out, 0, long.length);
      unmask(out, key);
      ok(out.equals(long));
    });
  });

  describe("toArrayBuffer", () => {
    test("returns the underlying ArrayBuffer when the view spans it", () => {
      const buf = Buffer.from([1, 2, 3, 4]);
      const ab = toArrayBuffer(buf);
      deepStrictEqual(new Uint8Array(ab), new Uint8Array([1, 2, 3, 4]));
    });

    test("slices a copy when the view is a sub-region", () => {
      const parent = Buffer.from([1, 2, 3, 4, 5, 6]);
      const view = parent.subarray(1, 4);
      const ab = toArrayBuffer(view);
      deepStrictEqual(ab.byteLength, 3);
      deepStrictEqual(new Uint8Array(ab), new Uint8Array([2, 3, 4]));
    });
  });

  describe("toBuffer", () => {
    test("aliases an existing Buffer and reports readOnly=true", () => {
      const input = Buffer.from([1, 2, 3]);
      const out = toBuffer(input);
      deepStrictEqual(out, input);
      deepStrictEqual(toBuffer.readOnly, true);
    });

    test("aliases a TypedArray and reports readOnly=true", () => {
      const view = new Uint8Array([1, 2, 3]);
      const out = toBuffer(view);
      ok(out.equals(Buffer.from([1, 2, 3])));
      deepStrictEqual(toBuffer.readOnly, true);
    });

    test("aliases an ArrayBuffer and reports readOnly=true", () => {
      const ab = new ArrayBuffer(3);
      new Uint8Array(ab).set([1, 2, 3]);
      const out = toBuffer(ab);
      ok(out.equals(Buffer.from([1, 2, 3])));
      deepStrictEqual(toBuffer.readOnly, true);
    });

    test("copies a string and reports readOnly=false", () => {
      const out = toBuffer("abc");
      ok(out.equals(Buffer.from("abc")));
      deepStrictEqual(toBuffer.readOnly, false);
    });
  });
});
