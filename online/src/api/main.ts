import { Database } from '../adapters/db.js'
import { LocalFiles } from '../adapters/storage.js'
import { start } from './app.js'

const db=new Database()
try {
  const app=await start(db,new LocalFiles(),Number(process.env.PB_PORT??3210))
  console.log('绘本开发服务',app.origin)
  const close=async()=>{await app.close();await db.close()}
  process.once('SIGTERM',close)
  process.once('SIGINT',close)
} catch {
  console.error('启动失败，请检查开发配置或端口占用')
  await db.close()
  process.exitCode=1
}
