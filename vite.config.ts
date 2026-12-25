import { defineConfig } from 'vitest/config';

export default defineConfig({
  base: process.env.GITHUB_ACTIONS ? '/zombie-sim/' : '/',
  build: { chunkSizeWarningLimit: 900 },
  test: {
    projects: [
      { test: { name: 'sim', include: ['tests/*.test.ts'], testTimeout: 60000 } },
      { test: { name: 'browser', include: ['tests/browser/*.test.ts'], testTimeout: 180000, hookTimeout: 60000, fileParallelism: false } },
    ],
  },
});
