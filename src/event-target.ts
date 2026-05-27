/* eslint-disable no-underscore-dangle */
import type { EventEmitter } from "node:events";
import { kForOnEventAttribute, kListener } from "./constants.js";

const kCode = Symbol("kCode");
const kData = Symbol("kData");
const kError = Symbol("kError");
const kMessage = Symbol("kMessage");
const kReason = Symbol("kReason");
const kTarget = Symbol("kTarget");
const kType = Symbol("kType");
const kWasClean = Symbol("kWasClean");

/** DOM-style `Event` carrying just the event type and a back-reference to its dispatcher. */
export class Event {
  public [kTarget]: unknown;
  public [kType]: string;

  public constructor(type: string) {
    this[kTarget] = null;
    this[kType] = type;
  }

  public get target(): unknown {
    return this[kTarget];
  }

  public get type(): string {
    return this[kType];
  }
}
// Make accessors enumerable to match the upstream introspection behavior.
Object.defineProperty(Event.prototype, "target", { enumerable: true });
Object.defineProperty(Event.prototype, "type", { enumerable: true });

/** Options accepted by {@link CloseEvent}. */
export interface ICloseEventInit {
  code?: number;
  reason?: string;
  wasClean?: boolean;
}

/** DOM-style `CloseEvent`: status code + reason that closed the connection. */
export class CloseEvent extends Event {
  public [kCode]: number;
  public [kReason]: string;
  public [kWasClean]: boolean;

  public constructor(type: string, options: ICloseEventInit = {}) {
    super(type);
    this[kCode] = options.code ?? 0;
    this[kReason] = options.reason ?? "";
    this[kWasClean] = options.wasClean ?? false;
  }

  public get code(): number {
    return this[kCode];
  }
  public get reason(): string {
    return this[kReason];
  }
  public get wasClean(): boolean {
    return this[kWasClean];
  }
}
Object.defineProperty(CloseEvent.prototype, "code", { enumerable: true });
Object.defineProperty(CloseEvent.prototype, "reason", { enumerable: true });
Object.defineProperty(CloseEvent.prototype, "wasClean", { enumerable: true });

/** Options accepted by {@link ErrorEvent}. */
export interface IErrorEventInit {
  error?: unknown;
  message?: string;
}

/** DOM-style `ErrorEvent`: wraps an underlying error with a human-readable message. */
export class ErrorEvent extends Event {
  public [kError]: unknown;
  public [kMessage]: string;

  public constructor(type: string, options: IErrorEventInit = {}) {
    super(type);
    this[kError] = options.error ?? null;
    this[kMessage] = options.message ?? "";
  }

  public get error(): unknown {
    return this[kError];
  }
  public get message(): string {
    return this[kMessage];
  }
}
Object.defineProperty(ErrorEvent.prototype, "error", { enumerable: true });
Object.defineProperty(ErrorEvent.prototype, "message", { enumerable: true });

/** Options accepted by {@link MessageEvent}. */
export interface IMessageEventInit {
  data?: unknown;
}

/** DOM-style `MessageEvent`: arbitrary `data` payload received from the peer. */
export class MessageEvent extends Event {
  public [kData]: unknown;

  public constructor(type: string, options: IMessageEventInit = {}) {
    super(type);
    this[kData] = options.data ?? null;
  }

  public get data(): unknown {
    return this[kData];
  }
}
Object.defineProperty(MessageEvent.prototype, "data", { enumerable: true });

/**
 * Object-form listener supported alongside plain functions (DOM convention).
 */
export interface IHandleEventListener {
  handleEvent(event: Event): void;
}

/** Listener accepted by {@link IEventTarget#addEventListener}. */
export type IEventListener =
  | IHandleEventListener
  | ((event: Event) => void)
  | ((...args: unknown[]) => void);

/** Options accepted by {@link IEventTarget#addEventListener}. */
export interface IAddEventListenerOptions {
  once?: boolean;
  [kForOnEventAttribute]?: boolean;
}

/**
 * Internal wrapper installed on the EventEmitter, tagged with the original
 * listener (and a marker for `on*` attribute-style handlers) so that
 * `removeEventListener` can find it.
 */
interface IWrapper {
  (this: IEventTargetMixinHost, ...args: unknown[]): void;
  [kListener]?: IEventListener;
  [kForOnEventAttribute]?: boolean;
}

/**
 * Subset of Node's `EventEmitter` that the mixin requires its host to
 * implement. Stays narrow to keep the mixin reusable.
 */
export interface IEventTargetMixinHost extends EventEmitter {
  _closeFrameReceived?: boolean;
  _closeFrameSent?: boolean;
}

function isHandleEventListener(
  listener: IEventListener,
): listener is IHandleEventListener {
  return typeof listener === "object" && "handleEvent" in listener;
}

function callListener(
  listener: IEventListener,
  thisArg: unknown,
  event: Event,
): void {
  if (isHandleEventListener(listener)) {
    listener.handleEvent(event);
  } else {
    listener.call(thisArg, event);
  }
}

/**
 * Mixin that emulates the DOM `EventTarget` interface on top of Node's
 * `EventEmitter`. The host must implement {@link IEventTargetMixinHost}
 * (`listeners`, `on`, `once`, `removeListener`).
 */
export const EventTarget = {
  /** Register a listener. Mirrors `EventTarget.addEventListener`. */
  addEventListener(
    this: IEventTargetMixinHost,
    type: string,
    handler: IEventListener,
    options: IAddEventListenerOptions = {},
  ): void {
    for (const existing of this.listeners(type) as IWrapper[]) {
      if (
        options[kForOnEventAttribute] !== true &&
        existing[kListener] === handler &&
        existing[kForOnEventAttribute] !== true
      ) {
        return;
      }
    }

    // eslint-disable-next-line init-declarations
    let wrapper: IWrapper | undefined;

    if (type === "message") {
      wrapper = function (
        this: IEventTargetMixinHost,
        ...args: unknown[]
      ): void {
        const [data, isBinary] = args as [unknown, boolean];
        const event = new MessageEvent("message", {
          data: isBinary ? data : (data as { toString(): string }).toString(),
        });
        event[kTarget] = this;
        callListener(handler, this, event);
      };
    } else if (type === "close") {
      wrapper = function (
        this: IEventTargetMixinHost,
        ...args: unknown[]
      ): void {
        const [code, message] = args as [number, { toString(): string }];
        const event = new CloseEvent("close", {
          code,
          reason: message.toString(),
          wasClean:
            this._closeFrameReceived === true && this._closeFrameSent === true,
        });
        event[kTarget] = this;
        callListener(handler, this, event);
      };
    } else if (type === "error") {
      wrapper = function (
        this: IEventTargetMixinHost,
        ...args: unknown[]
      ): void {
        const [error] = args as [Error];
        const event = new ErrorEvent("error", {
          error,
          message: error.message,
        });
        event[kTarget] = this;
        callListener(handler, this, event);
      };
    } else if (type === "open") {
      wrapper = function (this: IEventTargetMixinHost): void {
        const event = new Event("open");
        event[kTarget] = this;
        callListener(handler, this, event);
      };
    } else {
      return;
    }

    wrapper[kForOnEventAttribute] = options[kForOnEventAttribute] === true;
    wrapper[kListener] = handler;

    if (options.once === true) {
      this.once(type, wrapper);
    } else {
      this.on(type, wrapper);
    }
  },

  /** Remove a listener previously installed via {@link addEventListener}. */
  removeEventListener(
    this: IEventTargetMixinHost,
    type: string,
    handler: IEventListener,
  ): void {
    for (const listener of this.listeners(type) as IWrapper[]) {
      if (
        listener[kListener] === handler &&
        listener[kForOnEventAttribute] !== true
      ) {
        this.removeListener(type, listener);
        break;
      }
    }
  },
};
