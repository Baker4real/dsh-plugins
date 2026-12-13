import configurations from './package/tsdown.config.ts'
const host = configurations.find(config => config.name === '@changfenhuang/dsh-genui')
if (!host) throw new Error('Missing upstream host config')
export default { ...host, cwd: process.cwd() }
