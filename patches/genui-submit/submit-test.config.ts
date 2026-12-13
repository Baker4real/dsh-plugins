import client from './client-only.ts'
import { resolve } from 'node:path'

export default {
  ...client,
  // The gated node test uses GenUI's own non-DSH primitive adapter outside the browser.
  plugins: [{
    name: 'test-standalone-primitives',
    resolveId(id, importer) {
      if (importer && id.endsWith('/primitive-adapter.ts')) return resolve('src/client/standalone/primitive-adapter.tsx')
    },
  }, ...client.plugins],
  name: 'genui-submit-test',
  entry: { probe: '../submit-test.ts' },
  outDir: '../test-build',
  minify: false,
  outputOptions: { entryFileNames: 'probe.cjs', codeSplitting: false },
}
