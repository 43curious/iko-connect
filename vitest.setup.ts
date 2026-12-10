// Silence Node 24's ExperimentalWarning when non-browser tests check `typeof localStorage`.
Object.defineProperty(globalThis, 'localStorage', { configurable: true, writable: true, value: undefined });
