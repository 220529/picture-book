// 在临时测试容器中验证独立角色、发布包、TLS 反代、备份和重启。仅绑定本机。
import {Client} from 'pg'
import {unzipSync} from 'fflate'
import {execFileSync,spawn} from 'node:child_process'
import {once} from 'node:events'
import {createServer as httpServer,request as proxyRequest} from 'node:http'
import {createServer,request} from 'node:https'
import {randomUUID,randomBytes} from 'node:crypto'
import {mkdtemp,writeFile,readFile,rm,mkdir,chmod,rename,copyFile} from 'node:fs/promises'
import {tmpdir} from 'node:os'
import {join} from 'node:path'
import {pathToFileURL} from 'node:url'
import {setTimeout as sleep} from 'node:timers/promises'
import assert from 'node:assert/strict'
import {bundle,verify} from '../scripts/release.mjs'
import {environment} from '../dist/adapters/db.js'

const initial=environment()
assert.equal(initial.stage,'test')
assert.match(process.env.PB_REHEARSAL,/^picture-book-test-[a-f0-9-]{36}$/)
const temp=await mkdtemp(join(tmpdir(),'book-isolated-'))
const manager=new Client({host:'127.0.0.1',...initial})
const key=join(temp,'server.key'),crt=join(temp,'cert.pem')
const children=new Set()
let proxy
try{
  const {file,version}=await bundle()
  await verify(version)
  const extracted=join(temp,'unpacked')
  await mkdir(extracted)
  execFileSync('unzip',['-qq',file,'-d',extracted],{stdio:'inherit'})
  const root=join(extracted,'backend')
  const manifest=JSON.parse(await readFile(join(root,'manifest.json'),'utf8'))
  const migrations=Object.entries(manifest.files)
    .filter(([name])=>name.startsWith('db/'))
    .map(([name,digest])=>({name:name.slice(3),digest}))
  assert.ok(migrations.length,'发布包缺少迁移')
  execFileSync('pnpm',['install','--filter','picture-book-backend','--prod','--offline','--frozen-lockfile','--ignore-scripts'],
    {cwd:extracted,stdio:'inherit',timeout:90000})
  console.log('独立压缩包解压、生产依赖锁定安装通过')
  const role='pb_check',dbName='pb_release_check',dbSecret=randomUUID()
  await manager.connect()
  await manager.query("CREATE ROLE pb_check LOGIN PASSWORD '"+dbSecret+"'")
  await manager.query('CREATE DATABASE pb_release_check OWNER pb_check')
  const state=join(temp,'state'),copy=join(temp,'copy')
  await mkdir(state);await mkdir(copy)
  const dbfile=join(temp,'db.pass'),backupfile=join(temp,'backup.pass')
  const relayFile=join(temp,'relay.master')
  await writeFile(relayFile,randomBytes(32),{mode:0o600})
  await writeFile(dbfile,dbSecret,{mode:0o600})
  await writeFile(backupfile,randomUUID(),{mode:0o600})
  const listener=httpServer()
  listener.listen(0,'127.0.0.1')
  await once(listener,'listening')
  const port=listener.address().port
  await new Promise(resolve=>listener.close(resolve))
  execFileSync('openssl',['req','-x509','-newkey','rsa:2048','-nodes','-days','1','-subj','/CN=localhost',
    '-addext','subjectAltName=IP:127.0.0.1','-keyout',key,'-out',crt],{stdio:'ignore'})
  const ca=await readFile(crt)
  proxy=createServer({key:await readFile(key),cert:ca},(req,res)=>{
    const backend=proxyRequest({host:'127.0.0.1',port,method:req.method,path:req.url,
      headers:{...req.headers,'x-forwarded-proto':'https'}},incoming=>{
      res.writeHead(incoming.statusCode,incoming.headers)
      incoming.pipe(res)
    })
    backend.on('error',()=>{res.writeHead(502);res.end()})
    req.pipe(backend)
  })
  proxy.listen(0,'127.0.0.1')
  await once(proxy,'listening')
  const origin='https://127.0.0.1:'+proxy.address().port
  Object.assign(process.env,{PB_STAGE:'isolated',PB_DB_USER:role,PB_DB_NAME:dbName,PB_DB_PASSWORD_FILE:dbfile,
    PB_ALLOW_MODELS:'no',PB_RELAY_KEY_FILE:relayFile,PB_STORE:'local',PB_PUBLIC_ORIGIN:origin,PB_STATE_DIR:state,PB_PORT:String(port),
    PB_BACKUP_COPY_DIR:copy,PB_BACKUP_PASSWORD_FILE:backupfile})
  delete process.env.PB_DB_PASSWORD
  const cli=(action,ok=true)=>{
    let succeeded=false
    try{
      execFileSync(process.execPath,[join(root,'dist/cli.js'),action],{stdio:'pipe',timeout:30000})
      succeeded=true
    }catch{}
    assert.equal(succeeded,ok,action)
  }
  cli('migrate')
  const module=path=>import(pathToFileURL(join(root,'dist',path)).href)
  const {Database}=await module('adapters/db.js')
  const {Identity}=await module('modules/identity.js')
  const db=new Database()
  const creds={login:'release',password:randomUUID()}
  try{
    const applied=await db.tx(q=>q.rows('SELECT name,digest FROM migrations ORDER BY name'))
    assert.deepEqual(applied,migrations,'数据库迁移与发布包清单不一致')
    await db.tx(q=>new Identity().bootstrap(q,creds.login,creds.password))
    assert.equal((await db.tx(q=>q.one('SELECT mode FROM release_control'))).mode,'readonly')
  }finally{await db.close()}
  cli('active',false)
  await chmod(backupfile,0o644);cli('scheduled',false);await chmod(backupfile,0o600)
  cli('scheduled')
  const status=()=>JSON.parse(execFileSync(process.execPath,[join(root,'dist/cli.js'),'status'],{encoding:'utf8'}))
  function checkBackup(works,images){
    const report=status()
    assert.equal(report.migrations,migrations.length)
    assert.equal(report.mode,'readonly')
    assert.equal(report.copyReady,true)
    assert.equal(report.latest.result,'ok')
    assert.equal(report.latest.works,works)
    assert.equal(report.latest.images,images)
    assert.ok(report.last_success)
    assert.equal(report.last_copy,report.last_success)
    return report.last_copy
  }
  checkBackup(0,0)
  console.log('首启只读，迁移名称和摘要与发布包一致',migrations.length,'项，双副本恢复点一致')
  await rename(copy,copy+'-offline')
  cli('active',false)
  assert.equal(status().copyReady,false)
  await rename(copy+'-offline',copy)
  assert.equal(status().mode,'readonly')
  await manager.query("ALTER DATABASE pb_release_check ALLOW_CONNECTIONS false")
  try{cli('active',false)}finally{await manager.query("ALTER DATABASE pb_release_check ALLOW_CONNECTIONS true")}
  assert.equal(status().mode,'readonly')
  const launch=async name=>{
    const child=spawn(process.execPath,[join(root,'dist',name,'main.js')],{stdio:['ignore','pipe','pipe']})
    children.add(child)
    child.once('exit',()=>children.delete(child))
    await Promise.race([once(child.stdout,'data'),once(child,'exit').then(()=>{throw Error(name+' 启动失败')})])
    return child
  }
  const stop=async child=>{const exited=once(child,'exit');child.kill('SIGTERM');await exited}
  let api=await launch('api')
  const worker=await launch('worker')
  const direct=await fetch('http://127.0.0.1:'+port+'/')
  assert.equal(direct.status,403)
  await direct.arrayBuffer()
  let cookie='',csrf=''
  const call=(path,body,status=200,extra={},method=body?'POST':'GET')=>new Promise((resolve,reject)=>{
    const req=request(origin+'/api/'+path,{ca,method,headers:{
      origin,cookie,'x-book-request':'1','x-book-csrf':csrf,'content-type':'application/json',...extra}},res=>{
      const chunks=[]
      res.on('data',chunk=>chunks.push(chunk))
      res.on('end',()=>{
        if(status!==res.statusCode)return reject(Error(path+' HTTP '+res.statusCode+' 预期 '+status))
        if(res.headers['set-cookie'])cookie=res.headers['set-cookie'][0].split(';')[0]
        const data=Buffer.concat(chunks)
        const value=res.headers['content-type']?.includes('json')?JSON.parse(data.toString()):data
        if(value.csrf)csrf=value.csrf
        resolve(value)
      })
    })
    req.on('error',reject)
    req.end(body?JSON.stringify(body):undefined)
  })
  await call('login',creds,403,{origin:'https://invalid.example'})
  await call('login',creds)
  assert.equal((await call('me')).mode,'readonly')
  const draft={title:'发布演练',style:'水彩',pages:Array.from({length:24},(_,i)=>({body:'树'+i,prompt:'山'}))}
  await call('works',draft,503)
  cli('active')
  const service={name:'演练中转',base:'https://service.invalid',key:randomUUID(),
    models:[{kind:'text',model:'sample',fen:3,options:{}}]}
  await chmod(relayFile,0o644)
  await call('admin/relays',service,503,{},'PUT')
  await chmod(relayFile,0o600)
  const savedRelay=await call('admin/relays',service,200,{},'PUT')
  const directory=await call('admin/relays')
  assert.equal(directory.available,false)
  assert(!JSON.stringify(directory).includes(service.key))
  await call('models/'+directory.services[0].models[0].code,{enabled:true},503,{},'PUT')
  await call('admin/relays/discover',{base:service.base,key:service.key},503)
  const work=await call('works',draft,201)
  cli('paused')
  await call('works/'+work.id+'/draws',{operation:randomUUID(),model:'mock',revision:1},503)
  await call('invites',{},503)
  cli('active')
  await call('models/mock',{enabled:true},200,{},'PUT')
  const path='works/'+work.id
  const job=await call(path+'/draws',{operation:randomUUID(),model:'mock',revision:1},202)
  async function done(url){
    for(let n=0;n<240;n++){
      const {state}=await call(url)
      if(state==='done')return
      assert(['active','queued'].includes(state))
      await sleep(500)
    }
    throw Error('独立 Worker 未按时完成')
  }
  await done('jobs/'+job.id)
  const scratch={token:randomUUID(),base:null,payload:{text:{title:'下一本',story:'第二棵树',style:2}}}
  await call('sync/drafts/new',scratch,200,{},'PUT')
  await call('sync/defaults',{art:{style:2}},200,{},'PUT')
  const before=await call(path)
  await call(path+'/page',{revision:before.revision,page:1,body:'第一棵树',prompt:'山'},200,{},'PUT')
  draft.pages[0].body='第一棵树'
  const book=await call(path)
  const positions={base:'top',pages:{8:'bottom'}}
  await call(path+'/formats',{revision:book.revision,positions},200,{},'PUT')
  const history=await call(path+'/history')
  assert.equal(history.drawings.length,24)
  assert.equal(history.versions[0].content.pages[0].body,'树0')
  const assets=book.pages.map(page=>page.reading_id)
  for(const key of [work.id,job.id,history.versions[0].id,...assets])assert.equal(key[14],'7')
  assert.equal(new Set(assets).size,24)
  const receipts=await call('receipts')
  assert.equal(receipts.filter(r=>r.state==='settled').length,24)
  await call(path+'/confirm',{revision:book.revision,assets})
  await call(path+'/progress',{revision:book.revision,page:8},200,{},'PUT')
  const reading=await call(path+'/images/'+assets[7])
  const pack=await call('exports',{work:book.id,revision:book.revision},202)
  await done('exports/'+pack.id)
  const archive=unzipSync(await call('exports/'+pack.id+'/download'))
  assert.equal(Object.keys(archive).length,26)
  assert.equal(JSON.parse(Buffer.from(archive['book.json'])).pages.length,24)
  const cover=await call(path+'/covers/'+assets[0])
  assert.equal(cover.readUInt32BE(16),120)
  cli('readonly')
  await stop(worker)
  cli('scheduled')
  const recoveryPoint=checkBackup(1,48)
  console.log('独立进程绘制 24 页、24 笔模拟结算、封面、下载解包和 48 张图备份通过')
  await stop(api)
  await call('me',undefined,502)
  await verify(version)
  api=await launch('api')
  assert.equal((await call('me')).mode,'readonly')
  assert.deepEqual(await call('admin/relays'),directory)
  cli('active')
  const preserved=await call('admin/relays',{...service,id:savedRelay.id,key:undefined,revision:1},200,{},'PUT')
  assert.equal(preserved.created,0)
  cli('readonly')
  console.log('中转密钥文件权限、外部调用关闭和重启后复用已存凭据通过')
  assert.equal((await call(path)).title,draft.title)
  assert.deepEqual(await call(path+'/covers/'+assets[0]),cover)
  await call('works',draft,503)
  await stop(api)

  // 源端已停写。用解压包和副本在同一测试容器的另一套空库、空目录恢复。
  const started=performance.now()
  const target=join(temp,'recovered'),replica=join(temp,'recovered-copy')
  await mkdir(join(target,'backup'),{recursive:true})
  await mkdir(replica)
  await copyFile(join(copy,'vault.sqlite'),join(target,'backup','vault.sqlite'))
  await manager.query('CREATE DATABASE pb_release_restore OWNER pb_check')
  Object.assign(process.env,{PB_DB_NAME:'pb_release_restore',PB_STATE_DIR:target,PB_BACKUP_COPY_DIR:replica})
  cli('migrate')
  const {restore,scheduledSecret}=await module('modules/backup.js')
  const {LocalFiles}=await module('adapters/storage.js')
  const recovery=new Database()
  try{
    const result=await restore(recovery,new LocalFiles(),await scheduledSecret())
    assert.deepEqual(result,{at:recoveryPoint,works:1,images:48,excluded:0,review:0})
  }finally{await recovery.close()}
  assert.equal(status().copyReady,false)
  cli('active',false)
  await launch('api')
  await call('me',undefined,401)
  await call('login',creds)
  const profile=await call('me')
  assert.equal(profile.mode,'readonly')
  assert.equal(profile.enabled,false)
  assert.deepEqual((await call('admin/relays')).services,[])
  const recovered=await call(path)
  assert.equal(recovered.position,8)
  assert.deepEqual(recovered.formats.positions,positions)
  assert.deepEqual(profile.preferences.art,{style:2})
  assert.deepEqual((await call('sync/drafts/new')).payload,scratch.payload)
  assert.deepEqual(await call(path+'/history'),history)
  assert.deepEqual(await call(path+'/history/'+assets[7]),reading)
  console.log('草稿、创作偏好、浮字位置、分镜历史、旧图读取和 24 笔绘图参数核对通过')
  assert.deepEqual(recovered.pages.map(p=>p.body),draft.pages.map(p=>p.body))
  assert.deepEqual(await call(path+'/images/'+assets[7]),reading)
  assert.deepEqual(await call(path+'/covers/'+assets[0]),cover)
  assert.deepEqual(await call('receipts'),receipts)
  cli('scheduled')
  checkBackup(1,48)
  console.log('本机副本恢复点',recoveryPoint,'从准备空库到核对旧会话失效、模型关闭、第 8 页续读、账单及重新备份共',Math.round(performance.now()-started),'ms')
  await call('logout',{})
  await call('me',undefined,401)
  console.log('隔离演练通过',version,'独立库、临时 HTTPS、口令文件、双副本、暂停、只读重启与退出')
}finally{
  for(const child of children){const ended=once(child,'exit');child.kill('SIGTERM');await ended}
  if(proxy)await new Promise(resolve=>proxy.close(resolve))
  await manager.end()
  await rm(temp,{recursive:true,force:true})
}
