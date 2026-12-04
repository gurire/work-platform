import { defineConfig } from 'vitest/config'

export default defineConfig({
  test: {
    // Building a stage in a test fingerprints the whole repository for the API image, which
    // can take longer than Vitest's 5-second default on a shared build machine.
    testTimeout: 60_000,
  },
})
