import {test} from 'node:test'
import assert from 'node:assert/strict'
import {simulatedReply,validateReply,fee,tokenCount,imagePayload} from '../src/adapters/creative.ts'
import {profiles} from '../src/adapters/models.ts'
import {localModelSelfUse} from '../src/modules/model-mode.ts'
import {catalog} from '../dist/modules/models.js'
import {checkBudget} from '../dist/modules/meter.js'

const b={task:'plan',instruction:'夜色',story:'第一段。\n第二段。第三段。',count:3}
test('仅本机超级管理员默认跳过模型授权与每日次数控制，可显式恢复',()=>{
  assert.equal(localModelSelfUse(true,'development',undefined),true)
  assert.equal(localModelSelfUse(false,'development',undefined),false)
  assert.equal(localModelSelfUse(true,'development','on'),false)
  assert.equal(localModelSelfUse(true,'isolated',undefined),false)
})
test('本机自用模式可列出未分配的中转模型并跳过次数额度，开启控制后恢复检查',async()=>{
  const before={stage:process.env.PB_STAGE,controls:process.env.PB_DEV_MODEL_CONTROLS}
  const actor={library:'library',user:'user',role:'admin',superuser:true}
  const q={rows:async sql=>sql.includes('FROM relay_models m')?
    [{code:'relay-self-use',kind:'text',version:'model',fen:0,remote:true,options:{}}]:[]}
  try{
    process.env.PB_STAGE='development'
    delete process.env.PB_DEV_MODEL_CONTROLS
    const models=await catalog(q,actor)
    assert.deepEqual(models.find(p=>p.code==='relay-self-use')&&{
      enabled:models.find(p=>p.code==='relay-self-use').enabled,
      allowed:models.find(p=>p.code==='relay-self-use').allowed
    },{enabled:true,allowed:true})
    await checkBudget({},actor,'text',1,0)
    process.env.PB_DEV_MODEL_CONTROLS='on'
    assert.equal((await catalog(q,actor)).some(p=>p.code==='relay-self-use'),false)
    const limited={one:async()=>({daily_images:0,daily_text:0,daily_fen:0,day:'today'}),
      rows:async()=>[{kind:'text',reserved:0,settled:0,review:0,charged:0,budgeted:0,held:0,quota:0}]}
    await assert.rejects(checkBudget(limited,actor,'text',1,0),/今日额度不足/)
  }finally{
    if(before.stage===undefined)delete process.env.PB_STAGE;else process.env.PB_STAGE=before.stage
    if(before.controls===undefined)delete process.env.PB_DEV_MODEL_CONTROLS;else process.env.PB_DEV_MODEL_CONTROLS=before.controls
  }
})
test('本机协议支持故事、连续对话、原文分镜与改写，独立保留来源',()=>{
  const story={...b,task:'story'}
  assert(validateReply(story,simulatedReply(story,[])).answer.includes('夜色'))
  const chat={...b,task:'chat'}
  assert.match(validateReply(chat,simulatedReply(chat,['上一段'])).answer,/接着/)
  for(const task of ['plan','rewrite']){
    const input={...b,task}
    const result=validateReply(input,simulatedReply(input,[]))
    assert.equal(result.pages.length,3)
    assert.equal(result.pages.map(p=>p.source).join(''),b.story.replace(/\s/g,''))
    assert.equal(result.pages[0].body===result.pages[0].source,task==='plan')
    assert.deepEqual(result.pages.map(p=>p.continuation),[null,1,null])
  }
})
test('错误页数、顺序、跨机位、漏字、私自改正文与空提示词均不采用',()=>{
  for(const change of [p=>p.pop(),p=>p.reverse(),p=>p[2].continuation=1,p=>p[0].source='少',
    p=>p[0].body='多',p=>p[1].prompt=' ',p=>p[1].scene='切景']){
    const result=simulatedReply(b,[])
    change(result.pages)
    assert.throws(()=>validateReply(b,result))
  }
})
test('账单缺失或无效不能算作免费，拒绝外链和非 PNG 回执',()=>{
  assert.equal(tokenCount({usage:{total_tokens:9,prompt_tokens:2,completion_tokens:3}}),9)
  assert.equal(tokenCount({usage:{total_tokens:0}}),0)
  assert.equal(tokenCount({usage:{prompt_tokens:2,completion_tokens:3}}),5)
  assert.equal(tokenCount({usage:{input_tokens:4,output_tokens:0}}),4)
  for(const usage of [{total_tokens:-1},{total_tokens:1.5},{prompt_tokens:2},{input_tokens:1,output_tokens:'3'},{}])
    assert.equal(tokenCount({usage}),undefined)
  assert.equal(fee({usage:{cost_fen:0}}),0)
  assert.equal(fee({usage:{cost_fen:12}}),12)
  for(const cost_fen of [-1,1.1,'3',undefined])assert.equal(fee({usage:{cost_fen}}),null)
  for(const data of [[],[{url:'https://example.invalid'}],[{b64_json:'Zm9v'}]])assert.throws(()=>imagePayload({data}))
  assert(profiles().some(p=>p.code==='mock'&&!p.remote))
})
