import assert from 'node:assert/strict'
import { once } from 'node:events'
import http from 'node:http'
import test from 'node:test'
import { gzipSync } from 'node:zlib'

import { apply, ROUTE } from '../index.js'

const PNG = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])

async function listen(server) {
  // Windows can assign a port that Fetch refuses (e.g. 1720).
  const blocked = [1719, 1720, 1723, 2049, 3659, 4045, 4190, 5060, 5061, 6000, 6566, 6665, 6666, 6667, 6668, 6669, 6679, 6697, 10080]
  for (;;) {
    server.listen(0, '127.0.0.1')
    await once(server, 'listening')
    const { port } = server.address()
    if (!blocked.includes(port)) return `http://127.0.0.1:${port}`
    server.close()
    await once(server, 'close')
  }
}

function serve(t, handler) {
  const server = http.createServer(handler)
  t.after(() => {
    server.close()
    server.closeAllConnections()
  })
  return listen(server)
}

async function mountRoute(t, gatewayHandler) {
  const gatewayOrigin = await serve(t, gatewayHandler)
  let route
  const warnings = []
  const disposers = []
  apply(
    {
      webServer: {
        getOrigin: () => 'http://127.0.0.1:1903',
        register(entry) {
          route = entry
          return () => {
            route = undefined
          }
        },
      },
      effect(fn) {
        disposers.push(fn())
      },
      logger: { warn: (message) => warnings.push(message) },
    },
    { gatewayUrl: `${gatewayOrigin}/v1` },
  )
  t.after(() => {
    for (const dispose of disposers) dispose()
  })
  assert.equal(route.kind, 'prefix')
  assert.equal(route.path, ROUTE)
  const origin = await serve(t, (req, res) => route.handler(req, res))
  return { origin: `${origin}${ROUTE}`, warnings }
}

async function drain(req) {
  for await (const _ of req) {
    // Tests do not inspect the request body; consuming it keeps the connection reusable.
  }
}

test('models strips browser identity and uses only the configured gateway key', async (t) => {
  process.env.MAGPIE_GATEWAY_KEY = 'test-gateway-key'
  t.after(() => delete process.env.MAGPIE_GATEWAY_KEY)
  let seen
  const { origin } = await mountRoute(t, async (req, res) => {
    seen = req.headers
    if ((req.headers['user-agent'] ?? '').includes('Python-urllib')) {
      res.writeHead(403, { 'content-type': 'application/json' })
      res.end('{"error":{"message":"error code: 1010"}}')
      return
    }
    res.writeHead(200, { 'content-type': 'application/json', 'set-cookie': 'upstream=do-not-forward' })
    res.end('{"data":[{"id":"ai/gpt-image-2.6-sunburst"}]}')
  })

  const response = await fetch(`${origin}/models`, {
    headers: {
      authorization: 'Bearer magpie-local',
      cookie: 'dsh=do-not-forward',
      origin: 'http://127.0.0.1:1903',
      'user-agent': 'Python-urllib/3.15',
      accept: 'application/json',
    },
  })
  assert.equal(response.status, 200)
  assert.deepEqual(await response.json(), { data: [{ id: 'ai/gpt-image-2.6-sunburst' }] })
  assert.equal(response.headers.get('set-cookie'), null)
  assert.equal(seen.authorization, 'Bearer test-gateway-key')
  assert.equal(seen.cookie, undefined)
  assert.equal(seen.accept, 'application/json')
  assert.ok(!String(seen['user-agent']).includes('Python-urllib'))
})

test('known-length edits stream raw bytes to the gateway before the client finishes', { timeout: 5000 }, async (t) => {
  const started = Promise.withResolvers()
  const received = []
  let headers
  const { origin } = await mountRoute(t, async (req, res) => {
    headers = req.headers
    for await (const chunk of req) {
      received.push(chunk)
      started.resolve()
    }
    res.end('ok')
  })
  const client = http.request(`${origin}/images/edits`, {
    method: 'POST',
    headers: { 'content-length': PNG.length, 'content-type': 'multipart/form-data; boundary=x', cookie: 'not-forwarded' },
  })
  t.after(() => client.destroy())
  const response = once(client, 'response')
  client.write(PNG.subarray(0, 4))
  const fallback = setTimeout(() => client.end(PNG.subarray(4)), 1500)
  await started.promise
  clearTimeout(fallback)
  const forwardedEarly = !client.writableEnded
  if (!client.writableEnded) client.end(PNG.subarray(4))
  const [result] = await response
  await drain(result)
  assert.equal(result.statusCode, 200)
  assert.ok(forwardedEarly)
  assert.deepEqual(Buffer.concat(received), PNG)
  assert.equal(headers['content-length'], String(PNG.length))
  assert.equal(headers['content-type'], 'multipart/form-data; boundary=x')
  assert.equal(headers.cookie, undefined)
})

test('closing the upload aborts the incomplete gateway request', { timeout: 5000 }, async (t) => {
  const started = Promise.withResolvers()
  const closed = Promise.withResolvers()
  const { origin } = await mountRoute(t, req => {
    req.on('data', started.resolve)
    req.on('close', () => closed.resolve(req.complete))
  })
  const client = http.request(`${origin}/images/edits`, { method: 'POST', headers: { 'content-length': PNG.length } })
  const failed = once(client, 'error')
  client.write(PNG.subarray(0, 4))
  await started.promise
  client.destroy()
  await failed
  assert.equal(await closed.promise, false)
})

test('stalled known-length uploads time out and leave the gateway request incomplete', { timeout: 5000 }, async (t) => {
  const started = Promise.withResolvers()
  const closed = Promise.withResolvers()
  const { origin } = await mountRoute(t, req => {
    req.on('data', started.resolve)
    req.on('close', () => closed.resolve(req.complete))
  })
  t.mock.timers.enable({ apis: ['setTimeout'] })
  const client = http.request(`${origin}/images/edits`, { method: 'POST', headers: { 'content-length': PNG.length } })
  t.after(() => client.destroy())
  const response = once(client, 'response')
  client.write(PNG.subarray(0, 4))
  await started.promise
  t.mock.timers.tick(900_000)
  const [result] = await response
  let text = ''
  for await (const chunk of result.setEncoding('utf8')) text += chunk
  assert.equal(result.statusCode, 502)
  assert.match(JSON.parse(text).error.message, /超时/)
  assert.doesNotMatch(text, /不可达/)
  assert.equal(await closed.promise, false)
})

test('oversized declared uploads return 413 before any body bytes or gateway calls', async (t) => {
  let calls = 0
  const { origin } = await mountRoute(t, (req, res) => {
    calls++
    res.end()
  })
  const client = http.request(`${origin}/images/edits`, {
    method: 'POST', headers: { 'content-length': 96 * 1024 * 1024 + 1 }, signal: AbortSignal.timeout(1500),
  })
  t.after(() => client.destroy())
  client.flushHeaders()
  const [response] = await once(client, 'response')
  await drain(response)
  assert.equal(response.statusCode, 413)
  assert.equal(calls, 0)
})

test('chunked uploads are validated before forwarding, including overflow before EOF', { timeout: 10000 }, async (t) => {
  const bodies = []
  const { origin } = await mountRoute(t, async (req, res) => {
    const chunks = []
    bodies.push(chunks)
    for await (const chunk of req) chunks.push(chunk)
    res.end()
  })
  const send = () => http.request(`${origin}/images/edits`, { method: 'POST', headers: { 'transfer-encoding': 'chunked' } })
  const client = send()
  client.write(PNG.subarray(0, 2))
  client.end(PNG.subarray(2))
  const [accepted] = await once(client, 'response')
  await drain(accepted)
  assert.equal(accepted.statusCode, 200)
  assert.deepEqual(Buffer.concat(bodies[0]), PNG)

  const oversized = send()
  t.after(() => oversized.destroy())
  const block = Buffer.alloc(1024 * 1024)
  for (let i = 0; i < 96; i++) {
    if (!oversized.write(block)) await once(oversized, 'drain')
  }
  oversized.write('!')
  const [rejected] = await once(oversized, 'response')
  await drain(rejected)
  assert.equal(rejected.statusCode, 413)
  assert.equal(bodies.length, 1)
})

test('stalled chunked uploads time out without reaching the gateway', { timeout: 5000 }, async (t) => {
  let calls = 0
  const { origin } = await mountRoute(t, (req, res) => {
    calls++
    res.end()
  })
  t.mock.timers.enable({ apis: ['setTimeout'] })
  const client = http.request(`${origin}/images/edits`, {
    method: 'POST', headers: { expect: '100-continue', 'transfer-encoding': 'chunked' }, signal: AbortSignal.timeout(1500),
  })
  t.after(() => client.destroy())
  const response = once(client, 'response')
  client.flushHeaders()
  await once(client, 'continue')
  t.mock.timers.tick(900_000)
  const [result] = await response
  await drain(result)
  assert.equal(result.statusCode, 502)
  assert.equal(calls, 0)
})

test('oversized gateway JSON is a distinct 502 and cancels the response before EOF', { timeout: 5000 }, async (t) => {
  const closed = Promise.withResolvers()
  const { origin } = await mountRoute(t, async (req, res) => {
    await drain(req)
    res.on('close', closed.resolve)
    res.writeHead(200, { 'content-type': 'application/json', 'content-length': 96 * 1024 * 1024 + 1 })
    res.flushHeaders()
  })
  const result = await fetch(`${origin}/images/generations`, { method: 'POST', body: '{}', signal: AbortSignal.timeout(1500) })
  assert.equal(result.status, 502)
  const { error } = await result.json()
  assert.equal(error.type, 'magpie_route_error')
  assert.match(error.message, /JSON.*96 MiB/)
  assert.doesNotMatch(error.message, /不可达|请求体/)
  await closed.promise
})

test('chunked gateway JSON is bounded after decompression and before parsing', { timeout: 10000 }, async (t) => {
  const closed = Promise.withResolvers()
  const { origin } = await mountRoute(t, async (req, res) => {
    await drain(req)
    res.on('close', closed.resolve)
    res.writeHead(200, { 'content-type': 'application/json; charset=utf-8', 'content-encoding': 'gzip' })
    const member = gzipSync(Buffer.alloc(1024 * 1024, ' '))
    res.write(Buffer.concat(Array(97).fill(member)))
  })
  const response = await fetch(`${origin}/images/edits`, { method: 'POST', body: '{}', signal: AbortSignal.timeout(5000) })
  assert.equal(response.status, 502)
  assert.match((await response.json()).error.message, /JSON.*96 MiB/)
  await closed.promise
})

test('SSE frames pass through before upstream EOF without image rewriting', { timeout: 5000 }, async (t) => {
  let upstream
  const frame = 'data: {"data":[{"url":"fixture"}]}\n\n'
  const { origin } = await mountRoute(t, async (req, res) => {
    await drain(req)
    upstream = res
    res.writeHead(200, { 'content-type': 'text/event-stream' })
    res.write(frame)
  })
  const result = await fetch(`${origin}/images/generations`, { method: 'POST', body: '{}', signal: t.signal })
  const reader = result.body.getReader()
  assert.equal(Buffer.from((await reader.read()).value).toString(), frame)
  upstream.end()
  assert.ok((await reader.read()).done)
})

test('successful image URLs are downloaded with a browser UA and returned as b64_json', async (t) => {
  delete process.env.MAGPIE_GATEWAY_KEY
  let gatewayAuth
  let imageUa
  let imageOrigin
  const { origin } = await mountRoute(t, async (req, res) => {
    await drain(req)
    gatewayAuth = req.headers.authorization
    res.writeHead(200, { 'content-type': 'Application/JSON; charset=utf-8' })
    const payload = Buffer.from(JSON.stringify({ created: 1, data: [{ url: `${imageOrigin}/image.png`, revised_prompt: '保留' }] }))
    const split = payload.indexOf('保') + 1
    res.write(payload.subarray(0, split))
    setImmediate(() => res.end(payload.subarray(split)))
  })
  imageOrigin = await serve(t, (req, res) => {
    imageUa = req.headers['user-agent']
    if (!String(imageUa).startsWith('Mozilla/')) {
      res.writeHead(403)
      res.end('error code: 1010\n')
      return
    }
    res.writeHead(200, { 'content-type': 'image/png' })
    res.end(PNG)
  })

  const response = await fetch(`${origin}/images/generations`, {
    method: 'POST',
    headers: { 'content-type': 'application/json', authorization: 'Bearer magpie-local' },
    body: '{"prompt":"magpie"}',
  })
  assert.equal(response.status, 200)
  const payload = await response.json()
  assert.equal(payload.data[0].url, undefined)
  assert.ok(Buffer.from(payload.data[0].b64_json, 'base64').equals(PNG))
  assert.equal(payload.data[0].revised_prompt, '保留')
  assert.equal(gatewayAuth, undefined)
  assert.match(imageUa, /^Mozilla\//)
})

test('an image URL that answers 403 remains a URL and emits a diagnostic', async (t) => {
  let imageOrigin
  const { origin, warnings } = await mountRoute(t, async (req, res) => {
    await drain(req)
    res.writeHead(200, { 'content-type': 'application/json' })
    res.end(JSON.stringify({ created: 1, data: [{ url: `${imageOrigin}/forbidden.png`, revised_prompt: 'kept prompt' }] }))
  })
  imageOrigin = await serve(t, (req, res) => {
    res.writeHead(403, { 'content-type': 'text/plain' })
    res.end('error code: 1010\n')
  })

  const response = await fetch(`${origin}/images/edits`, { method: 'POST', body: new FormData() })
  assert.equal(response.status, 200)
  const payload = await response.json()
  assert.equal(payload.data[0].url, `${imageOrigin}/forbidden.png`)
  assert.equal(payload.data[0].b64_json, undefined)
  assert.equal(payload.data[0].revised_prompt, 'kept prompt')
  assert.ok(warnings.some((message) => message.includes('HTTP 403')))
})

async function imageBatch(t, paths, handler) {
  const images = await serve(t, handler)
  const data = paths.map(path => ({ url: `${images}/${path}` }))
  const { origin, warnings } = await mountRoute(t, async (req, res) => {
    await drain(req)
    res.writeHead(200, { 'content-type': 'application/json' })
    res.end(JSON.stringify({ data }))
  })
  const post = (signal) => fetch(`${origin}/images/generations`, { method: 'POST', body: '{}', signal })
  return { post, data, warnings }
}

test('two image downloads overlap without reordering results or forwarding upload data', { timeout: 5000 }, async (t) => {
  process.env.MAGPIE_GATEWAY_KEY = 'test-gateway-key'
  t.after(() => delete process.env.MAGPIE_GATEWAY_KEY)
  const requests = []
  const started = Promise.withResolvers()
  let active = 0
  let peak = 0
  const { post, data, warnings } = await imageBatch(t, ['slow', 'failed', 'last'], async (req, res) => {
    peak = Math.max(peak, ++active)
    res.on('finish', () => active--)
    const chunks = []
    for await (const chunk of req) chunks.push(chunk)
    requests.push([req.method, req.headers.authorization, req.headers.cookie, chunks.length])
    if (req.url === '/slow') {
      res.flushHeaders()
      await started.promise
    }
    if (req.url === '/failed') {
      res.writeHead(403)
      res.end()
      started.resolve()
      return
    }
    res.end(req.url)
  })
  const result = await post(AbortSignal.timeout(1500))
  assert.deepEqual((await result.json()).data, [{ b64_json: 'L3Nsb3c=' }, data[1], { b64_json: 'L2xhc3Q=' }])
  assert.equal(peak, 2)
  assert.deepEqual(requests, Array(3).fill(['GET', undefined, undefined, 0]))
  assert.equal(warnings.length, 1)
  assert.match(warnings[0], /data\[1\].*HTTP 403/)
})

test('the shared image budget cancels oversized bodies before EOF and still allows smaller links', { timeout: 5000 }, async (t) => {
  const requests = []
  const closed = Promise.withResolvers()
  const { post, data, warnings } = await imageBatch(t, ['first', 'large', 'last'], (req, res) => {
    requests.push(req.url)
    if (req.url === '/large') {
      // Fits the original per-image limit, but not after /first. Never send the rest.
      res.on('close', closed.resolve)
      res.writeHead(200, { 'content-length': 64 * 1024 * 1024 })
      res.write(PNG)
      return
    }
    res.write(PNG.subarray(0, 2))
    setImmediate(() => {
      requests.push(`${req.url}:end`)
      res.end(PNG.subarray(2))
    })
  })
  const response = await post(t.signal)
  assert.equal(response.status, 200)
  const inline = { b64_json: PNG.toString('base64') }
  assert.deepEqual((await response.json()).data, [inline, data[1], inline])
  assert.deepEqual(requests.slice(0, 3).sort(), ['/first', '/first:end', '/large'])
  assert.deepEqual(requests.slice(3), ['/last', '/last:end'])
  assert.equal(warnings.length, 1)
  await closed.promise
})

test('a pending declared body is cancelled when its peer spends the bytes it needs', { timeout: 5000 }, async (t) => {
  const closed = Promise.withResolvers()
  let first
  const { post, data, warnings } = await imageBatch(t, ['first', 'waiting', 'last'], (req, res) => {
    if (req.url === '/first') {
      first = res
      return res.flushHeaders()
    }
    if (req.url === '/waiting') {
      res.on('close', closed.resolve)
      res.writeHead(200, { 'content-length': 64 * 1024 * 1024 })
      res.flushHeaders()
      setImmediate(() => first.end(PNG))
      return
    }
    res.end(PNG)
  })
  const response = await post(AbortSignal.timeout(1500))
  const inline = { b64_json: PNG.toString('base64') }
  assert.deepEqual((await response.json()).data, [inline, data[1], inline])
  await closed.promise
  assert.equal(warnings.length, 1)
  assert.match(warnings[0], /data\[1\].*budget/)
})

test('a chunked image exhausts the remaining budget on decoded bytes, not compressed wire size', { timeout: 10000 }, async (t) => {
  const requests = []
  const closed = Promise.withResolvers()
  const { post, data, warnings } = await imageBatch(t, ['upstream', 'small', 'stream', 'skipped'], (req, res) => {
    requests.push(req.url)
    if (req.url !== '/stream') return res.end(PNG)
    res.on('close', closed.resolve)
    res.writeHead(200, { 'content-encoding': 'gzip' })
    // 64 MiB after decoding, just over the remaining limit. Leave the stream open.
    const member = gzipSync(Buffer.alloc(1024 * 1024))
    res.write(Buffer.concat(Array(64).fill(member)))
  })
  data[0].b64_json = 'already inline'
  const response = await post(t.signal)
  const result = await response.json()
  assert.deepEqual(result.data, [data[0], { b64_json: PNG.toString('base64') }, data[2], data[3]])
  assert.deepEqual(requests, ['/small', '/stream'])
  assert.ok(warnings.some(message => message.includes('budget')))
  await closed.promise
})

test('exhausting the budget stops a peer waiting for headers and leaves queued URLs alone', { timeout: 10000 }, async (t) => {
  const closed = Promise.withResolvers()
  const requests = []
  let streaming
  const { post, data, warnings } = await imageBatch(t, ['stream', 'waiting', 'skipped'], (req, res) => {
    requests.push(req.url)
    if (req.url === '/stream') {
      streaming = res
      res.writeHead(200, { 'content-encoding': 'gzip' })
      return res.flushHeaders()
    }
    res.on('close', closed.resolve)
    const member = gzipSync(Buffer.alloc(1024 * 1024))
    streaming.write(Buffer.concat(Array(65).fill(member)))
  })
  const result = await post(t.signal)
  assert.equal(result.status, 200)
  assert.deepEqual((await result.json()).data, data)
  await closed.promise
  assert.deepEqual(requests, ['/stream', '/waiting'])
  assert.ok(warnings.some(message => /data\[0\].*budget/.test(message)))
  assert.ok(warnings.some(message => /data\[1\].*budget/.test(message)))
})

test('a truncated download keeps its URL but does not refund bytes already received', { timeout: 5000 }, async (t) => {
  const { post, data, warnings } = await imageBatch(t, ['truncated', 'large', 'last'], (req, res) => {
    if (req.url === '/truncated') {
      res.writeHead(200, { 'content-length': 1024 * 1024 + 1, connection: 'close' })
      return res.end(Buffer.alloc(1024 * 1024))
    }
    if (req.url === '/large') {
      res.writeHead(200, { 'content-length': 64 * 1024 * 1024 })
      return res.flushHeaders()
    }
    res.end(PNG)
  })
  const response = await post(t.signal)
  assert.deepEqual((await response.json()).data, [data[0], data[1], { b64_json: PNG.toString('base64') }])
  assert.equal(warnings.length, 2)
  assert.ok(warnings.some(message => /data\[1\].*budget/.test(message)))
  assert.ok(warnings.some(message => /data\[0\]/.test(message) && !message.includes('budget')))
})

test('cancelling before the first image headers prevents the second request', { timeout: 5000 }, async (t) => {
  const started = Promise.withResolvers()
  const closed = Promise.withResolvers()
  const requests = []
  const { post } = await imageBatch(t, ['no-headers', 'skipped'], (req, res) => {
    requests.push(req.url)
    res.on('close', closed.resolve)
    setImmediate(started.resolve)
  })
  const client = new AbortController()
  const pending = post(client.signal)
  await started.promise
  client.abort()
  await assert.rejects(pending, { name: 'AbortError' })
  await closed.promise
  assert.deepEqual(requests, ['/no-headers'])
})

test('closing the client aborts both in-flight downloads without falling back or fetching more links', { timeout: 5000 }, async (t) => {
  const started = Promise.withResolvers()
  const closed = Promise.withResolvers()
  const requests = []
  let closedCount = 0
  const { post, warnings } = await imageBatch(t, ['blocked', 'also-blocked', 'skipped'], (req, res) => {
    requests.push(req.url)
    res.on('close', () => {
      if (++closedCount === 2) closed.resolve()
    })
    res.write(PNG)
    if (requests.length === 2) started.resolve()
  })
  const client = new AbortController()
  const pending = post(client.signal)
  await started.promise
  client.abort()
  await assert.rejects(pending, { name: 'AbortError' })
  await closed.promise
  assert.deepEqual(requests, ['/blocked', '/also-blocked'])
  assert.ok(warnings.every(message => !message.includes('kept image link')))
})

test('cross-origin browser requests are rejected before reaching the gateway', async (t) => {
  let gatewayCalls = 0
  const { origin } = await mountRoute(t, async (req, res) => {
    gatewayCalls += 1
    await drain(req)
    res.writeHead(200, { 'content-type': 'application/json' })
    res.end('{"data":[]}')
  })

  const response = await fetch(`${origin}/images/generations`, {
    method: 'POST',
    headers: { origin: 'https://attacker.example', 'content-type': 'text/plain' },
    body: '{"prompt":"must not run"}',
  })
  assert.equal(response.status, 403)
  assert.equal(gatewayCalls, 0)
})

test('upstream failures pass through unchanged and route policy stays closed', async (t) => {
  let generationCalls = 0
  const { origin } = await mountRoute(t, async (req, res) => {
    generationCalls += 1
    await drain(req)
    res.writeHead(403, { 'content-type': 'application/json' })
    res.end('{"error":{"message":"error code: 1010","type":"permission_error"}}')
  })

  const failed = await fetch(`${origin}/images/generations`, { method: 'POST', body: '{}' })
  assert.equal(failed.status, 403)
  assert.deepEqual(await failed.json(), { error: { message: 'error code: 1010', type: 'permission_error' } })

  const wrongPath = await fetch(`${origin}/responses`, { method: 'POST', body: '{}' })
  assert.equal(wrongPath.status, 404)
  const wrongMethod = await fetch(`${origin}/models`, { method: 'POST', body: '{}' })
  assert.equal(wrongMethod.status, 405)
  assert.equal(generationCalls, 1)
})
