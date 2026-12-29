import {test} from 'node:test'
import assert from 'node:assert/strict'
import {simulatedReply,validateReply,fee,imagePayload} from '../src/adapters/creative.ts'
import {profiles} from '../src/adapters/models.ts'

const b={task:'plan',instruction:'夜色',story:'第一段。\n第二段。第三段。',count:3}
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
  assert.equal(fee({usage:{cost_fen:0}}),0)
  assert.equal(fee({usage:{cost_fen:12}}),12)
  for(const cost_fen of [-1,1.1,'3',undefined])assert.equal(fee({usage:{cost_fen}}),null)
  for(const data of [[],[{url:'https://example.invalid'}],[{b64_json:'Zm9v'}]])assert.throws(()=>imagePayload({data}))
  assert(profiles().some(p=>p.code==='mock'&&!p.remote))
})
