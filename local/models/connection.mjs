import { request } from 'node:https'
import { lookup } from 'node:dns/promises'
import { isIP, BlockList } from 'node:net'
import { Notice } from '../errors.ts'

export const validID = id => typeof id === 'string' && /^[\w./:+@-]{1,128}$/.test(id)
export function serviceAddress(base) {
  const u = typeof base === 'string' && URL.parse(base.trim())
  if (!u || u.protocol !== 'https:' || !u.hostname.includes('.') ||
      u.username || u.password || u.search || u.hash || isIP(u.hostname) ||
      !/^[/a-zA-Z0-9_.~-]*$/.test(u.pathname)) {
    throw new Notice('请填写 HTTPS 中转地址，可包含 /v1。请勿在地址中填写密钥。')
  }
  const prefix = u.pathname.replace(/\/+$/, '')
  if (/\/(models|images\/edits)$/.test(prefix)) throw new Notice('请填写中转基础地址或生图接口地址。')
  return u.origin + (prefix || '/v1')
}

// 只去掉末尾的生图接口名，保留中转自定义路径和版本号。
export const apiRoot = address => address.replace(/\/images\/generations$/, '')

export function serviceKey(key) {
  if (typeof key !== 'string' || !/^[!-~]{1,2048}$/.test(key)) throw new Notice('请填写有效的 API Key。')
  return key
}

export function serviceModel(model) {
  if (!validID(model)) throw new Notice('请填写模型 ID。')
  return model
}

export function settings(input) {
  const { base, key, model } = input ?? {}
  return { base:serviceAddress(base), key:serviceKey(key), model:serviceModel(model) }
}

const blocked = new BlockList()
for (const [subnet, bits] of [
  ['0.0.0.0',8],['10.0.0.0',8],['100.64.0.0',10],['127.0.0.0',8],['169.254.0.0',16],
  ['172.16.0.0',12],['192.0.0.0',24],['192.168.0.0',16],['224.0.0.0',3]
]) blocked.addSubnet(subnet, bits)

export async function upstream(url, key, payload, signal, contentType='application/json', google=false) {
  // 只连接刚校验过的地址。https.request 不跟随跳转，保留原域名用于证书校验。
  const { address } = await lookup(url.hostname, { family: 4 })
  if (blocked.check(address)) throw new Notice('请使用公网中转域名。')
  return new Promise((resolve, reject) => {
    const req = request(url, {
      method: payload ? 'POST' : 'GET', family: 4, agent: false, signal,
      lookup: (_host, _opts, cb) => cb(null, address, 4),
      headers: { ...(google ? {'x-goog-api-key':key} : {Authorization:'Bearer '+key}), Accept: 'application/json',
        ...(payload && { 'Content-Type': contentType, 'Content-Length': Buffer.byteLength(payload) }) }
    }, resolve)
    req.on('error', reject)
    req.end(payload)
  })
}
