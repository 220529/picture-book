import https from 'node:https'
import dns from 'node:dns/promises'
import {readFile} from 'node:fs/promises'
import {parseEnv} from 'node:util'
import {routeFor} from './relay-profiles.js'
import {normalizeBase,relayAllowed,type Connection} from './relay-credentials.js'
import {isIPv4} from 'node:net'
import {profiles,type Profile} from './models.js'
import {fee,imagePayload,tokenCount,simulatedReply,validateReply,type TextInput} from './creative.js'

// 对每次动态调用重新解析域名，所有 A 记录都要通过检查。直接连接检查过的 IP，TLS 仍验证原域名。
function publicAddress(ip:string){
  const [a,b,c]=ip.split('.').map(Number) as [number,number,number]
  return isIPv4(ip)&&a>0&&a<224&&a!==10&&a!==127&&!(a===100&&b>=64&&b<=127)&&
    !(a===169&&b===254)&&!(a===172&&b>=16&&b<=31)&&!(a===192&&(b===168||b===0||b===88&&c===99))&&
    !(a===198&&(b===18||b===19||b===51&&c===100))&&!(a===203&&b===0&&c===113)&&ip!=='168.63.129.16'
}
// 只向管理页传递固定文案，不回显服务响应、异常详情、凭据或解析结果。
export class RelayProblem extends Error {}

// 部分本机代理为域名分配虚拟地址。只允许开发者在本机逐个指定域名，线上及测试环境均不读取此配置。
async function localProxyAllowed(host:string){
  if(process.env.PB_STAGE!=='development')return false
  let hosts=process.env.PB_DEV_RELAY_PROXY_HOSTS
  if(hosts===undefined){
    try{hosts=parseEnv(await readFile('.env.relay.local','utf8')).PB_DEV_RELAY_PROXY_HOSTS}
    catch{return false}
  }
  return hosts?.toLowerCase().split(',').some(name=>name.trim()===host)??false
}

async function resolveService(connection:Connection){
  if(!relayAllowed())throw Error('未开放中转')
  const {hostname:host,pathname:prefix}=new URL(normalizeBase(connection.base))
  if(process.env.PB_STAGE==='test'&&!host.endsWith('.invalid'))throw Error('仅支持模拟中转')
  const resolver=new dns.Resolver({timeout:2500,tries:2})
  const answers=await resolver.resolve4(host).catch(()=>[])
  if(!answers.length)throw new RelayProblem('无法解析中转域名的 IPv4 地址，请检查域名和 DNS 设置。')
  if(!answers.every(publicAddress)){
    if(!answers.every(ip=>isIPv4(ip)&&/^198\.1[89]\./.test(ip)))
      throw new RelayProblem('中转域名包含非公网地址，已阻止连接，请检查 DNS 设置。')
    if(!await localProxyAllowed(host))throw new RelayProblem(process.env.PB_STAGE==='development'
      ?'中转域名解析到代理虚拟地址。请让该域名使用真实 DNS，或按 README 配置本机代理域名。'
      :'中转域名解析到保留地址，请使用公网 IPv4。')
  }
  return {host,ip:answers[0]!,key:connection.key,prefix}
}
export const modelName=/^[a-zA-Z0-9][a-zA-Z0-9_./:@+-]{0,159}$/
export async function discover(connection:Connection){
  const target=await resolveService(connection)
  const doc=await exchange(target,'models',AbortSignal.timeout(12000),1500000) as {data?:{id?:string}[]}
  if(!Array.isArray(doc?.data))throw new RelayProblem('模型列表缺少 data 数组，请确认接口兼容性，或手填模型 ID。')
  return [...new Set(doc.data.map(row=>row?.id).filter((id):id is string=>typeof id==='string'&&modelName.test(id)))].slice(0,1000)
}
function target(p:Profile){
  const host=process.env.PB_MODEL_HOST??''
  const ip=process.env.PB_MODEL_IPV4??''
  const key=process.env.PB_MODEL_TOKEN
  const model=process.env['PB_'+p.kind.toUpperCase()+'_MODEL']
  const [a=0,b=0]=ip.split('.').map(Number)
  if(!p.remote||!profiles().some(row=>row.code===p.code&&p.version===row.version)||!model||!key||
    !/^[a-z0-9-]+(?:\.[a-z0-9-]+)+$/.test(host)||!isIPv4(ip)||a===0||a>=224||a===10||a===127||
    (a===169&&b===254)||(a===172&&b>=16&&b<=31)||(a===192&&[0,168].includes(b))||
    (a===100&&b>=64&&b<=127)||(a===198&&[18,19].includes(b)))throw Error('未配置可用模型服务')
  return {host,ip,key,model,prefix:'/v1'}
}

async function send(p:Profile,path:string,attempt:string,fields:Record<string,unknown>,signal:AbortSignal,reference?:Buffer){
  const route=routeFor(p)
  const dest=route?{...await resolveService(route),model:route.model}:target(p)
  const {model}=dest
  let body:Buffer,contentType='application/json'
  if(reference){
    const form=new FormData()
    for(const [name,value] of Object.entries({...fields,model}))form.append(name,String(value))
    form.append('image',new Blob([Uint8Array.from(reference)],{type:'image/png'}),'reference.png')
    const response=new Response(form)
    contentType=response.headers.get('content-type')!
    body=Buffer.from(await response.arrayBuffer())
  }else body=Buffer.from(JSON.stringify({...fields,model}))
  const limit=p.kind==='image'?24000000:1500000
  return exchange(dest,path,signal,limit,{attempt,contentType,body,model})
}

function modelListStatus(status?:number){
  if(status===401)return '中转鉴权失败（401），请检查 API Key 是否正确或已失效。'
  if(status===403)return '中转拒绝访问（403），请检查 Key 的模型列表权限和访问限制。'
  if(status===404||status===405)return '模型列表接口不可用（'+status+'），请核对地址前缀和 /models 路径，或手填模型 ID。'
  if(status===429)return '中转限制了请求（429），请检查配额或稍后再试。'
  if(status&&status>=300&&status<400)return '中转返回重定向，已停止请求。请填写最终 API 地址。'
  return '模型列表接口返回异常状态'+(status?'（'+status+'）':'')+'，请检查中转服务。'
}

function exchange({host,ip,key,prefix}:{host:string;ip:string;key:string;prefix:string},
  path:string,signal:AbortSignal,limit:number,post?:{attempt:string;contentType:string;body:Buffer;model:string}){
  return new Promise<unknown>((resolve,reject)=>{
    const fail=(hint:string)=>reject(post?Error('模型回执不明'):new RelayProblem(hint))
    const req=https.request({hostname:ip,servername:host,agent:false,method:post?'POST':'GET',path:prefix+'/'+path,signal,
      headers:{host,authorization:'Bearer '+key,...post&&{'content-type':post.contentType,'content-length':post.body.length,
        'idempotency-key':post.attempt}}},res=>{
      const chunks:Buffer[]=[]
      let length=0
      res.on('error',()=>fail('读取模型列表时连接中断，请稍后重试。'))
      if(res.statusCode!==200){fail(modelListStatus(res.statusCode));res.destroy();return}
      res.on('data',(b:Buffer)=>{
        length+=b.length
        if(length>limit){fail('模型列表过大，请手填模型 ID。');res.destroy()}else chunks.push(b)
      })
      res.on('end',()=>{
        try{
          const json=Buffer.concat(chunks).toString('utf8')
          if(json.includes(key))throw Error()
          const doc=JSON.parse(json)
          if(post&&doc.model&&doc.model!==post.model)throw Error()
          resolve(doc)
        }catch{fail('未收到有效的模型列表，请核对 API 地址和返回格式，或手填模型 ID。')}
      })
    })
    req.on('error',(err:NodeJS.ErrnoException)=>{
      if(signal.aborted||err.code==='ETIMEDOUT')fail('获取模型列表超时，请检查网络或稍后重试。')
      else if(/CERT|TLS|SSL|SELF_SIGNED|UNABLE_TO_VERIFY/.test(err.code??''))fail('中转 HTTPS 验证失败，请检查证书、域名和代理设置。')
      else fail('无法连接中转服务，请检查网络和代理设置。')
    })
    req.end(post?.body)
  })
}

export async function writeText(p:Profile,attempt:string,b:TextInput,context:string[]){
  if(!p.remote)return {result:validateReply(b,simulatedReply(b,context)),actual:0}
  const doc=await send(p,'chat/completions',attempt,{...p.options?.effort&&{reasoning_effort:p.options.effort},response_format:{type:'json_object'},messages:[
    {role:'system',content:'返回 JSON 对象，answer 为中文回复，pages 为数组。story 写故事，chat 对话，二者 pages 为空。chat 讲完整故事时另附 title 作为书名，只在 answer 写正文，普通问答不提供 title。chat 有 selectedTitle 时，仅按 instruction 改写这份指定原稿，返回新版正文与 title。plan 保留原文分镜，rewrite 改写共读正文。分镜必须正好 count 页。若有 segments，按数组逐页保留原文分段。每页含 num（从1开始）、source（按顺序逐字覆盖原文）、body（正文）、prompt（插画描述）、scene（机位名）、continuation（新机位为 null，连续同机位填上页页码，切回时填该机位首页页码）。'},
    {role:'user',content:JSON.stringify({context,...b})}
  ]},AbortSignal.timeout(75000)) as {choices?:{message?:{content?:string}}[]}
  const result=validateReply(b,JSON.parse(doc.choices?.[0]?.message?.content??''))
  return {result,actual:fee(doc),tokens:tokenCount(doc)}
}

export async function drawImage(p:Profile,attempt:string,prompt:string,size:string,reference:Buffer|undefined,signal:AbortSignal,quality?:string){
  const doc=await send(p,reference?'images/edits':'images/generations',attempt,{prompt,n:1,size,output_format:'png',...(quality&&quality!=='auto'&&{quality})},
    AbortSignal.any([signal,AbortSignal.timeout(95000)]),reference)
  return {data:imagePayload(doc),actual:fee(doc),tokens:tokenCount(doc)}
}
