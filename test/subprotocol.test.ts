/* eslint-disable @typescript-eslint/no-floating-promises */
import { deepStrictEqual, throws } from "node:assert";
import { describe, test } from "node:test";
import { parse } from "../src/subprotocol.js";

describe("subprotocol", () => {
  describe("parse", () => {
    test("parses a single subprotocol", () => {
      deepStrictEqual(parse("foo"), new Set(["foo"]));
    });

    test("parses multiple subprotocols", () => {
      deepStrictEqual(parse("foo,bar,baz"), new Set(["foo", "bar", "baz"]));
    });

    test("ignores the optional white spaces", () => {
      const header = "foo , bar\t, \tbaz\t ,  qux\t\t,norf";
      deepStrictEqual(
        parse(header),
        new Set(["foo", "bar", "baz", "qux", "norf"]),
      );
    });

    test("throws if a subprotocol is empty", () => {
      const cases: [string, number][] = [
        [",", 0],
        ["foo,,", 4],
        ["foo,  ,", 6],
      ];
      for (const [input, index] of cases) {
        throws(
          () => parse(input),
          new RegExp(
            `^SyntaxError: Unexpected character at index ${index}$`,
            "u",
          ),
        );
      }
    });

    test("throws if a subprotocol is duplicated", () => {
      for (const header of ["foo,foo,bar", "foo,bar,foo"]) {
        throws(
          () => parse(header),
          /^SyntaxError: The "foo" subprotocol is duplicated$/u,
        );
      }
    });

    test("throws if a white space is misplaced", () => {
      const cases: [string, number][] = [
        ["f oo", 2],
        [" foo", 0],
      ];
      for (const [input, index] of cases) {
        throws(
          () => parse(input),
          new RegExp(
            `^SyntaxError: Unexpected character at index ${index}$`,
            "u",
          ),
        );
      }
    });

    test("throws if a subprotocol contains invalid characters", () => {
      const cases: [string, number][] = [
        ["f@o", 1],
        ["f\\oo", 1],
        ["foo,b@r", 5],
      ];
      for (const [input, index] of cases) {
        throws(
          () => parse(input),
          new RegExp(
            `^SyntaxError: Unexpected character at index ${index}$`,
            "u",
          ),
        );
      }
    });

    test("throws if the header value ends prematurely", () => {
      for (const header of ["foo ", "foo, ", "foo,bar ", "foo,bar,"]) {
        throws(() => parse(header), /^SyntaxError: Unexpected end of input$/u);
      }
    });
  });
});
