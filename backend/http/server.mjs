import { createServer } from 'node:http'
import { readFile } from 'node:fs/promises'
import { join } from 'node:path'
import { Notice, friendly } from '../errors.ts'

const types = {
  css: 'text/css', html: 'text/html', js: 'text/javascript', svg: 'image/svg+xml',
  png: 'image/png', jpeg: 'image/jpeg', webp: 'image/webp',
}

function json(res, obj, status = 200) {
  res.writeHead(status, {'Content-Type': 'application/json; charset=utf-8'}).end(JSON.stringify(obj))
}

async function staticFile(res, file, ext) {
  const bytes = await readFile(file)
  res.writeHead(200, {'Content-Type': types[ext]}).end(bytes)
}

function get(path, res, api) {
  if (path === '/api/home') return json(res, api.home())
  if (path === '/api/progress') return json(res, api.progress())
  const book = path.match(/^\/api\/book\/([a-f0-9-]{36})$/)
  if (book) return json(res, api.book(book[1]))
  const image = path.match(/^\/books\/([a-f0-9-]{36})\/(\d{3}-[a-f0-9-]{36}\.(png|jpeg|webp))$/)
  if (image) return staticFile(res, join(api.directory(image[1]), image[2]), image[3])
  const reader = path.match(/^\/books\/([a-f0-9-]{36})\/index\.html$/)
  if (reader) {
    res.setHeader('Content-Security-Policy', "default-src 'none'; img-src 'self'; script-src 'unsafe-inline'; style-src 'unsafe-inline'; frame-ancestors 'none'; base-uri 'none'")
    const content = api.reader(reader[1])
    return res.writeHead(200, {'Content-Type': 'text/html; charset=utf-8'}).end(content)
  }
  const name = path === '/' ? 'index.html' : path.slice(1)
  if (['index.html', 'logo.svg', 'story-hill.svg'].includes(name) || /^assets\/[\w.-]+\.(css|js|svg|webp)$/.test(name)) {
    return staticFile(res, new URL('../../frontend/dist/' + name, import.meta.url), name.split('.').pop())
  }
  return json(res, {error: '找不到内容'}, 404)
}

async function readBody(req) {
  const limit = ['/api/test','/api/create','/api/manuscripts/start','/api/manuscripts/reference','/api/manuscripts/adopt','/api/books/inspect'].includes(req.url) ? 6400000 : ['/api/plan','/api/rewrite','/api/plan-ai'].includes(req.url) ? 650000 : 40000
  let raw = ''
  req.setEncoding('utf8')
  for await (const chunk of req) {
    raw += chunk
    if (raw.length > limit) throw new Notice('输入内容过长。')
  }
  return JSON.parse(raw)
}

export function createHttpServer(api) {
  return createServer(async (req, res) => {
    const { headers } = req
    const host = headers.host
    const local = ['127.0.0.1','localhost'].some(name => host === name + ':' + req.socket.localPort)
    res.setHeader('Cache-Control', 'no-store')
    res.setHeader('X-Content-Type-Options', 'nosniff')
    res.setHeader('Referrer-Policy', 'no-referrer')
    res.setHeader('Content-Security-Policy', "default-src 'self'; script-src 'self'; img-src 'self' data:; style-src 'self' 'unsafe-inline'; frame-ancestors 'none'; base-uri 'none'; object-src 'none'; form-action 'none'")
    if (!local || (headers['sec-fetch-site'] === 'cross-site' && headers['sec-fetch-mode'] !== 'navigate')) {
      return json(res, {error: '仅限本机'}, 403)
    }
    try {
      if (req.method === 'GET') return await get(req.url, res, api)
      if (req.method !== 'POST' || headers.origin !== 'http://' + host || headers['content-type'] !== 'application/json') {
        return json(res, {error: '请使用本机页面'}, 403)
      }
      const input = await readBody(req)
      if (!Object.hasOwn(api.post, req.url)) return json(res, {error: '接口不存在'}, 404)
      const controller = new AbortController()
      res.once('close', () => controller.abort())
      const result = await api.post[req.url](input, controller)
      if (!res.destroyed) json(res, result ?? {ok: true})
    } catch (error) {
      if (!res.destroyed) json(res, {error: friendly(error)}, error.code === 'ENOENT' ? 404 : 400)
    }
  })
}
