/**
 * A very simple job queue with adjustable concurrency.
 *
 * Adapted from https://github.com/STRML/async-limiter and used by
 * permessage-deflate to serialise the (de)compression dispatcher.
 */
export type IJobCallback = () => void;
export type IJob = (done: IJobCallback) => void;
export declare class Limiter {
  #private;
  readonly concurrency: number;
  readonly jobs: IJob[];
  pending: number;
  /**
   * @param concurrency Maximum number of jobs allowed to run concurrently.
   *   Any value `<= 0` is treated as no limit (`Infinity`).
   */
  constructor(concurrency?: number);
  /** Push a job onto the queue. */
  add(job: IJob): void;
}
export default Limiter;
