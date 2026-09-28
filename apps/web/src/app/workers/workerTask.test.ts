import { afterEach, expect, it, vi } from "vitest";
import { startWorkerTask } from "./workerTask";

afterEach(() => vi.useRealTimers());
function request() {
  const worker = { postMessage: vi.fn(), terminate: vi.fn(), onmessage: null, onerror: null, onmessageerror: null } as unknown as Worker;
  const fallback = vi.fn(() => 9), onResult = vi.fn(), onSettled = vi.fn();
  const cancel = startWorkerTask({ name: "test", input: 1, createWorker: () => worker, fallback, onResult, onSettled });
  const reply = (data: number) => worker.onmessage!(new MessageEvent("message", { data }));
  return { worker, fallback, onResult, onSettled, cancel, reply };
}

it("settles once and rejects both timed fallback and late replies", () => {
  vi.useFakeTimers();
  const task = request();
  task.reply(7);
  vi.runAllTimers();
  task.reply(8);
  expect(task.onResult.mock.calls).toEqual([[7]]);
  expect(task.fallback).not.toHaveBeenCalled();
  expect(task.onSettled).toHaveBeenCalledTimes(1);
  expect(task.worker.terminate).toHaveBeenCalledTimes(1);
});

it("uses fallback on worker failure and suppresses superseded requests", () => {
  vi.useFakeTimers();
  const failed = request();
  failed.worker.onmessageerror!(new MessageEvent("messageerror"));
  expect(failed.onResult.mock.calls).toEqual([[9]]);
  failed.reply(10);
  const superseded = request();
  superseded.cancel();
  superseded.reply(11);
  vi.runAllTimers();
  expect(superseded.onResult).not.toHaveBeenCalled();
  expect(superseded.fallback).not.toHaveBeenCalled();
  expect(superseded.onSettled).not.toHaveBeenCalled();
});
