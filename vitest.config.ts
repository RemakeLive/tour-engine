import { defineConfig } from 'vitest/config';
export default defineConfig({ test: { environment: 'happy-dom', restoreMocks: true, setupFiles: ['./tests/support/setup.ts'] } });
