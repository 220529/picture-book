import assert from 'node:assert/strict'
import {randomUUID as id} from 'node:crypto'
import dns from 'node:dns/promises'
import https from 'node:https'
import {Readable} from 'node:stream'
import {EventEmitter} from 'node:events'
import {mockImage} from '../dist/worker/images.js'
import {openKey} from '../dist/adapters/relay-credentials.js'

export async function relayManagement(t,{admin,creator,manager,get,drain,single}){
  assert.equal(process.env.PB_STAGE,'test')
  const path='admin/relays'
  const service={name:'星星',base:'https://test.invalid/custom/v1',key:id(),models:[
    {kind:'text',model:'qa/author',fen:2,options:{effort:'medium'}},
    {kind:'image',model:'qa-illustrator',fen:20,options:{quality:'high'}}
  ]}
  const fixture=mockRelay(t.mock,service.key)
  const {calls}=fixture
  t.after(()=>{delete process.env.PB_RELAY_TEST_FIXTURE})
  await exercise({admin,creator,manager,get,drain,single,service,fixture,calls,path})
}

export function mockRelay(mock,key){
  assert.equal(process.env.PB_STAGE,'test')
  const calls=[]
  const fixture={calls,mixed:false,missingFee:false}
  mock.method(dns.Resolver.prototype,'resolve4',async()=>fixture.mixed?['8.8.8.8','127.0.0.1']:['8.8.8.8'])
  mock.method(https,'request',(options,respond)=>{
    const req=new EventEmitter()
    req.end=body=>{
      const b=body?JSON.parse(body):{}
      calls.push({path:options.path,body:b,method:options.method,correct:options.hostname==='8.8.8.8'&&
        options.servername==='test.invalid'&&options.headers.authorization==='Bearer '+key})
      const doc={model:b.model,usage:fixture.missingFee?{}:{cost_fen:1}}
      if(fixture.tokens)doc.usage.total_tokens=fixture.tokens
      if(options.method==='GET')doc.data=[{id:'qa/author'},{id:'qa-illustrator'},{id:'qa/author'},{id:'bad name'}]
      else if(b.model==='qa/author')doc.choices=[{message:{content:JSON.stringify({answer:'小鹿。',pages:[]})}}]
      else doc.data=[{b64_json:mockImage({frame:b.size==='1024x1024'?b.size:'landscape',num:1,model:b.model,id:id(),prompt:'鹿'}).toString('base64')}]
      respond(Object.assign(Readable.from([Buffer.from(JSON.stringify(doc))]),{statusCode:200}))
    }
    return req
  })
  process.env.PB_RELAY_TEST_FIXTURE='yes'
  return fixture
}

async function exercise({admin,creator,manager,get,drain,single,service,fixture,calls,path}){
  await creator.get(path,403)
  await creator.put(path,service,403)
  await creator.post(path+'/discover',{},403)
  await creator.post(path+'/probe',{},403)
  for(const base of ['http://test.invalid','https://localhost','https://127.0.0.1','https://user@test.invalid',
    'https://test.invalid/?token=1','https://test.invalid/../admin','https://test.invalid:3000'])
    await admin.put(path,{...service,base},400)
  await admin.put(path,{...service,models:[service.models[0],service.models[0]]},400)
  await admin.put(path,{...service,models:[{...service.models[0],options:{quality:'low'}}]},400)
  const {id:serviceId}=await admin.put(path,service)
  const saved={id:serviceId,revision:1,base:service.base}
  const listing=await admin.get(path)
  assert(!JSON.stringify(listing).includes(service.key))
  assert(!JSON.stringify(listing).includes('encrypted_key'))
  const {encrypted_key}=await get('SELECT encrypted_key FROM relay_services WHERE id=$1',serviceId)
  assert(!encrypted_key.includes(service.key))
  assert.throws(()=>openKey(id(),service.base,encrypted_key))
  assert.throws(()=>openKey(serviceId,service.base+'x',encrypted_key))
  const [text,image]=listing.services[0].models
  const second=await admin.put(path,{...service,name:'另一组',base:'https://second.invalid',key:id(),models:[service.models[0]]})
  assert.equal((await admin.get(path)).services.length,2)
  await admin.send('DELETE',path,200,{id:second.id,revision:1})
  assert(!text.enabled&&!image.enabled)
  await admin.post(path+'/discover',{...saved,base:'https://wrong.invalid'},400)
  fixture.mixed=true
  await admin.post(path+'/discover',saved,502)
  assert.equal(calls.length,0)
  fixture.mixed=false
  assert.deepEqual(await admin.post(path+'/discover',saved),{models:['qa/author','qa-illustrator']})
  assert.equal(calls[0].path,'/custom/v1/models')
  const probe={operation:id(),kind:'text',model:text.code,confirmFen:2}
  await admin.post(path+'/probe',probe,409)
  await admin.put('models/'+text.code,{enabled:true,preferred:true})
  await admin.put('models/'+image.code,{enabled:true})
  await admin.post(path+'/probe',probe,409)
  const settings={text:1000,images:1000,fen:500}
  await admin.put('budgets/'+manager.id,{...settings,models:['writer','mock',text.code,image.code]})
  await admin.post(path+'/probe',probe,429)
  await admin.put('budgets/library',settings)
  await admin.post(path+'/probe',{...probe,confirmFen:3},409)
  const me=await admin.get('me')
  assert(!JSON.stringify(me).includes(service.key)&&!JSON.stringify(me).includes(service.base))
  assert(me.models.find(m=>m.code===text.code).preferred)
  assert.deepEqual(await admin.post(path+'/probe',probe),{sample:'小鹿。',actual:1})
  await admin.post(path+'/probe',probe,409)
  assert.equal(calls.length,2)
  assert.equal(calls[1].body.reasoning_effort,'medium')
  const story=await admin.post('writing',{model:text.code,confirmFen:2,operation:id(),task:'story',instruction:'新故事',story:'',count:1})
  assert.equal(story.answer,'小鹿。')
  assert.equal(calls[2].path,'/custom/v1/chat/completions')
  assert.equal((await admin.get('receipts')).find(r=>r.model===text.code).model_version,'qa/author')
  fixture.missingFee=true
  const visual={model:image.code,operation:id(),kind:'image',confirmFen:20}
  const pic=await admin.post(path+'/probe',visual)
  assert.equal(pic.actual,null)
  assert.equal(Buffer.from(pic.preview,'base64').readUInt32BE(16),256)
  const receipt=await get('SELECT state,attempt_id FROM usage_ledger WHERE operation_id=$1',visual.operation)
  assert.equal(receipt.state,'review')
  await admin.post('admin/reviews/'+receipt.attempt_id,{charged:false})
  fixture.missingFee=false
  const work=await admin.post('works',single,201)
  const job=await admin.post('works/'+work.id+'/draws',{model:image.code,operation:id(),revision:1,confirmFen:20},202)
  const update={...service,...saved,key:undefined,name:'星星二号'}
  await admin.put(path,{...update,key:id()},409)
  await drain()
  assert.equal((await admin.get('jobs/'+job.id)).state,'done')
  assert.equal(calls.length,5)
  assert(calls.every(c=>c.correct))
  assert(calls.slice(3).every(c=>c.body.quality==='high'&&c.path==='/custom/v1/images/generations'))
  await admin.remove('works/'+work.id,2)
  await drain()
  assert.equal((await admin.put(path,update)).created,0)
  await admin.put(path,update,409)
  await admin.put(path,{...update,revision:2,base:'https://other.invalid'},400)
  const changed=await admin.put(path,{...update,revision:2,key:id()})
  assert.equal(changed.created,2)
  assert(!(await admin.get('me')).models.some(m=>m.code===text.code))
  await admin.post(path+'/probe',{...probe,operation:id()},409)
  await admin.send('DELETE',path,200,{id:serviceId,revision:3})
  assert.deepEqual((await admin.get(path)).services,[])
  assert.equal(calls.length,5)
  // 省略预留和明确填零都关闭金额限制，成员授权、次数、重复提交检查仍生效。
  await admin.put(path,{...service,models:[{...service.models[0],fen:undefined},{...service.models[1],fen:0}]})
  const optional=(await admin.get(path)).services[0]
  const [author,artist]=optional.models
  for(const m of optional.models){
    assert.equal(m.fen,0)
    await admin.put('models/'+m.code,{enabled:true})
  }
  const unpriced={...probe,model:author.code,operation:id(),confirmFen:0}
  await admin.post(path+'/probe',unpriced,409)
  const zero={images:1000,text:100,fen:0}
  const account={...zero,models:['mock','writer',author.code,artist.code]}
  await admin.put('budgets/library',zero)
  await admin.put('budgets/'+manager.id,{...account,text:0})
  await admin.post(path+'/probe',unpriced,429)
  await admin.put('budgets/'+manager.id,account)
  fixture.tokens=37
  assert.equal((await admin.post(path+'/probe',unpriced)).actual,1)
  await admin.post(path+'/probe',unpriced,409)
  fixture.missingFee=true
  const msg={model:author.code,operation:id(),confirmFen:0,task:'story',instruction:'试写',story:'',count:1}
  assert.equal((await admin.post('writing',msg)).answer,'小鹿。')
  const illustration=await admin.post('works',single,201)
  const done=await admin.post('works/'+illustration.id+'/draws',{model:artist.code,operation:id(),revision:1,confirmFen:0},202)
  await drain()
  assert.equal((await admin.get('jobs/'+done.id)).state,'done')
  const drawingLog=await admin.get('works/'+illustration.id+'/history')
  assert.equal(drawingLog.drawings.length,1)
  assert.equal(drawingLog.drawings[0].state,'settled')
  assert.equal(drawingLog.drawings[0].actual_fen,null)
  assert.equal(drawingLog.drawings[0].total_tokens,37)
  const bills=(await admin.get('receipts')).filter(r=>[author.code,artist.code].includes(r.model))
  assert.equal(bills.length,3)
  assert(bills.every(r=>r.state==='settled'&&r.estimate_fen===0&&r.total_tokens===37))
  assert.deepEqual(bills.map(r=>r.actual_fen).sort(),[1,null,null])
  const summary=(await admin.get('usage')).rows
  assert.equal(summary.reduce((n,r)=>n+r.tokens,0),111)
  assert.equal(summary.reduce((n,r)=>n+r.unknown,0),2)
  await admin.remove('works/'+illustration.id,2)
  await drain()
  await admin.send('DELETE',path,200,{id:optional.id,revision:1})
  await admin.put('budgets/library',{text:100,images:1000,fen:500})
  await admin.put('budgets/'+manager.id,{text:100,images:1000,fen:500,models:['writer','mock']})
}
