import {test} from 'node:test'
import assert from 'node:assert/strict'
import {Readable} from 'node:stream'
import {randomUUID as id} from 'node:crypto'
import {environment,hash} from '../dist/adapters/db.js'
import {LocalFiles} from '../dist/adapters/storage.js'
import {PrivateObjects} from '../dist/adapters/oss.js'

assert.equal(environment().stage,'test')
function bucket(){
  const objects=new Map(),pending=new Map()
  const calls={parts:0,started:0}
  const missing=()=>Object.assign(Error('not found'),{code:'NoSuchKey'})
  const client={
    async initMultipartUpload(name){
      calls.started++
      const uploadId=id()
      pending.set(uploadId,{name,parts:[]})
      return {uploadId}
    },
    async uploadPart(name,upload,number,bytes,start,end){
      const value=Buffer.from(bytes.subarray(start,end))
      calls.parts++
      pending.get(upload).parts[number-1]=value
      return {etag:hash(value)}
    },
    async completeMultipartUpload(name,upload,parts){
      const blocks=pending.get(upload).parts
      assert.deepEqual(blocks.map(hash),parts.map(p=>p.etag))
      objects.set(name,Buffer.concat(blocks))
      pending.delete(upload)
    },
    async abortMultipartUpload(name,upload){pending.delete(upload)},
    async listUploads({prefix}){return {uploads:[...pending].filter(([,p])=>p.name.startsWith(prefix))
      .map(([uploadId,{name}])=>({name,uploadId}))}},
    async getStream(name){
      if(!objects.has(name))throw missing()
      return {stream:Readable.from([objects.get(name)])}
    },
    async delete(name){objects.delete(name)},
    async head(name){if(!objects.has(name))throw missing()}
  }
  return {client,pending,objects,calls,store:(role='worker')=>new PrivateObjects('qa-books',role,async()=>client)}
}
test('本机文件与模拟私有对象使用相同的读写、校验、中断与删除约束',async t=>{
  const spool=new LocalFiles('transfer'),local=new LocalFiles(),stage=new LocalFiles('stage')
  t.after(()=>Promise.all([spool,local,stage].map(s=>s.disposeTest())))
  const fake=bucket(),remote=fake.store()
  const data=Buffer.alloc(5*1024*1024,37)
  const key=id()
  await stage.put(key,Buffer.from('暂存'))
  for(const store of [local,remote]){
    for(const invalid of ['../a','a/../../b',key+'.png','%2e%2e','/tmp/'+key])
      await assert.rejects(store.put(invalid,data))
    assert.equal(await store.put(key,data),hash(data))
    await assert.rejects(store.putStream(key,Readable.from([data]),64),/超过大小/)
    await assert.rejects(store.put(key,Buffer.alloc(0)),/空资源/)
    async function* broken(){yield data;throw Error('主动中断')}
    await assert.rejects(store.putStream(key,Readable.from(broken()),data.length),/主动中断/)
    await assert.rejects(store.get(key,hash('bad')),/校验失败/)
    assert.deepEqual(await store.get(key,hash(data)),data)
    assert.equal((await stage.get(key)).toString(),'暂存')
    await store.delete(key)
    await store.delete(key)
    await assert.rejects(store.get(key),{code:'ENOENT'})
  }
  assert(fake.calls.parts>=3)
  assert.equal(fake.pending.size,0)
  assert.equal(fake.objects.size,0)
})

test('私有对象只读角色、临时凭证刷新、上传中断及迟到删除重查',async t=>{
  t.after(()=>new LocalFiles('transfer').disposeTest())
  const {client,objects,pending,store}=bucket(),key=id()
  const worker=store()
  assert.throws(()=>new PrivateObjects('../bad','worker',async()=>client))
  let reads=0
  const get=client.getStream
  client.getStream=async name=>{
    if(!reads++)throw Object.assign(Error('凭证过期'),{code:'SecurityTokenExpired'})
    return get(name)
  }
  await worker.put(key,Buffer.from('成功'))
  assert.equal(reads,2)
  for(const role of ['api','backup']){
    await assert.rejects(store(role).put(key,Buffer.from('错误')),/只读/)
    await assert.rejects(store(role).delete(key),/只读/)
    assert.equal((await store(role).get(key)).toString(),'成功')
  }
  const remove=client.delete
  client.delete=async name=>{await remove(name);objects.set(name,Buffer.from('迟到'))}
  await assert.rejects(worker.delete(key),/迟到对象/)
  client.delete=remove
  await client.initMultipartUpload('qa-books/'+key)
  await worker.delete(key)
  assert.equal(objects.size+pending.size,0)
  client.uploadPart=async()=>{throw Error('上游故障')}
  await assert.rejects(worker.put(key,Buffer.from('中断')),/存储暂不可用/)
  assert.equal(pending.size,0)
})
