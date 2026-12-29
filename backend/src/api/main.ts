import { Database } from '../adapters/db.js'
import { objectStore } from '../adapters/oss.js'
import { start } from './app.js'

const db=new Database()
try {
  const app=await start(db,objectStore('api'),Number(process.env.PB_PORT??3210))
  console.log('绘本服务',app.origin)
  const close=async()=>{await app.close();await db.close()}
  process.once('SIGTERM',close)
  process.once('SIGINT',close)
} catch {
  console.error('启动失败，请检查运行配置或端口占用')
  await db.close()
  process.exitCode=1
}
