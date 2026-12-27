import { catalog } from './models/catalog.mjs'
import { setImmediate as nextTurn } from 'node:timers/promises'
import { ImageRejected, Notice } from './errors.ts'
import { apiRoot, settings, upstream, validID } from './models/connection.mjs'

export { Notice, settings }

const seconds = start => +((performance.now() - start) / 1000).toFixed(2)
const reason = new Map([
  [401,'Key 未通过认证'],[403,'当前账号或模型被拒绝'],[404,'未找到接口或模型'],
  [429,'请求过多或额度不足'], [400,'请检查模型和生图参数']
])
export function parseResult(doc, generate) {
  if (!generate) return catalog(doc,'image')
  const { data, format } = decodeImage(doc)
  return { src: 'data:image/' + format + ';base64,' + data.toString('base64'),
    quality: ['low','medium','high','auto'].includes(doc.quality) ? doc.quality : '',
    responseModel: validID(doc.model) ? doc.model : '' }
}

// 正式绘图直接向书库交付二进制。试画返回浏览器所需的 data URL。
export function decodeImage(doc) {
  const row = doc?.data?.[0]
  const data = row?.b64_json ?? row?.url?.match?.(/^data:image\/(?:png|jpeg|webp);base64,(.*)$/)?.[1]
  if (!data || typeof data !== 'string') throw new Notice('中转未返回内嵌图片，请检查是否支持 b64_json。')
  const image = Buffer.from(data, 'base64')
  const mime = image.subarray(0,8).toString('hex') === '89504e470d0a1a0a' ? 'png'
    : image[0] === 255 && image[1] === 216 ? 'jpeg'
    : image.toString('ascii',0,4) === 'RIFF' && image.toString('ascii',8,12) === 'WEBP' ? 'webp' : null
  if (!mime) throw new Notice('图片格式无法识别。')
  return { data: image, format: mime }
}

export function imageOptions(input){
  const {size,quality}=input
  if(size!==undefined&&!['auto','1024x640','1536x1024','1024x1024','1024x1536','1152x1536','1152x2048','1536x864'].includes(size))
    throw new Notice('请选择可用的图片尺寸。')
  if(quality!==undefined&&!['auto','low','medium','high','1K','2K','4K'].includes(quality))
    throw new Notice('请选择可用的画质。')
  return {...(size&&{size}),...(quality&&{quality})}
}
export function checkReference(reference){
  const match=typeof reference==='string'&&/^data:image\/(png|jpeg|webp);base64,/.exec(reference)
  if(!match)throw new Notice('请选择 PNG、JPEG 或 WebP 参考图。')
  const data=Buffer.from(reference.slice(match[0].length),'base64')
  if(!data.length||data.length>4*1024*1024)throw new Notice('请选择 4 MB 以内的参考图。')
  const {format}=decodeImage({data:[{url:reference}]})
  if(format!==match[1])throw new Notice('参考图内容与格式不符。')
  return {data,format}
}
async function editBody(fields,reference){
  const {data,format}=checkReference(reference)
  const form=new FormData()
  for(const [name,value] of Object.entries(fields))form.append(name,String(value))
  form.append('image',new Blob([data],{type:'image/'+format}),'reference.'+format)
  const response=new Response(form)
  return {payload:Buffer.from(await response.arrayBuffer()),contentType:response.headers.get('content-type')}
}

async function requestImage(input, generate, download, controller, connect, parse) {
  const { base, key, model } = settings(input)
  const google=input.protocol==='gemini'
  const path=!generate?'/models':google?'/models/'+encodeURIComponent(model.replace(/^models\//,''))+':generateContent':
    input.reference?'/images/edits':'/images/generations'
  const url=new URL(apiRoot(base)+path)
  let payload,contentType='application/json'
  if(generate){
    const {size,quality}=imageOptions(input)
    if(google){
      const parts=[{text:input.prompt}]
      if(input.reference){
        const {format,data}=checkReference(input.reference)
        parts.push({inlineData:{mimeType:'image/'+format,data:data.toString('base64')}})
      }
      const ratio={'1536x1024':'3:2','1024x1024':'1:1','1024x1536':'2:3','1152x1536':'3:4','1152x2048':'9:16','1536x864':'16:9'}[size]
      const imageConfig={...(ratio&&{aspectRatio:ratio}),...(/^[124]K$/.test(quality)&&{imageSize:quality})}
      payload=JSON.stringify({contents:[{parts}],generationConfig:{responseModalities:['TEXT','IMAGE'],imageConfig}})
    }else{
      const fields={model,prompt:input.prompt,n:1,
        ...(size&&size!=='auto'&&{size}),
        ...(quality&&quality!=='auto'&&{quality})
      }
      if(input.reference)({payload,contentType}=await editBody(fields,input.reference))
      else payload=JSON.stringify(fields)
    }
  }
  const start = performance.now()
  const signal = AbortSignal.any([controller.signal, AbortSignal.timeout(generate ? 900000 : 25000)])
  const res = await connect(url, key, payload, signal, contentType, google)
  const first = seconds(start)
  if (res.statusCode !== 200) {
    res.destroy()
    const message = 'HTTP ' + res.statusCode + ' · '
    if (reason.has(res.statusCode)) throw new ImageRejected(message + reason.get(res.statusCode))
    throw new Notice(message + '中转未返回有效结果')
  }
  const parts = []
  let bytes = 0, last = -1000
  for await (const part of res) {
    bytes += part.length
    if (bytes > (generate ? 48000000 : 4000000)) throw new Notice('响应过大，已停止下载。')
    parts.push(part)
    if (generate && performance.now() - last > 800) {
      download({first, bytes})
      last = performance.now()
    }
  }
  let doc = await parse(parts)
  if(generate&&google){
    const image=doc?.candidates?.[0]?.content?.parts?.find(p=>p.inlineData?.data)?.inlineData
    if(!image)throw new Notice('Gemini 未返回插画，请核对模型及请求结果。')
    doc={data:[{b64_json:image.data}],model:doc.modelVersion}
  }
  return {doc, first, bytes, total:seconds(start)}
}

export function createImageClient(connect = upstream) {
  // 下载并行。成批返回时，每轮事件循环只开始解析一份响应，给进度和停止请求留出时间。
  let turn = Promise.resolve()
  async function parse(parts) {
    const current = turn
    turn = current.then(() => nextTurn())
    await current
    const body = parts.length === 1 ? parts[0] : Buffer.concat(parts)
    try { return JSON.parse(body.toString('utf8')) }
    catch { throw new Notice('响应不是完整的 JSON。') }
  }

  return {
    async generate(input, controller, download) {
      const {doc} = await requestImage(input, true, download, controller, connect, parse)
      return decodeImage(doc)
    },
    async trial(input, controller, download) {
      const {doc, ...transfer} = await requestImage(input, true, download, controller, connect, parse)
      return {event:'done', ...parseResult(doc, true), ...transfer}
    },
    async models(input, controller) {
      const {doc, ...transfer} = await requestImage(input, false, null, controller, connect, parse)
      return {event:'done', ...catalog(doc,'image',input.key), ...transfer}
    },
  }
}
