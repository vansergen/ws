/* eslint-disable @typescript-eslint/no-floating-promises */
import { deepStrictEqual, throws } from "node:assert";
import { describe, test } from "node:test";
import { format, parse } from "../src/extension.js";

describe("extension", () => {
  describe("parse", () => {
    test("parses a single extension", () => {
      deepStrictEqual(parse("foo"), {
        foo: [{ __proto__: null }],
        __proto__: null,
      });
    });

    test("parses params", () => {
      deepStrictEqual(parse("foo;bar;baz=1;bar=2"), {
        foo: [{ bar: [true, "2"], baz: ["1"], __proto__: null }],
        __proto__: null,
      });
    });

    test("parses multiple extensions", () => {
      deepStrictEqual(parse("foo,bar;baz,foo;baz"), {
        foo: [{ __proto__: null }, { baz: [true], __proto__: null }],
        bar: [{ baz: [true], __proto__: null }],
        __proto__: null,
      });
    });

    test("parses quoted params", () => {
      deepStrictEqual(parse('foo;bar="hi"'), {
        foo: [{ bar: ["hi"], __proto__: null }],
        __proto__: null,
      });
      deepStrictEqual(parse('foo;bar="\\0"'), {
        foo: [{ bar: ["0"], __proto__: null }],
        __proto__: null,
      });
      deepStrictEqual(parse('foo;bar="b\\a\\z"'), {
        foo: [{ bar: ["baz"], __proto__: null }],
        __proto__: null,
      });
      deepStrictEqual(parse('foo;bar="b\\az";bar'), {
        foo: [{ bar: ["baz", true], __proto__: null }],
        __proto__: null,
      });
      throws(
        () => parse('foo;bar="baz"qux'),
        /^SyntaxError: Unexpected character at index 13$/u,
      );
      throws(
        () => parse('foo;bar="baz" qux'),
        /^SyntaxError: Unexpected character at index 14$/u,
      );
    });

    test("works with names that match `Object.prototype` property names", () => {
      deepStrictEqual(parse("hasOwnProperty, toString"), {
        hasOwnProperty: [{ __proto__: null }],
        toString: [{ __proto__: null }],
        __proto__: null,
      });
      deepStrictEqual(parse("foo;constructor"), {
        foo: [{ constructor: [true], __proto__: null }],
        __proto__: null,
      });
    });

    test("ignores the optional white spaces", () => {
      const header = 'foo; bar\t; \tbaz=1\t ;  bar="1"\t\t, \tqux\t ;norf';
      deepStrictEqual(parse(header), {
        foo: [{ bar: [true, "1"], baz: ["1"], __proto__: null }],
        qux: [{ norf: [true], __proto__: null }],
        __proto__: null,
      });
    });

    test("throws if a name is empty", () => {
      const cases: [string, number][] = [
        [",", 0],
        ["foo,,", 4],
        ["foo,  ,", 6],
        ["foo;=", 4],
        ["foo; =", 5],
        ["foo;;", 4],
        ["foo; ;", 5],
        ["foo;bar=,", 8],
        ['foo;bar=""', 9],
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

    test("throws if a white space is misplaced", () => {
      const cases: [string, number][] = [
        [" foo", 0],
        ["f oo", 2],
        ["foo;ba r", 7],
        ["foo;bar =", 8],
        ["foo;bar= ", 8],
        ["foo;bar=ba z", 11],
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

    test("throws if a token contains invalid characters", () => {
      const cases: [string, number][] = [
        ["f@o", 1],
        ["f\\oo", 1],
        ['"foo"', 0],
        ['f"oo"', 1],
        ["foo;b@r", 5],
        ["foo;b\\ar", 5],
        ['foo;"bar"', 4],
        ['foo;b"ar"', 5],
        ["foo;bar=b@z", 9],
        ["foo;bar=b\\az ", 9],
        ['foo;bar="b@z"', 10],
        ['foo;bar="baz;"', 12],
        ['foo;bar=b"az"', 9],
        ['foo;bar="\\\\"', 10],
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
      const cases = [
        "",
        "foo ",
        "foo\t",
        "foo, ",
        "foo;",
        "foo;bar ",
        "foo;bar,",
        "foo;bar; ",
        "foo;bar=",
        'foo;bar="baz',
        'foo;bar="1\\',
        'foo;bar="baz" ',
      ];
      for (const input of cases) {
        throws(() => parse(input), /^SyntaxError: Unexpected end of input$/u);
      }
    });
  });

  describe("format", () => {
    test("formats a single extension", () => {
      deepStrictEqual(format({ foo: {} }), "foo");
    });

    test("formats params", () => {
      deepStrictEqual(
        format({ foo: { bar: [true, 2], baz: 1 } }),
        "foo; bar; bar=2; baz=1",
      );
    });

    test("formats multiple extensions", () => {
      deepStrictEqual(
        format({ foo: [{}, { baz: true }], bar: { baz: true } }),
        "foo, foo; baz, bar; baz",
      );
    });
  });
});
