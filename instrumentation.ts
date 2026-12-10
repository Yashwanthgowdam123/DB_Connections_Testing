const SCHEDULER_INTERVAL_MS = 60_000;
const INITIAL_DELAY_MS = 10_000;

declare global {
  var __supabaseMonitorSchedulerStarted: boolean | undefined;
  var __supabaseMonitorTickInFlight: boolean | undefined;
}

export async function register() {
  if (process.env.NEXT_RUNTIME !== 'nodejs') return;
  if (process.env.NODE_ENV === 'test' || process.env.VITEST) return;
  if (globalThis.__supabaseMonitorSchedulerStarted) return;

  globalThis.__supabaseMonitorSchedulerStarted = true;

  const runTick = async () => {
    if (globalThis.__supabaseMonitorTickInFlight) return;
    globalThis.__supabaseMonitorTickInFlight = true;

    try {
      const { getEnvReadiness } = await import('@/lib/env');
      if (!getEnvReadiness().configured) return;

      const { dispatchScheduledAutoTasks } = await import('@/lib/monitoring/dispatcher');
      await dispatchScheduledAutoTasks();
    } catch {
      // Keep background scheduler resilient against transient errors
    } finally {
      globalThis.__supabaseMonitorTickInFlight = false;
    }
  };

  setTimeout(() => {
    void runTick();
    const timer = setInterval(() => {
      void runTick();
    }, SCHEDULER_INTERVAL_MS);
    if (typeof timer.unref === 'function') {
      timer.unref();
    }
  }, INITIAL_DELAY_MS);
}
