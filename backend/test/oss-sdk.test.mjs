// 真实 SDK 构造请求、签名并解析 XML。传输层完全在进程内，禁止联网。
import {test} from 'node:test'
import assert from 'node:assert/strict'
import {createRequire} from 'node:module'
import {Socket} from 'node:net'
import {randomUUID as id} from 'node:crypto'
import {mkdtemp,writeFile,chmod,rm} from 'node:fs/promises'
import {join} from 'node:path'
import {tmpdir} from 'node:os'
import {Readable} from 'node:stream'
import {buffer} from 'node:stream/consumers'
import {hash} from '../dist/adapters/db.js'
import {objectStore} from '../dist/adapters/oss.js'

const load=createRequire(import.meta.url)
const urllib=createRequire(load.resolve('ali-oss'))('urllib')

test('OSS SDK 离线验证内网 V4 请求、分片边界、轮换和删除复查',async t=>{
  const root=await mkdtemp(join(tmpdir(),'book-sdk-'))
  t.after(()=>rm(root,{recursive:true,force:true}))
  t.mock.method(Socket.prototype,'connect',()=>{throw Error('禁止联网')})
  const role=join(root,'worker.json'),db=join(root,'db.pass')
  await writeFile(db,id(),{mode:0o600})
  Object.assign(process.env,{PB_STAGE:'isolated',PB_STATE_DIR:root,PB_DB_NAME:'pb_release_mock',
    PB_DB_USER:'pb_test',PB_DB_PORT:'5432',PB_DB_PASSWORD_FILE:db,PB_STORE:'oss',
    PB_OSS_PREFIX:'qa-files',PB_OSS_BUCKET:'test-books',PB_OSS_WORKER_STS_FILE:role})
  const rotate=async (seconds=3600)=>{
    const stsToken=id()
    await writeFile(role,JSON.stringify({accessKeyId:id(),accessKeySecret:id(),stsToken,
      expiration:new Date(Date.now()+seconds*1000).toISOString()}),{mode:0o600})
    return stsToken
  }
  const initial=await rotate(),key=id(),stored=[],seen=[]
  t.mock.method(urllib,'request',async (url,opts)=>{
    const endpoint=new URL(url)
    const headers=new Headers(opts.headers)
    seen.push({method:opts.method,endpoint,token:headers.get('x-oss-security-token'),
      signed:headers.get('authorization')?.startsWith('OSS4-HMAC-SHA256 ')})
    let status=200,xml=''
    if(opts.method==='GET'&&endpoint.searchParams.has('uploads'))
      xml='<ListMultipartUploadsResult><IsTruncated>false</IsTruncated></ListMultipartUploadsResult>'
    else if(opts.method==='POST'&&endpoint.searchParams.has('uploads'))
      xml='<InitiateMultipartUploadResult><UploadId>test-upload</UploadId></InitiateMultipartUploadResult>'
    else if(opts.method==='PUT')stored.push(Buffer.from(await buffer(opts.stream)))
    else if(opts.method==='POST')xml='<CompleteMultipartUploadResult><ETag>ok</ETag></CompleteMultipartUploadResult>'
    else if(opts.method==='DELETE')status=204
    else if(opts.method==='HEAD')status=404
    const res=Readable.from(xml?[]:stored)
    res.headers={etag:'"ok"'}
    return {status,res,headers:res.headers,data:xml?Buffer.from(xml):null}
  })
  const data=Buffer.alloc(4*1024*1024+27,59)
  data.fill(1,data.length-27)
  const store=objectStore('worker')
  assert.equal(await store.put(key,data),hash(data))
  assert.deepEqual(stored.map(b=>b.length),[4194304,27])
  assert(seen.every(r=>r.token===initial))
  const refreshed=await rotate()
  assert.deepEqual(await store.get(key),data)
  assert.equal(seen.at(-1).token,refreshed)
  await store.delete(key)
  assert.deepEqual(seen.map(r=>r.method),['GET','POST','PUT','PUT','POST','GET','GET','GET','DELETE','HEAD'])
  assert(seen.every(r=>r.signed&&r.endpoint.origin==='https://test-books.oss-cn-beijing-internal.aliyuncs.com'))
  assert(seen.every(r=>r.endpoint.pathname==='/qa-files/'+key||r.endpoint.searchParams.get('prefix')==='qa-files/'+key))
  await chmod(role,0o644)
  await assert.rejects(store.get(key),/存储暂不可用/)
  await chmod(role,0o600)
  await rotate(-60)
  await assert.rejects(store.get(key),/存储暂不可用/)
  assert.equal(seen.length,10)
})
