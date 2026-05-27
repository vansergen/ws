import type { EventEmitter } from "node:events";
import { kForOnEventAttribute } from "./constants.js";
declare const kCode: unique symbol;
declare const kData: unique symbol;
declare const kError: unique symbol;
declare const kMessage: unique symbol;
declare const kReason: unique symbol;
declare const kTarget: unique symbol;
declare const kType: unique symbol;
declare const kWasClean: unique symbol;
/** DOM-style `Event` carrying just the event type and a back-reference to its dispatcher. */
export declare class Event {
  [kTarget]: unknown;
  [kType]: string;
  constructor(type: string);
  get target(): unknown;
  get type(): string;
}
/** Options accepted by {@link CloseEvent}. */
export interface ICloseEventInit {
  code?: number;
  reason?: string;
  wasClean?: boolean;
}
/** DOM-style `CloseEvent`: status code + reason that closed the connection. */
export declare class CloseEvent extends Event {
  [kCode]: number;
  [kReason]: string;
  [kWasClean]: boolean;
  constructor(type: string, options?: ICloseEventInit);
  get code(): number;
  get reason(): string;
  get wasClean(): boolean;
}
/** Options accepted by {@link ErrorEvent}. */
export interface IErrorEventInit {
  error?: unknown;
  message?: string;
}
/** DOM-style `ErrorEvent`: wraps an underlying error with a human-readable message. */
export declare class ErrorEvent extends Event {
  [kError]: unknown;
  [kMessage]: string;
  constructor(type: string, options?: IErrorEventInit);
  get error(): unknown;
  get message(): string;
}
/** Options accepted by {@link MessageEvent}. */
export interface IMessageEventInit {
  data?: unknown;
}
/** DOM-style `MessageEvent`: arbitrary `data` payload received from the peer. */
export declare class MessageEvent extends Event {
  [kData]: unknown;
  constructor(type: string, options?: IMessageEventInit);
  get data(): unknown;
}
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
 * Subset of Node's `EventEmitter` that the mixin requires its host to
 * implement. Stays narrow to keep the mixin reusable.
 */
export interface IEventTargetMixinHost extends EventEmitter {
  _closeFrameReceived?: boolean;
  _closeFrameSent?: boolean;
}
/**
 * Mixin that emulates the DOM `EventTarget` interface on top of Node's
 * `EventEmitter`. The host must implement {@link IEventTargetMixinHost}
 * (`listeners`, `on`, `once`, `removeListener`).
 */
export declare const EventTarget: {
  /** Register a listener. Mirrors `EventTarget.addEventListener`. */
  addEventListener(
    this: IEventTargetMixinHost,
    type: string,
    handler: IEventListener,
    options?: IAddEventListenerOptions,
  ): void;
  /** Remove a listener previously installed via {@link addEventListener}. */
  removeEventListener(
    this: IEventTargetMixinHost,
    type: string,
    handler: IEventListener,
  ): void;
};
export {};
