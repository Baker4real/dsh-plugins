import configurations from './package/tsdown.config.ts'
const client = configurations.find(config => config.name === '@changfenhuang/dsh-genui/client')
if (!client) throw new Error('Missing upstream client config')
export default {
  ...client,
  cwd: process.cwd(),
  inputOptions: {
    onLog(level, log, forward) {
      if (log.code === 'UNRESOLVED_IMPORT') throw new Error(log.message)
      forward(level, log)
    },
  },
}
