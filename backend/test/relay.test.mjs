// 在单独的 node:test 进程拦截请求。只使用临时配置，不建立网络连接。
import {test} from 'node:test'
import assert from 'node:assert/strict'
import {randomUUID as id} from 'node:crypto'
import {EventEmitter} from 'node:events'
import https from 'node:https'
import {Readable} from 'node:stream'
import {writeText,drawImage} from '../dist/adapters/relay.js'
import {profiles} from '../dist/adapters/models.js'
import {decode} from '../dist/adapters/png.js'
import {mockImage} from '../dist/worker/images.js'

const host='model.example.invalid',ip='203.0.113.42',key=id()
Object.assign(process.env,{PB_STAGE:'isolated',PB_ALLOW_MODELS:'yes',PB_MODEL_TOKEN:key,
  PB_MODEL_HOST:host,PB_MODEL_IPV4:ip,PB_TEXT_MODEL:'text-qa',PB_TEXT_FEN:'3',
  PB_IMAGE_MODEL:'image-qa',PB_IMAGE_FEN:'25'})
const [image,text]=profiles().filter(p=>p.remote)
const png=mockImage({id:id(),model:'qa',frame:'portrait',prompt:'夜色',num:1})
const picture={model:'image-qa',data:[{b64_json:png.toString('base64')}],usage:{cost_fen:22}}
const draw=(attempt,reference)=>drawImage(image,attempt,'小鹿','640x960',reference,new AbortController().signal)

function capture(t,replies){
  const sent=[]
  t.mock.method(https,'request',(options,respond)=>{
    const req=new EventEmitter()
    req.end=body=>{
      sent.push({body,...options})
      const {status=200,doc,bytes,error}=replies.shift()??{}
      if(error)return req.emit('error',error)
      const data=bytes??Buffer.from(JSON.stringify(doc))
      respond(Object.assign(Readable.from([data]),{statusCode:status}))
    }
    return req
  })
  return sent
}

test('兼容协议固定目标、尝试编号、文本上下文和费用，未同意时不派发',async t=>{
  const answer={answer:'纸船',pages:[]}
  const sent=capture(t,[{doc:{model:'text-qa',choices:[{message:{content:JSON.stringify(answer)}}],usage:{cost_fen:2}}}])
  const attempt=id(),input={task:'chat',story:'树下',count:1,instruction:'下一段'},context=['湖边']
  assert.deepEqual(await writeText(text,attempt,input,context),{result:answer,actual:2})
  const req=sent[0]
  assert.equal(req.hostname,ip)
  assert.equal(req.servername,host)
  assert.equal(req.path,'/v1/chat/completions')
  assert.equal(req.method,'POST')
  assert.equal(req.headers.host,host)
  assert.equal(req.headers['idempotency-key'],attempt)
  assert.equal(req.headers.authorization,'Bearer '+key)
  const body=JSON.parse(req.body)
  assert.equal(body.model,'text-qa')
  assert.deepEqual(JSON.parse(body.messages.at(-1).content),{context,...input})
  assert(!JSON.stringify(profiles()).includes(key))
  process.env.PB_ALLOW_MODELS='no'
  try{await assert.rejects(writeText(text,id(),input,[]),/未配置/)}
  finally{process.env.PB_ALLOW_MODELS='yes'}
  assert.equal(sent.length,1)
})

test('图片生成和参考图编辑按协议分流，原始 PNG 与费用独立校验',async t=>{
  const sent=capture(t,[{doc:picture},{doc:{...picture,usage:{}}}])
  const initial=await draw(id())
  assert.equal(initial.actual,22)
  assert(decode(initial.data,true,'portrait'))
  assert(!decode(initial.data,true,'landscape'))
  assert.equal(sent[0].path,'/v1/images/generations')
  assert.deepEqual(JSON.parse(sent[0].body),{prompt:'小鹿',n:1,size:'640x960',output_format:'png',model:'image-qa'})
  const attempt=id()
  const edit=await draw(attempt,png)
  assert.equal(edit.actual,null)
  assert.deepEqual(edit.data,png)
  assert.equal(sent.length,2)
  const req=sent[1]
  assert.equal(req.path,'/v1/images/edits')
  assert.equal(req.headers['content-length'],req.body.byteLength)
  assert.equal(req.headers['idempotency-key'],attempt)
  const form=await new Response(req.body,{headers:{'content-type':req.headers['content-type']}}).formData()
  assert.equal(form.get('model'),'image-qa')
  assert.equal(form.get('image').type,'image/png')
  assert.deepEqual(Buffer.from(await form.get('image').arrayBuffer()),png)
})

test('重定向、模型错配、超长、断线和无效响应均只尝试一次',async t=>{
  const sent=capture(t,[{status:302,doc:{}},{doc:{...picture,model:'other'}},
    {bytes:Buffer.alloc(24000001)},{error:Error(key)},{bytes:Buffer.from('invalid')}])
  for(let i=0;i<5;i++)await assert.rejects(draw(id()),{message:'模型回执不明'})
  assert.equal(sent.length,5)
  assert.equal(new Set(sent.map(req=>req.headers['idempotency-key'])).size,5)
})
