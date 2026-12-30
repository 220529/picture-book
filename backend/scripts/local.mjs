// 只为本机开发启动。开发容器可复用，测试容器独占一块内存盘。
import { execFileSync, spawn } from 'node:child_process'
import { randomBytes, randomUUID } from 'node:crypto'
import { once } from 'node:events'
import { setTimeout as sleep } from 'node:timers/promises'

const action = process.argv[2]
const testing = ['test','browser','capacity','rehearsal','mobile','preview','dev-check'].includes(action)
if (!testing && !['up','stop','migrate','api','worker','bootstrap','backup','restore','scheduled','dev','watch'].includes(action)) {
  throw Error('未知的开发命令')
}
const name = testing ? 'picture-book-test-'+randomUUID() : 'picture-book-dev-db'
const db = testing ? 'pb_test' : 'pb_dev'
const label = 'io.picturebook.scope'
const volume = 'picture-book-dev-v1'
const run = (args, env=process.env) => execFileSync('docker',args,{encoding:'utf8',env,stdio:['ignore','pipe','pipe']}).trim()
const context = run(['context','show'])
const docker = (...args) => run(['--context',context,...args])
if (!docker('context','inspect',context,'--format','{{.Endpoints.docker.Host}}').startsWith('unix://')) {
  throw Error('需要本机 Docker Unix 上下文')
}
const known = docker('ps','-aq','--filter','name=^/'+name+'$')
if (known && (testing || docker('inspect',name,'--format','{{index .Config.Labels "io.picturebook.scope"}}')!==db)) {
  throw Error('同名容器不属于本开发环境')
}
const children = new Set()
let testContainer
let stopping = false
function stop() {
  stopping = true
  for (const child of children) child.kill('SIGTERM')
}
process.once('SIGINT',stop)
process.once('SIGTERM',stop)
async function main() {
  if (action==='stop') {
    if (known) docker('stop',name)
    return
  }
  if (!known) {
    if (!testing && docker('volume','ls','--filter','name=^'+volume+'$','--format','{{.Name}}')) {
      throw Error('专用卷存在但开发容器丢失。请核对原容器和数据，拒绝接管或覆盖。')
    }
    const storage = testing ?
      ['--rm','--tmpfs','/var/lib/postgresql:rw,noexec,nosuid,nodev,size='+(action==='capacity'?'512m':'192m')] :
      ['--mount','type=volume,src='+volume+',dst=/var/lib/postgresql']
    const cid = run(['--context',context,'run','--detach','--pull=never','--name',name,
      '--label',label+'='+db,'--publish','127.0.0.1::5432',...storage,
      '-e','POSTGRES_PASSWORD','-e','POSTGRES_DB='+db,'postgres:18-alpine'],
      {...process.env, POSTGRES_PASSWORD:randomBytes(32).toString('hex')})
    if (testing) testContainer=cid
  } else if (docker('inspect',name,'--format','{{.State.Running}}')!=='true') docker('start',name)
  let ready=false
  for (let i=0;i<100 && !stopping;i++) {
    try {
      docker('exec',name,'pg_isready','-h','127.0.0.1','-U','postgres','-d',db)
      ready=true
      break
    } catch { await sleep(250) }
  }
  if (!ready) throw Error('数据库未就绪')
  const address = docker('port',name,'5432/tcp')
  if (!/^127\.0\.0\.1:\d+$/.test(address)) throw Error('数据库端口必须仅绑定回环地址')
  console.log(name, address, db)
  if (action==='up') return
  const env = {
    ...process.env, PB_TEST_RUN:testing?randomUUID():'', PB_STAGE:testing?'test':'development', PB_DB_PORT:address.split(':')[1],
    PB_DB_PASSWORD:docker('exec',name,'printenv','POSTGRES_PASSWORD')
  }
  async function child(args) {
    const proc=spawn(process.execPath,args,{env,stdio:'inherit'})
    children.add(proc)
    const [code]=await once(proc,'exit')
    children.delete(proc)
    if (!stopping && code!==0) throw Error('子进程执行失败 '+args[0])
  }
  if (testing) {
    if(action==='preview')return child(['scripts/preview.mjs'])
    docker('exec',name,'createdb','-U','postgres','pb_drill')
    if(action==='capacity')env.PB_CAPACITY_DB=name
    if(action==='rehearsal')env.PB_REHEARSAL=name
    if(action!=='test')return child(['test/'+action+'.mjs'])
    return child(['--test','--test-concurrency=1','test/contracts.test.mjs','test/relay.test.mjs','test/objects.test.mjs','test/oss-sdk.test.mjs','test/online.test.mjs'])
  }
  if(action==='watch')return child(['scripts/watch.mjs'])
  await child(['dist/cli.js','migrate'])
  if (stopping || action==='migrate') return
  if (['bootstrap','backup','restore','scheduled'].includes(action)) return child(['dist/cli.js',action])
  const apps = action==='dev' ? ['worker','api'] : [action]
  await Promise.all(apps.map(app=>child(['dist/'+app+'/main.js']).finally(stop)))
}
try {
  await main()
} catch (error) {
  stop()
  console.error(error instanceof Error ? error.message : '开发服务异常')
  process.exitCode=1
} finally {
  if (testContainer) docker('stop','--time','5',testContainer)
}
