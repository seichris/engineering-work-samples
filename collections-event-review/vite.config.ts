import { defineConfig } from 'vitest/config';

export default defineConfig({
  // Relative asset paths so the built page works from any folder or host path.
  base: './',
  test: {
    include: ['tests/**/*.test.ts'],
  },
});
