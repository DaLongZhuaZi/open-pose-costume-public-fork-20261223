// route=site（flow2api）上游并发闸门：同时最多 N 个调用在跑，其余 FIFO 排队。
// flow2api 的 browser captcha 队列不支持并发提取，双路并行会报
// "Browser captcha queue wait timeout"，故本站上游调用串行化。
export class GateError extends Error {
  constructor(code) {
    super(code);
    this.code = code; // 'cancelled' | 'queue_timeout'
  }
}

export function createSiteGate({ maxConcurrent = 1, queueTimeoutMs = 10 * 60 * 1000 } = {}) {
  let active = 0;
  const waiters = []; // { resolve, reject, timer, signal, onAbort, settled }

  function grant(waiter) {
    waiter.settled = true;
    clearTimeout(waiter.timer);
    waiter.signal?.removeEventListener('abort', waiter.onAbort);
    active++;
    let released = false;
    waiter.resolve(() => {
      if (released) return;
      released = true;
      active--;
      drain();
    });
  }

  function drain() {
    while (active < maxConcurrent && waiters.length) {
      const waiter = waiters.shift();
      if (waiter.settled) continue;
      if (waiter.signal?.aborted) {
        waiter.settled = true;
        clearTimeout(waiter.timer);
        waiter.reject(new GateError('cancelled'));
        continue;
      }
      grant(waiter);
    }
  }

  return {
    // 返回 release 函数；排队期间 abort 立即拒绝（cancelled），超时拒绝（queue_timeout）。
    acquire(signal) {
      return new Promise((resolve, reject) => {
        if (signal?.aborted) return reject(new GateError('cancelled'));
        const waiter = { resolve, reject, signal, settled: false, timer: null, onAbort: null };
        waiter.onAbort = () => {
          if (waiter.settled) return;
          waiter.settled = true;
          clearTimeout(waiter.timer);
          const index = waiters.indexOf(waiter);
          if (index >= 0) waiters.splice(index, 1);
          reject(new GateError('cancelled'));
        };
        signal?.addEventListener('abort', waiter.onAbort, { once: true });
        waiter.timer = setTimeout(() => {
          if (waiter.settled) return;
          waiter.settled = true;
          signal?.removeEventListener('abort', waiter.onAbort);
          const index = waiters.indexOf(waiter);
          if (index >= 0) waiters.splice(index, 1);
          reject(new GateError('queue_timeout'));
        }, queueTimeoutMs);
        if (waiter.timer.unref) waiter.timer.unref();
        waiters.push(waiter);
        drain();
      });
    },
    // 某个等待者的排队位置（1 起）；不在队列返回 0。waiter 以 signal 标识。
    position(signal) {
      const index = waiters.findIndex((waiter) => waiter.signal === signal && !waiter.settled);
      return index >= 0 ? index + 1 : 0;
    },
    get active() { return active; },
    get waiting() { return waiters.filter((waiter) => !waiter.settled).length; },
  };
}

export function isCaptchaQueueTimeout(detail) {
  return typeof detail === 'string' && /captcha queue wait timeout/i.test(detail);
}
