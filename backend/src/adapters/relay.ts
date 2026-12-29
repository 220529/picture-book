import https from 'node:https'
import {isIPv4} from 'node:net'
import {profiles,type Profile} from './models.js'
import {fee,imagePayload,simulatedReply,validateReply,type TextInput} from './creative.js'

// 只访问部署端固定的 HTTPS 服务和公网 IP，不接受用户地址，不重定向或自动重试。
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
  return {host,ip,key,model}
}

async function send(p:Profile,path:string,attempt:string,fields:Record<string,unknown>,signal:AbortSignal,reference?:Buffer){
  const {host,ip,key,model}=target(p)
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
  return new Promise<unknown>((resolve,reject)=>{
    const fail=()=>reject(Error('模型回执不明'))
    const req=https.request({hostname:ip,servername:host,agent:false,method:'POST',path:'/v1/'+path,signal,
      headers:{host,authorization:'Bearer '+key,'content-type':contentType,'content-length':body.length,
        'idempotency-key':attempt}},res=>{
      const chunks:Buffer[]=[]
      let length=0
      res.on('error',fail)
      if(res.statusCode!==200){res.destroy();fail();return}
      res.on('data',(b:Buffer)=>{
        length+=b.length
        if(length>limit){res.destroy();fail()}else chunks.push(b)
      })
      res.on('end',()=>{
        try{
          const doc=JSON.parse(Buffer.concat(chunks).toString('utf8'))
          if(doc.model&&doc.model!==model)throw Error()
          resolve(doc)
        }catch{fail()}
      })
    })
    req.on('error',fail)
    req.end(body)
  })
}

export async function writeText(p:Profile,attempt:string,b:TextInput,context:string[]){
  if(!p.remote)return {result:validateReply(b,simulatedReply(b,context)),actual:0}
  const doc=await send(p,'chat/completions',attempt,{response_format:{type:'json_object'},messages:[
    {role:'system',content:'返回 JSON 对象，answer 为中文回复，pages 为数组。story 写故事，chat 对话，二者 pages 为空。chat 讲完整故事时另附 title 作为书名，只在 answer 写正文，普通问答不提供 title。chat 有 selectedTitle 时，仅按 instruction 改写这份指定原稿，返回新版正文与 title。plan 保留原文分镜，rewrite 改写共读正文。分镜必须正好 count 页。若有 segments，按数组逐页保留原文分段。每页含 num（从1开始）、source（按顺序逐字覆盖原文）、body（正文）、prompt（插画描述）、scene（机位名）、continuation（新机位为 null，连续同机位填上页页码，切回时填该机位首页页码）。'},
    {role:'user',content:JSON.stringify({context,...b})}
  ]},AbortSignal.timeout(75000)) as {choices?:{message?:{content?:string}}[]}
  const result=validateReply(b,JSON.parse(doc.choices?.[0]?.message?.content??''))
  return {result,actual:fee(doc)}
}

export async function drawImage(p:Profile,attempt:string,prompt:string,size:string,reference:Buffer|undefined,signal:AbortSignal,quality?:string){
  const doc=await send(p,reference?'images/edits':'images/generations',attempt,{prompt,n:1,size,output_format:'png',...(quality&&quality!=='auto'&&{quality})},
    AbortSignal.any([signal,AbortSignal.timeout(95000)]),reference)
  return {data:imagePayload(doc),actual:fee(doc)}
}
