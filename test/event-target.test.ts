/* eslint-disable @typescript-eslint/no-floating-promises */
import { ok, strictEqual } from "node:assert";
import { describe, test } from "node:test";
import {
  CloseEvent,
  ErrorEvent,
  Event,
  MessageEvent,
} from "../src/event-target.js";

function expectGetterOnly(proto: object, property: string): void {
  const descriptor = Object.getOwnPropertyDescriptor(proto, property);
  ok(descriptor, `descriptor for ${property} should exist`);
  strictEqual(descriptor.configurable, true);
  strictEqual(descriptor.enumerable, true);
  strictEqual(typeof descriptor.get, "function");
  strictEqual(typeof descriptor.set, "undefined");
}

describe("Event", () => {
  test("constructor takes a `type` argument", () => {
    strictEqual(new Event("foo").type, "foo");
  });

  test("target is enumerable and configurable getter-only", () => {
    expectGetterOnly(Event.prototype, "target");
  });

  test("target defaults to `null`", () => {
    strictEqual(new Event("foo").target, null);
  });

  test("type is enumerable and configurable getter-only", () => {
    expectGetterOnly(Event.prototype, "type");
  });
});

describe("CloseEvent", () => {
  test("inherits from `Event`", () => {
    ok(CloseEvent.prototype instanceof Event);
  });

  test("constructor takes a `type` argument", () => {
    strictEqual(new CloseEvent("foo").type, "foo");
  });

  test("constructor takes an optional `options` argument", () => {
    const event = new CloseEvent("close", {
      code: 1000,
      reason: "foo",
      wasClean: true,
    });
    strictEqual(event.type, "close");
    strictEqual(event.code, 1000);
    strictEqual(event.reason, "foo");
    strictEqual(event.wasClean, true);
  });

  test("code is enumerable and configurable getter-only", () => {
    expectGetterOnly(CloseEvent.prototype, "code");
  });
  test("code defaults to 0", () => {
    strictEqual(new CloseEvent("close").code, 0);
  });
  test("reason is enumerable and configurable getter-only", () => {
    expectGetterOnly(CloseEvent.prototype, "reason");
  });
  test("reason defaults to an empty string", () => {
    strictEqual(new CloseEvent("close").reason, "");
  });
  test("wasClean is enumerable and configurable getter-only", () => {
    expectGetterOnly(CloseEvent.prototype, "wasClean");
  });
  test("wasClean defaults to false", () => {
    strictEqual(new CloseEvent("close").wasClean, false);
  });
});

describe("ErrorEvent", () => {
  test("inherits from `Event`", () => {
    ok(ErrorEvent.prototype instanceof Event);
  });

  test("constructor takes a `type` argument", () => {
    strictEqual(new ErrorEvent("foo").type, "foo");
  });

  test("constructor takes an optional `options` argument", () => {
    const error = new Error("Oops");
    const event = new ErrorEvent("error", { error, message: error.message });
    strictEqual(event.type, "error");
    strictEqual(event.error, error);
    strictEqual(event.message, error.message);
  });

  test("error is enumerable and configurable getter-only", () => {
    expectGetterOnly(ErrorEvent.prototype, "error");
  });
  test("error defaults to `null`", () => {
    strictEqual(new ErrorEvent("error").error, null);
  });
  test("message is enumerable and configurable getter-only", () => {
    expectGetterOnly(ErrorEvent.prototype, "message");
  });
  test("message defaults to an empty string", () => {
    strictEqual(new ErrorEvent("error").message, "");
  });
});

describe("MessageEvent", () => {
  test("inherits from `Event`", () => {
    ok(MessageEvent.prototype instanceof Event);
  });

  test("constructor takes a `type` argument", () => {
    strictEqual(new MessageEvent("foo").type, "foo");
  });

  test("constructor takes an optional `options` argument", () => {
    const event = new MessageEvent("message", { data: "bar" });
    strictEqual(event.type, "message");
    strictEqual(event.data, "bar");
  });

  test("data is enumerable and configurable getter-only", () => {
    expectGetterOnly(MessageEvent.prototype, "data");
  });
  test("data defaults to `null`", () => {
    strictEqual(new MessageEvent("message").data, null);
  });
});
