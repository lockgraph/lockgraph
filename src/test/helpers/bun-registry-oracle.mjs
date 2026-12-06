import { createHash } from 'node:crypto'
import { readFileSync } from 'node:fs'
import { createServer } from 'node:http'

const tarball = readFileSync(process.argv[2])
const requests = []
const server = createServer((request, response) => {
  const base = `http://127.0.0.1:${server.address().port}`
  const path = new URL(request.url, base).pathname
  if (path === '/_requests') {
    response.setHeader('content-type', 'application/json')
    response.end(JSON.stringify(requests))
    return
  }
  requests.push(path)
  if (path === '/ms') {
    response.setHeader('content-type', 'application/json')
    response.end(JSON.stringify({ name: 'ms', 'dist-tags': { latest: '2.1.3' }, versions: {
      '2.1.3': { name: 'ms', version: '2.1.3', dist: {
        tarball: `${base}/ms/-/ms-2.1.3.tgz`,
        integrity: `sha512-${createHash('sha512').update(tarball).digest('base64')}`,
      } },
    } }))
    return
  }
  if (path === '/ms/-/ms-2.1.3.tgz' || path === '/mirror/ms/-/ms-2.1.3.tgz') {
    response.setHeader('content-type', 'application/octet-stream')
    response.end(tarball)
    return
  }
  response.writeHead(404)
  response.end()
})
server.once('error', error => process.stdout.write(`${JSON.stringify({ status: 'unavailable', code: error.code })}\n`))
server.listen(0, '127.0.0.1', () => process.stdout.write(`${JSON.stringify({ status: 'ready', port: server.address().port })}\n`))
for (const signal of ['SIGTERM', 'SIGINT']) process.on(signal, () => server.close(() => process.exit(0)))
