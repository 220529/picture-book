// 由 local.mjs 准备本机数据库。开发编译单独输出，和预览、打包互不清理。
import {spawn} from 'node:child_process'
import {once} from 'node:events'
import ts from 'typescript'
import {address,startFrontend} from '../../frontend/online/dev.mjs'

if(!['development','test'].includes(process.env.PB_STAGE))throw Error('请在项目根目录运行 pnpm dev')
if(process.env.PB_STORE&&process.env.PB_STORE!=='local')throw Error('热更新仅支持本地存储，请核对 PB_STORE')
const port=3210
const env={...process.env,PB_PORT:String(port),PB_VITE:'1',PB_STORE:'local',PB_ALLOW_MODELS:'no'}
let frontend,watcher,ready=false,stopping=false
let pending=Promise.resolve()
const children=new Set()

async function stopChildren(){
  ready=false
  await Promise.all([...children].map(async child=>{
    const done=once(child,'exit')
    if(!child.killed)child.kill('SIGTERM')
    await done
  }))
}
async function close(error){
  if(stopping)return
  stopping=true
  if(error){
    console.error(error.message)
    process.exitCode=1
  }
  watcher?.close()
  await Promise.all([frontend?.close(),stopChildren()])
}
process.on('SIGINT',()=>close())
process.on('SIGTERM',()=>close())

function launch(args,stdio='inherit'){
  const child=spawn(process.execPath,args,{env,stdio})
  children.add(child)
  child.once('exit',()=>children.delete(child))
  return child
}
async function cli(action){
  const [code]=await once(launch(['.dev/cli.js',action]),'exit')
  if(code!==0)throw Error('开发库操作失败 '+action)
}
async function initialize(){
  const {Database}=await import('../.dev/adapters/db.js')
  const db=new Database()
  try{
    if(await db.tx(q=>q.one('SELECT 1 FROM accounts LIMIT 1')))return
  }finally{await db.close()}
  if(!process.stdin.isTTY)throw Error('首次启动请在私人终端运行 pnpm bootstrap 设置管理员')
  console.log('首次使用本机书库，请设置管理员账号和密码。')
  await cli('bootstrap')
}

async function restart(){
  if(stopping)return
  await stopChildren()
  if(stopping)return
  await cli('migrate')
  if(stopping)return
  if(!frontend){
    await initialize()
    if(stopping)return
    frontend=await startFrontend('http://127.0.0.1:'+port,()=>ready)
    if(stopping)return frontend.close()
  }
  if(stopping)return
  for(const service of ['api','worker']){
    const child=launch(['.dev/'+service+'/main.js'],['ignore','pipe','inherit'])
    child.stdout.pipe(process.stdout,{end:false})
    // 两个入口均在完成启动后输出第一行。端口冲突时不得代理到其他进程。
    const started=await Promise.race([once(child.stdout,'data').then(()=>true),once(child,'exit').then(()=>false)])
    if(stopping)return
    if(!started)throw Error(service+' 启动失败，请检查本机端口和数据库')
    child.once('exit',()=>{
      if(!child.killed&&!stopping)void close(Error(service+' 意外退出'))
    })
  }
  ready=true
  console.log('开发服务已就绪',address,'· Ctrl+C 停止，保留本机书库')
}

// 只在整轮编译成功后切换，等待上一轮 Worker 完成本次任务再启动新进程。
let revision=0
const host=ts.createWatchCompilerHost('tsconfig.json',{outDir:'.dev'},ts.sys,undefined,undefined,
  (message,_newline,_options,errors)=>{
    if(errors===0){
      const current=++revision
      pending=pending.then(()=>current===revision&&restart()).catch(close)
    }
    else console.log(ts.flattenDiagnosticMessageText(message.messageText,'\n'))
  })
watcher=ts.createWatchProgram(host)
