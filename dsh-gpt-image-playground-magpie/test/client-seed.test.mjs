import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import test from 'node:test'
import { apply } from '../index.js'

test('the bundle exposes no browser entry that could seed a workbench or change its URL', () => {
  const manifest = JSON.parse(readFileSync(new URL('../package.json', import.meta.url), 'utf8'))
  assert.equal(manifest.dsh.client, undefined)
  assert.equal(manifest.exports['./client'], undefined)
  assert.ok(!manifest.files.includes('client.js'))
})

function mountGateway() {
  const routes = new Set()
  const cleanups = []
  apply({
    webServer: {
      register(route) {
        routes.add(route)
        return () => routes.delete(route)
      },
    },
    effect(start) { cleanups.push(start()) },
  })
  return { routes, dispose: () => cleanups.forEach(cleanup => cleanup()) }
}

test('the gateway only owns its own prefix, never the original workbench or its proxy', () => {
  const gateway = mountGateway()
  assert.deepEqual([...gateway.routes].map(({ kind, path }) => ({ kind, path })), [
    { kind: 'prefix', path: '/plugins/dsh-gpt-image-playground-magpie/v1' },
  ])
  gateway.dispose()
})

test('unloading the extension releases its gateway without needing a browser', () => {
  const gateway = mountGateway()
  assert.equal(gateway.routes.size, 1)
  gateway.dispose()
  assert.equal(gateway.routes.size, 0)
})
