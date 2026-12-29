import { setTimeout as sleep } from 'node:timers/promises'
import { Database } from '../adapters/db.js'
import { objectStore } from '../adapters/oss.js'
import { tick } from './runner.js'

const db=new Database(),files=objectStore('worker')
let running=true
process.once('SIGTERM',()=>{running=false})
process.once('SIGINT',()=>{running=false})
console.log('绘本 Worker 已就绪，模型及存储按服务端配置执行')
try {
  while(running) {
    try {
      if(!await tick(db,files))await sleep(350)
    } catch {
      console.error('后台任务未完成，请核对数据库及存储')
      await sleep(1500)
    }
  }
} finally { await db.close() }
