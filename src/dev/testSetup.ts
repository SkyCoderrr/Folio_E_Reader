/** jsdom has no layout, and so no ResizeObserver: components measure once and get no updates. */
if (typeof window !== 'undefined' && !('ResizeObserver' in window))
  Object.assign(globalThis, {
    ResizeObserver: class {
      observe() {}
      unobserve() {}
      disconnect() {}
    },
  });
