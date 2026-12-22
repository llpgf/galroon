import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { startCatalogPolling } from './catalogPolling';
describe('shared jobs and catalog polling', () => {
  let visibility = 'visible',
    stop: (() => void) | undefined,
    documentMock: EventTarget;
  beforeEach(() => {
    vi.useFakeTimers();
    visibility = 'visible';
    documentMock = new EventTarget();
    Object.defineProperty(documentMock, 'visibilityState', { get: () => visibility });
    vi.stubGlobal('document', documentMock);
  });
  afterEach(() => {
    stop?.();
    vi.useRealTimers();
    vi.unstubAllGlobals();
  });
  function setup(initial?: { seq: number; library_id: string }) {
    const jobs = vi.fn().mockResolvedValue(false),
      changes = vi.fn().mockResolvedValue({ seq: 1, library_id: 'a' }),
      refresh = vi.fn().mockResolvedValue(undefined),
      error = vi.fn();
    stop = startCatalogPolling({ initial, jobs, changes, refresh, error, blocked: () => false });
    return { jobs, changes, refresh, error };
  }
  it('reloads when seq changes, and leaves unchanged views alone', async () => {
    const { changes, refresh } = setup();
    await vi.advanceTimersByTimeAsync(0);
    expect(changes).toHaveBeenCalledTimes(1);
    await vi.advanceTimersByTimeAsync(10000);
    expect(changes).toHaveBeenCalledTimes(2);
    expect(refresh).not.toHaveBeenCalled();
    changes.mockResolvedValue({ seq: 2, library_id: 'a' });
    await vi.advanceTimersByTimeAsync(10000);
    expect(refresh).toHaveBeenCalledTimes(1);
    await vi.advanceTimersByTimeAsync(10000);
    expect(refresh).toHaveBeenCalledTimes(1);
  });
  it('uses the jobs background backoff and resumes change reads when visible', async () => {
    const { changes, jobs, refresh } = setup();
    await vi.advanceTimersByTimeAsync(0);
    visibility = 'hidden';
    documentMock.dispatchEvent(new Event('visibilitychange'));
    await vi.advanceTimersByTimeAsync(4000);
    const count = jobs.mock.calls.length;
    await vi.advanceTimersByTimeAsync(14999);
    expect(jobs).toHaveBeenCalledTimes(count);
    await vi.advanceTimersByTimeAsync(1);
    expect(jobs).toHaveBeenCalledTimes(count + 1);
    expect(changes).toHaveBeenCalledTimes(1);
    changes.mockResolvedValue({ seq: 2, library_id: 'a' });
    visibility = 'visible';
    documentMock.dispatchEvent(new Event('visibilitychange'));
    await vi.advanceTimersByTimeAsync(0);
    expect(refresh).toHaveBeenCalledTimes(1);
  });
  it('compares the first visible check with the view loaded while hidden', async () => {
    visibility = 'hidden';
    const { changes, refresh } = setup({ seq: 1, library_id: 'a' });
    changes.mockResolvedValue({ seq: 2, library_id: 'a' });
    await vi.advanceTimersByTimeAsync(15000);
    expect(changes).not.toHaveBeenCalled();
    visibility = 'visible';
    documentMock.dispatchEvent(new Event('visibilitychange'));
    await vi.advanceTimersByTimeAsync(0);
    expect(refresh).toHaveBeenCalledTimes(1);
  });
  it('retries a failed refresh and does not publish after cleanup', async () => {
    const { changes, refresh, error } = setup();
    await vi.advanceTimersByTimeAsync(0);
    changes.mockResolvedValue({ seq: 2, library_id: 'a' });
    refresh.mockRejectedValueOnce(new Error('offline'));
    await vi.advanceTimersByTimeAsync(10000);
    expect(error).toHaveBeenCalledTimes(1);
    await vi.advanceTimersByTimeAsync(10000);
    expect(refresh).toHaveBeenCalledTimes(2);
    stop?.();
    await vi.advanceTimersByTimeAsync(30000);
    expect(refresh).toHaveBeenCalledTimes(2);
  });
});
