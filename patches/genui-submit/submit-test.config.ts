import client from './client-only.ts'

export default {
  ...client,
  name: 'genui-submit-test',
  entry: { probe: '../submit-test.ts' },
  outDir: '../test-build',
  minify: false,
  outputOptions: { entryFileNames: 'probe.cjs', codeSplitting: false },
}
