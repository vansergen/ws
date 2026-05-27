/**
 * A very simple job queue with adjustable concurrency.
 *
 * Adapted from https://github.com/STRML/async-limiter and used by
 * permessage-deflate to serialise the (de)compression dispatcher.
 */

export type IJobCallback = () => void;
export type IJob = (done: IJobCallback) => void;

export class Limiter {
  public readonly concurrency: number;
  public readonly jobs: IJob[] = [];
  public pending = 0;

  readonly #done: IJobCallback;

  /**
   * @param concurrency Maximum number of jobs allowed to run concurrently.
   *   Any value `<= 0` is treated as no limit (`Infinity`).
   */
  public constructor(concurrency?: number) {
    this.concurrency =
      typeof concurrency === "number" && concurrency > 0
        ? concurrency
        : Infinity;
    this.#done = (): void => {
      this.pending -= 1;
      this.#run();
    };
  }

  /** Push a job onto the queue. */
  public add(job: IJob): void {
    this.jobs.push(job);
    this.#run();
  }

  #run(): void {
    if (this.pending === this.concurrency) {
      return;
    }
    const job = this.jobs.shift();
    if (typeof job === "undefined") {
      return;
    }
    this.pending += 1;
    job(this.#done);
  }
}

export default Limiter;
