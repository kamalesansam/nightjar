import { availableParallelism } from "node:os";
import { Worker } from "node:worker_threads";

/** Keeps every core busy until the returned function is called. */
export function startLoad(threads = availableParallelism()): () => Promise<void> {
  const workers = Array.from({ length: threads }, () => new Worker("for (;;) {}", { eval: true }));
  return async () => {
    await Promise.all(workers.map((worker) => worker.terminate()));
  };
}
