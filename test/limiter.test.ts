/* eslint-disable @typescript-eslint/no-floating-promises */
import { deepStrictEqual } from "node:assert";
import { describe, test } from "node:test";
import { Limiter } from "../src/limiter.js";

describe("Limiter", () => {
  describe("constructor", () => {
    test("treats falsy/non-positive `concurrency` as Infinity", () => {
      deepStrictEqual(new Limiter(0).concurrency, Infinity);
      deepStrictEqual(new Limiter(-1).concurrency, Infinity);
      deepStrictEqual(new Limiter().concurrency, Infinity);
    });

    test("preserves a positive `concurrency`", () => {
      deepStrictEqual(new Limiter(5).concurrency, 5);
    });
  });

  describe("#run", () => {
    test("limits the number of jobs allowed to run concurrently", async () =>
      new Promise<void>((resolve) => {
        const limiter = new Limiter(1);

        limiter.add((callback) => {
          setImmediate(() => {
            callback();
            deepStrictEqual(limiter.jobs.length, 0);
            deepStrictEqual(limiter.pending, 1);
          });
        });

        limiter.add((callback) => {
          setImmediate(() => {
            callback();
            deepStrictEqual(limiter.pending, 0);
            resolve();
          });
        });

        deepStrictEqual(limiter.jobs.length, 1);
      }));
  });
});
