/* eslint-disable @typescript-eslint/no-floating-promises, @typescript-eslint/no-non-null-assertion, curly */
import { deepStrictEqual, ok, strictEqual, throws } from "node:assert";
import { describe, test } from "node:test";
import { parse } from "../src/extension.js";
import { PerMessageDeflate } from "../src/permessage-deflate.js";

describe("PerMessageDeflate", () => {
  describe("#offer", () => {
    test("creates an offer", () => {
      const perMessageDeflate = new PerMessageDeflate();
      deepStrictEqual(perMessageDeflate.offer(), {
        client_max_window_bits: true,
      });
    });

    test("uses the configuration options", () => {
      const perMessageDeflate = new PerMessageDeflate({
        serverNoContextTakeover: true,
        clientNoContextTakeover: true,
        serverMaxWindowBits: 10,
        clientMaxWindowBits: 11,
      });

      deepStrictEqual(perMessageDeflate.offer(), {
        server_no_context_takeover: true,
        client_no_context_takeover: true,
        server_max_window_bits: 10,
        client_max_window_bits: 11,
      });
    });
  });

  describe("#accept", () => {
    test("throws an error if a parameter has multiple values", () => {
      const perMessageDeflate = new PerMessageDeflate();
      const extensions = parse(
        "permessage-deflate; server_no_context_takeover; server_no_context_takeover",
      );

      throws(
        () => perMessageDeflate.accept(extensions["permessage-deflate"]),
        /^Error: Parameter "server_no_context_takeover" must have only a single value$/u,
      );
    });

    test("throws an error if a parameter has an invalid name", () => {
      const perMessageDeflate = new PerMessageDeflate();
      const extensions = parse("permessage-deflate;foo");

      throws(
        () => perMessageDeflate.accept(extensions["permessage-deflate"]),
        /^Error: Unknown parameter "foo"$/u,
      );
    });

    test("throws an error if client_no_context_takeover has a value", () => {
      const perMessageDeflate = new PerMessageDeflate();
      const extensions = parse(
        "permessage-deflate; client_no_context_takeover=10",
      );

      throws(
        () => perMessageDeflate.accept(extensions["permessage-deflate"]),
        /^TypeError: Invalid value for parameter "client_no_context_takeover": 10$/u,
      );
    });

    test("throws an error if server_no_context_takeover has a value", () => {
      const perMessageDeflate = new PerMessageDeflate();
      const extensions = parse(
        "permessage-deflate; server_no_context_takeover=10",
      );

      throws(
        () => perMessageDeflate.accept(extensions["permessage-deflate"]),
        /^TypeError: Invalid value for parameter "server_no_context_takeover": 10$/u,
      );
    });

    test("throws an error if server_max_window_bits has an invalid value", () => {
      const perMessageDeflate = new PerMessageDeflate();

      throws(
        () =>
          perMessageDeflate.accept(
            parse("permessage-deflate; server_max_window_bits=7")[
              "permessage-deflate"
            ],
          ),
        /^TypeError: Invalid value for parameter "server_max_window_bits": 7$/u,
      );

      throws(
        () =>
          perMessageDeflate.accept(
            parse("permessage-deflate; server_max_window_bits")[
              "permessage-deflate"
            ],
          ),
        /^TypeError: Invalid value for parameter "server_max_window_bits": true$/u,
      );
    });

    describe("As server", () => {
      test("accepts an offer with no parameters", () => {
        const perMessageDeflate = new PerMessageDeflate({ isServer: true });
        deepStrictEqual(perMessageDeflate.accept([{}]), {});
      });

      test("accepts an offer with parameters", () => {
        const perMessageDeflate = new PerMessageDeflate({ isServer: true });
        const extensions = parse(
          "permessage-deflate; server_no_context_takeover; " +
            "client_no_context_takeover; server_max_window_bits=10; " +
            "client_max_window_bits=11",
        );

        deepStrictEqual(
          perMessageDeflate.accept(extensions["permessage-deflate"]),
          {
            server_no_context_takeover: true,
            client_no_context_takeover: true,
            server_max_window_bits: 10,
            client_max_window_bits: 11,
          },
        );
      });

      test("prefers the configuration options", () => {
        const perMessageDeflate = new PerMessageDeflate({
          serverNoContextTakeover: true,
          clientNoContextTakeover: true,
          serverMaxWindowBits: 12,
          clientMaxWindowBits: 11,
          isServer: true,
        });
        const extensions = parse(
          "permessage-deflate; server_max_window_bits=14; client_max_window_bits=13",
        );

        deepStrictEqual(
          perMessageDeflate.accept(extensions["permessage-deflate"]),
          {
            server_no_context_takeover: true,
            client_no_context_takeover: true,
            server_max_window_bits: 12,
            client_max_window_bits: 11,
          },
        );
      });

      test("accepts the first supported offer", () => {
        const perMessageDeflate = new PerMessageDeflate({
          isServer: true,
          serverMaxWindowBits: 11,
        });
        const extensions = parse(
          "permessage-deflate; server_max_window_bits=10, permessage-deflate",
        );

        deepStrictEqual(
          perMessageDeflate.accept(extensions["permessage-deflate"]),
          { server_max_window_bits: 11 },
        );
      });

      test("throws an error if server_no_context_takeover is unsupported", () => {
        const perMessageDeflate = new PerMessageDeflate({
          isServer: true,
          serverNoContextTakeover: false,
        });
        const extensions = parse(
          "permessage-deflate; server_no_context_takeover",
        );

        throws(
          () => perMessageDeflate.accept(extensions["permessage-deflate"]),
          /^Error: None of the extension offers can be accepted$/u,
        );
      });

      test("throws an error if server_max_window_bits is unsupported", () => {
        const perMessageDeflate = new PerMessageDeflate({
          isServer: true,
          serverMaxWindowBits: false,
        });
        const extensions = parse(
          "permessage-deflate; server_max_window_bits=10",
        );

        throws(
          () => perMessageDeflate.accept(extensions["permessage-deflate"]),
          /^Error: None of the extension offers can be accepted$/u,
        );
      });

      test("throws an error if server_max_window_bits is less than configuration", () => {
        const perMessageDeflate = new PerMessageDeflate({
          isServer: true,
          serverMaxWindowBits: 11,
        });
        const extensions = parse(
          "permessage-deflate; server_max_window_bits=10",
        );

        throws(
          () => perMessageDeflate.accept(extensions["permessage-deflate"]),
          /^Error: None of the extension offers can be accepted$/u,
        );
      });

      test("throws an error if client_max_window_bits is unsupported on client", () => {
        const perMessageDeflate = new PerMessageDeflate({
          isServer: true,
          clientMaxWindowBits: 10,
        });
        const extensions = parse("permessage-deflate");

        throws(
          () => perMessageDeflate.accept(extensions["permessage-deflate"]),
          /^Error: None of the extension offers can be accepted$/u,
        );
      });

      test("throws an error if client_max_window_bits has an invalid value", () => {
        const perMessageDeflate = new PerMessageDeflate({ isServer: true });

        const extensions = parse(
          "permessage-deflate; client_max_window_bits=16",
        );
        throws(
          () => perMessageDeflate.accept(extensions["permessage-deflate"]),
          /^TypeError: Invalid value for parameter "client_max_window_bits": 16$/u,
        );
      });
    });

    describe("As client", () => {
      test("accepts a response with no parameters", () => {
        const perMessageDeflate = new PerMessageDeflate({});
        deepStrictEqual(perMessageDeflate.accept([{}]), {});
      });

      test("accepts a response with parameters", () => {
        const perMessageDeflate = new PerMessageDeflate({});
        const extensions = parse(
          "permessage-deflate; server_no_context_takeover; " +
            "client_no_context_takeover; server_max_window_bits=10; " +
            "client_max_window_bits=11",
        );

        deepStrictEqual(
          perMessageDeflate.accept(extensions["permessage-deflate"]),
          {
            server_no_context_takeover: true,
            client_no_context_takeover: true,
            server_max_window_bits: 10,
            client_max_window_bits: 11,
          },
        );
      });

      test("throws an error if client_no_context_takeover is unsupported", () => {
        const perMessageDeflate = new PerMessageDeflate({
          clientNoContextTakeover: false,
        });
        const extensions = parse(
          "permessage-deflate; client_no_context_takeover",
        );

        throws(
          () => perMessageDeflate.accept(extensions["permessage-deflate"]),
          /^Error: Unexpected parameter "client_no_context_takeover"$/u,
        );
      });

      test("throws an error if client_max_window_bits is unsupported", () => {
        const perMessageDeflate = new PerMessageDeflate({
          clientMaxWindowBits: false,
        });
        const extensions = parse(
          "permessage-deflate; client_max_window_bits=10",
        );

        throws(
          () => perMessageDeflate.accept(extensions["permessage-deflate"]),
          /^Error: Unexpected or invalid parameter "client_max_window_bits"$/u,
        );
      });

      test("throws an error if client_max_window_bits is greater than configuration", () => {
        const perMessageDeflate = new PerMessageDeflate({
          clientMaxWindowBits: 10,
        });
        const extensions = parse(
          "permessage-deflate; client_max_window_bits=11",
        );

        throws(
          () => perMessageDeflate.accept(extensions["permessage-deflate"]),
          /^Error: Unexpected or invalid parameter "client_max_window_bits"$/u,
        );
      });

      test("throws an error if client_max_window_bits has an invalid value", () => {
        const perMessageDeflate = new PerMessageDeflate();

        throws(
          () =>
            perMessageDeflate.accept(
              parse("permessage-deflate; client_max_window_bits=16")[
                "permessage-deflate"
              ],
            ),
          /^TypeError: Invalid value for parameter "client_max_window_bits": 16$/u,
        );

        throws(
          () =>
            perMessageDeflate.accept(
              parse("permessage-deflate; client_max_window_bits")[
                "permessage-deflate"
              ],
            ),
          /^TypeError: Invalid value for parameter "client_max_window_bits": true$/u,
        );
      });

      test("uses the config value if client_max_window_bits is not specified", () => {
        const perMessageDeflate = new PerMessageDeflate({
          clientMaxWindowBits: 10,
        });

        deepStrictEqual(perMessageDeflate.accept([{}]), {
          client_max_window_bits: 10,
        });
      });
    });
  });

  describe("#compress and #decompress", () => {
    test("works with unfragmented messages", async () => {
      const perMessageDeflate = new PerMessageDeflate();
      const buf = Buffer.from([1, 2, 3]);

      perMessageDeflate.accept([{}]);
      const compressed = await new Promise<Buffer>((resolve, reject) => {
        perMessageDeflate.compress(buf, true, (err, data) => {
          if (err) reject(err);
          else resolve(data!);
        });
      });
      const decompressed = await new Promise<Buffer>((resolve, reject) => {
        perMessageDeflate.decompress(compressed, true, (err, data) => {
          if (err) reject(err);
          else resolve(data!);
        });
      });
      ok(decompressed.equals(buf));
    });

    test("works with fragmented messages", async () => {
      const perMessageDeflate = new PerMessageDeflate();
      const buf = Buffer.from([1, 2, 3, 4]);

      perMessageDeflate.accept([{}]);

      const c1 = await new Promise<Buffer>((resolve, reject) => {
        perMessageDeflate.compress(buf.subarray(0, 2), false, (err, data) => {
          if (err) reject(err);
          else resolve(data!);
        });
      });
      const c2 = await new Promise<Buffer>((resolve, reject) => {
        perMessageDeflate.compress(buf.subarray(2), true, (err, data) => {
          if (err) reject(err);
          else resolve(data!);
        });
      });
      const d1 = await new Promise<Buffer>((resolve, reject) => {
        perMessageDeflate.decompress(c1, false, (err, data) => {
          if (err) reject(err);
          else resolve(data!);
        });
      });
      const d2 = await new Promise<Buffer>((resolve, reject) => {
        perMessageDeflate.decompress(c2, true, (err, data) => {
          if (err) reject(err);
          else resolve(data!);
        });
      });
      ok(Buffer.concat([d1, d2]).equals(buf));
    });

    test("works with the negotiated parameters", async () => {
      const perMessageDeflate = new PerMessageDeflate({
        zlibDeflateOptions: { memLevel: 5, level: 9 },
      });
      const extensions = parse(
        "permessage-deflate; server_no_context_takeover; " +
          "client_no_context_takeover; server_max_window_bits=10; " +
          "client_max_window_bits=11",
      );
      const buf = Buffer.from("Some compressible data, it's compressible.");

      perMessageDeflate.accept(extensions["permessage-deflate"]);

      const compressed = await new Promise<Buffer>((resolve, reject) => {
        perMessageDeflate.compress(buf, true, (err, data) => {
          if (err) reject(err);
          else resolve(data!);
        });
      });
      const decompressed = await new Promise<Buffer>((resolve, reject) => {
        perMessageDeflate.decompress(compressed, true, (err, data) => {
          if (err) reject(err);
          else resolve(data!);
        });
      });
      ok(decompressed.equals(buf));
    });

    test("honors the `level` option", async () => {
      const lev0 = new PerMessageDeflate({ zlibDeflateOptions: { level: 0 } });
      const lev9 = new PerMessageDeflate({ zlibDeflateOptions: { level: 9 } });
      const extensionStr =
        "permessage-deflate; server_no_context_takeover; " +
        "client_no_context_takeover; server_max_window_bits=10; " +
        "client_max_window_bits=11";
      const buf = Buffer.from("Some compressible data, it's compressible.");

      lev0.accept(parse(extensionStr)["permessage-deflate"]);
      lev9.accept(parse(extensionStr)["permessage-deflate"]);

      const compress = async (
        pmd: PerMessageDeflate,
        input: Buffer,
      ): Promise<Buffer> =>
        new Promise((resolve, reject) => {
          pmd.compress(input, true, (err, data) => {
            if (err) reject(err);
            else resolve(data!);
          });
        });
      const decompress = async (
        pmd: PerMessageDeflate,
        input: Buffer,
      ): Promise<Buffer> =>
        new Promise((resolve, reject) => {
          pmd.decompress(input, true, (err, data) => {
            if (err) reject(err);
            else resolve(data!);
          });
        });

      const c1 = await compress(lev0, buf);
      const d1 = await decompress(lev0, c1);
      const c2 = await compress(lev9, buf);
      const d2 = await decompress(lev9, c2);

      ok(c1.length > buf.length);
      ok(c2.length < buf.length);
      ok(d1.equals(buf));
      ok(d2.equals(buf));
    });

    test("doesn't use context takeover if not allowed", async () => {
      const perMessageDeflate = new PerMessageDeflate({ isServer: true });
      const extensions = parse("permessage-deflate;server_no_context_takeover");
      const buf = Buffer.from("foofoo");

      perMessageDeflate.accept(extensions["permessage-deflate"]);

      const compress = async (input: Buffer): Promise<Buffer> =>
        new Promise((resolve, reject) => {
          perMessageDeflate.compress(input, true, (err, data) => {
            if (err) reject(err);
            else resolve(data!);
          });
        });
      const decompress = async (input: Buffer): Promise<Buffer> =>
        new Promise((resolve, reject) => {
          perMessageDeflate.decompress(input, true, (err, data) => {
            if (err) reject(err);
            else resolve(data!);
          });
        });

      const c1 = await compress(buf);
      const d1 = await decompress(c1);
      ok(d1.equals(buf));

      const c2 = await compress(d1);
      strictEqual(c2.length, c1.length);
      const d2 = await decompress(c2);
      ok(d2.equals(buf));
    });

    test("uses context takeover if allowed", async () => {
      const perMessageDeflate = new PerMessageDeflate({ isServer: true });
      const extensions = parse("permessage-deflate");
      const buf = Buffer.from("foofoo");

      perMessageDeflate.accept(extensions["permessage-deflate"]);

      const compress = async (input: Buffer): Promise<Buffer> =>
        new Promise((resolve, reject) => {
          perMessageDeflate.compress(input, true, (err, data) => {
            if (err) reject(err);
            else resolve(data!);
          });
        });
      const decompress = async (input: Buffer): Promise<Buffer> =>
        new Promise((resolve, reject) => {
          perMessageDeflate.decompress(input, true, (err, data) => {
            if (err) reject(err);
            else resolve(data!);
          });
        });

      const c1 = await compress(buf);
      const d1 = await decompress(c1);
      ok(d1.equals(buf));

      const c2 = await compress(d1);
      ok(c2.length < c1.length);
      const d2 = await decompress(c2);
      ok(d2.equals(buf));
    });

    test("calls the callback when an error occurs (inflate)", async () => {
      const perMessageDeflate = new PerMessageDeflate();
      const data = Buffer.from("something invalid");

      perMessageDeflate.accept([{}]);
      await new Promise<void>((resolve) => {
        perMessageDeflate.decompress(data, true, (err) => {
          ok(err instanceof Error);
          strictEqual((err as Error & { code?: string }).code, "Z_DATA_ERROR");
          resolve();
        });
      });
    });

    test("calls the callback when `maxPayload` is exceeded (small input)", async () => {
      const perMessageDeflate = new PerMessageDeflate({
        isServer: false,
        maxPayload: 25,
      });
      const buf = Buffer.alloc(50, "A");

      perMessageDeflate.accept([{}]);
      const compressed = await new Promise<Buffer>((resolve, reject) => {
        perMessageDeflate.compress(buf, true, (err, data) => {
          if (err) reject(err);
          else resolve(data!);
        });
      });
      await new Promise<void>((resolve) => {
        perMessageDeflate.decompress(compressed, true, (err) => {
          ok(err instanceof RangeError);
          strictEqual(err.message, "Max payload size exceeded");
          resolve();
        });
      });
    });

    test("calls the callback when `maxPayload` is exceeded (large input)", async () => {
      const perMessageDeflate = new PerMessageDeflate({
        isServer: false,
        maxPayload: 25,
      });
      const buf = Buffer.alloc(1024 * 1024, "A");

      perMessageDeflate.accept([{}]);
      const compressed = await new Promise<Buffer>((resolve, reject) => {
        perMessageDeflate.compress(buf, true, (err, data) => {
          if (err) reject(err);
          else resolve(data!);
        });
      });
      await new Promise<void>((resolve) => {
        perMessageDeflate.decompress(compressed, true, (err) => {
          ok(err instanceof RangeError);
          strictEqual(err.message, "Max payload size exceeded");
          resolve();
        });
      });
    });

    test("calls the callback if the deflate stream is closed prematurely", async () => {
      const perMessageDeflate = new PerMessageDeflate();
      const buf = Buffer.from("A".repeat(50));

      perMessageDeflate.accept([{}]);
      const completed = new Promise<void>((resolve) => {
        perMessageDeflate.compress(buf, true, (err) => {
          ok(err instanceof Error);
          strictEqual(
            err.message,
            "The deflate stream was closed while data was being processed",
          );
          resolve();
        });
      });
      process.nextTick(() => {
        perMessageDeflate.cleanup();
      });
      await completed;
    });

    test("recreates the inflate stream if it ends", async () => {
      const perMessageDeflate = new PerMessageDeflate();
      const extensions = parse(
        "permessage-deflate; client_no_context_takeover; " +
          "server_no_context_takeover",
      );
      const buf = Buffer.from("33343236313533b7000000", "hex");
      const expected = Buffer.from("12345678");

      perMessageDeflate.accept(extensions["permessage-deflate"]);

      const round = async (): Promise<Buffer> =>
        new Promise((resolve, reject) => {
          perMessageDeflate.decompress(buf, true, (err, data) => {
            if (err) reject(err);
            else resolve(data!);
          });
        });

      ok((await round()).equals(expected));
      ok((await round()).equals(expected));
    });
  });
});
