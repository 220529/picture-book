// 在临时目录执行。只用本地 Docker 和 Unix 套接字，不读取项目环境变量、数据库地址或凭据。
import { execFileSync,spawn } from 'node:child_process'
import { createServer } from 'node:net'
import { once } from 'node:events'
import { mkdtemp } from 'node:fs/promises'
import { createInterface } from 'node:readline'
import { randomUUID } from 'node:crypto'
import assert from 'node:assert/strict'

const docker = (...args) => execFileSync('docker', args, { encoding:'utf8' }).trim()
const context = docker('context','show')
const cmd = ['--context',context]
assert.match(docker(...cmd,'context','inspect',context,'--format','{{.Endpoints.docker.Host}}'), /^unix:\/\//)
const name = 'book-probe-' + randomUUID()
const dir = await mkdtemp('/tmp/book-pg-')
const server = spawn('docker',[...cmd,'run','--rm','-i','--name',name,'--pull=never',
  '--network','none','--user','postgres','--read-only','--cap-drop','ALL',
  '--tmpfs','/var/lib/postgresql:rw,noexec,nosuid,nodev,size=192m,mode=1777',
  '--entrypoint','sh','postgres:18-alpine','-euc',`
    cd /var/lib/postgresql
    initdb --no-instructions --locale=C -E UTF8 -U postgres -D data --auth=trust >/dev/null
    pg_ctl -l logfile -D data -o "-k /var/lib/postgresql -c listen_addresses=127.0.0.1 -c shared_buffers=16MB" -w start >/dev/null
    echo ready
    read done || true
    pg_ctl -D data -m fast -w stop >/dev/null
  `],{stdio:['pipe','pipe','inherit']})
const exit = once(server,'exit')
const bridge = createServer(socket => {
  const stream = spawn('docker',[...cmd,'exec','-i',name,'nc','127.0.0.1','5432'],
    {stdio:['pipe','pipe','inherit']})
  stream.stdin.on('error',()=>socket.destroy())
  socket.on('error',()=>stream.stdin.end())
  socket.on('close',()=>stream.stdin.end())
  stream.stdout.pipe(socket).pipe(stream.stdin)
})
try {
  const lines = createInterface({input:server.stdout})
  assert.deepEqual(await once(lines,'line'),['ready'])
  bridge.listen(dir+'/.s.PGSQL.5432')
  await once(bridge,'listening')
  // 每次使用新进程和独立 schema，交替运行以降低先后顺序的影响。
  for (const [i,kind] of ['direct','nest','nest','direct','direct','nest'].entries()) {
    const proc = spawn(process.execPath,['--max-old-space-size=256','case.mjs',kind,dir,String(i)],
      {stdio:'inherit', env:{PATH:process.env.PATH},timeout:60000})
    const [code,signal] = await once(proc,'exit')
    assert.equal(code,0,kind+' failed '+(signal ?? code))
  }
} finally {
  bridge.close()
  server.stdin.end('done\n')
  const [code] = await exit
  assert.equal(code,0)
}
