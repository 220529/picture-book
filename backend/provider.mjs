import { request } from 'node:https'
import { lookup } from 'node:dns/promises'
import { isIP, BlockList } from 'node:net'

export class Notice extends Error {}
const validID = id => typeof id === 'string' && /^[\w./:+@-]{1,128}$/.test(id)
export function settings(input) {
  const { base, key, model } = input ?? {}
  const u = typeof base === 'string' && URL.parse(base.trim())
  if (!u || u.protocol !== 'https:' || !u.hostname.includes('.') ||
      u.username || u.password || u.search || u.hash || isIP(u.hostname) ||
      !/^[/a-zA-Z0-9_.~-]*$/.test(u.pathname)) {
    throw new Notice('请填写 HTTPS 中转地址，可包含 /v1。请勿在地址中填写密钥。')
  }
  if (typeof key !== 'string' || !/^[!-~]{1,2048}$/.test(key)) throw new Notice('请填写有效的 API Key。')
  if (!validID(model)) throw new Notice('请填写模型 ID。')
  const prefix = u.pathname.replace(/\/+$/, '')
  if (/\/(models|images\/generations|images\/edits)$/.test(prefix)) throw new Notice('请填写基础地址，去掉末尾的具体接口名。')
  return { base: u.origin + (prefix || '/v1'), key, model }
}

const blocked = new BlockList()
for (const [subnet, bits] of [
  ['0.0.0.0',8],['10.0.0.0',8],['100.64.0.0',10],['127.0.0.0',8],['169.254.0.0',16],
  ['172.16.0.0',12],['192.0.0.0',24],['192.168.0.0',16],['224.0.0.0',3]
]) blocked.addSubnet(subnet, bits)

async function upstream(url, key, payload, signal) {
  // 只连接刚校验过的地址。https.request 不跟随跳转，保留原域名用于证书校验。
  const { address } = await lookup(url.hostname, { family: 4 })
  if (blocked.check(address)) throw new Notice('请使用公网中转域名。')
  return new Promise((resolve, reject) => {
    const req = request(url, {
      method: payload ? 'POST' : 'GET', family: 4, agent: false, signal,
      lookup: (_host, _opts, cb) => cb(null, address, 4),
      headers: { 'Authorization': 'Bearer ' + key, Accept: 'application/json',
        ...(payload && { 'Content-Type': 'application/json', 'Content-Length': Buffer.byteLength(payload) }) }
    }, resolve)
    req.on('error', reject)
    req.end(payload)
  })
}

const seconds = start => +((performance.now() - start) / 1000).toFixed(2)
const reason = new Map([
  [401,'Key 未通过认证'],[403,'当前账号或模型被拒绝'],[404,'未找到接口或模型'],
  [429,'请求过多或额度不足'], [400,'请检查模型和生图参数']
])
export function parseResult(doc, generate) {
  if (!generate) {
    const list = Array.isArray(doc) ? doc : doc?.data ?? doc?.models
    if (!Array.isArray(list)) throw new Notice('中转未返回模型列表，可选内置模型或手填。')
    const models = list.map(row => typeof row === 'string' ? row : row?.id)
      .filter(id => validID(id) && /image|flux|dall[-_]?e|imagen|seedream|(?:^|[-/])wanx/i.test(id))
    return { models: [...new Set(models)].slice(0, 300) }
  }
  const row = doc?.data?.[0]
  const data = row?.b64_json ?? row?.url?.match?.(/^data:image\/(?:png|jpeg|webp);base64,(.*)$/)?.[1]
  if (!data || typeof data !== 'string') throw new Notice('中转未返回内嵌图片，请检查是否支持 b64_json。')
  const image = Buffer.from(data, 'base64')
  const mime = image.subarray(0,8).toString('hex') === '89504e470d0a1a0a' ? 'png'
    : image[0] === 255 && image[1] === 216 ? 'jpeg'
    : image.toString('ascii',0,4) === 'RIFF' && image.toString('ascii',8,12) === 'WEBP' ? 'webp' : null
  if (!mime) throw new Notice('图片格式无法识别。')
  return { src: 'data:image/' + mime + ';base64,' + image.toString('base64'),
    quality: ['low','medium','high','auto'].includes(doc.quality) ? doc.quality : '',
    responseModel: validID(doc.model) ? doc.model : '' }
}

export async function relay(input, generate, send, controller, connect=upstream) {
  const { base, key, model } = settings(input)
  const url = new URL(base + (generate ? '/images/generations' : '/models'))
  const payload = generate ? JSON.stringify({ model, prompt: input.prompt, size:'1024x640', quality:'low', n:1, response_format:'b64_json',
    ...(model==='gpt-image-2' && {output_format:'jpeg',output_compression:88}) }) : undefined
  const start = performance.now()
  const signal = AbortSignal.any([controller.signal, AbortSignal.timeout(generate ? 900000 : 25000)])
  const res = await connect(url, key, payload, signal)
  const first = seconds(start)
  if (res.statusCode !== 200) {
    res.destroy()
    throw new Notice('HTTP ' + res.statusCode + ' · ' + (reason.get(res.statusCode) ?? '中转未接受请求'))
  }
  const parts = []
  let bytes = 0, last = -1000
  for await (const part of res) {
    bytes += part.length
    if (bytes > (generate ? 48000000 : 4000000)) throw new Notice('响应过大，已停止下载。')
    parts.push(part)
    if (generate && performance.now() - last > 800) {
      send({ event:'download', first, bytes })
      last = performance.now()
    }
  }
  let obj
  try { obj = JSON.parse(Buffer.concat(parts).toString('utf8')) }
  catch { throw new Notice('响应不是完整的 JSON。') }
  const result = parseResult(obj, generate)
  send({ event:'done', ...result, first, bytes, total:seconds(start) })
}
