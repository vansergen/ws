/**
 * A very simple job queue with adjustable concurrency.
 *
 * Adapted from https://github.com/STRML/async-limiter and used by
 * permessage-deflate to serialise the (de)compression dispatcher.
 */
export class Limiter {
  concurrency;
  jobs = [];
  pending = 0;
  #done;
  /**
   * @param concurrency Maximum number of jobs allowed to run concurrently.
   *   Any value `<= 0` is treated as no limit (`Infinity`).
   */
  constructor(concurrency) {
    this.concurrency =
      typeof concurrency === "number" && concurrency > 0
        ? concurrency
        : Infinity;
    this.#done = () => {
      this.pending -= 1;
      this.#run();
    };
  }
  /** Push a job onto the queue. */
  add(job) {
    this.jobs.push(job);
    this.#run();
  }
  #run() {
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
