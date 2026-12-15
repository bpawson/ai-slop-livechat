// Unit tests for the look-independent parts (src/lib, the chat renderer's maths). Node only: anything that
// needs a real browser (canvas, video, memefx) is checked by tests/pages/check.mjs instead.
import { defineConfig } from 'vitest/config';

export default defineConfig({
  test: {
    include: ['tests/unit/**/*.test.js'],
    environment: 'node',
    execArgv: ['--no-experimental-webstorage'], // Node 25+ has a half-on localStorage; tests stub storage themselves
  },
});
