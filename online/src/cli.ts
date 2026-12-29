import { Database,migrate } from './adapters/db.js'
import { LocalFiles } from './adapters/storage.js'
import { backup,restore } from './modules/backup.js'
import { Identity } from './modules/identity.js'
import { Refused } from './modules/common.js'
import { createInterface } from 'node:readline/promises'

async function hidden(prompt:string) {
  if(!process.stdin.isTTY || !process.stdout.isTTY) throw Error('请在本人终端执行')
  const input=process.stdin
  input.setRawMode(true)
  input.setEncoding('utf8')
  input.resume()
  return new Promise<string>((resolve,reject)=>{
    let value=''
    const finish=(error?:Error)=>{
      input.setRawMode(false)
      input.pause()
      input.off('data',read)
      process.stdout.write('\n')
      if(error)reject(error);else resolve(value)
    }
    const read=(chunk:string)=>{
      for(const char of chunk) {
        if(char==='\u0003'){finish(Error('输入已取消'));return}
        if(char==='\r'||char==='\n'){finish();return}
        if(char==='\u007f'||char==='\b'){value=Array.from(value).slice(0,-1).join('');continue}
        if(char>=' ')value+=char
      }
    }
    input.on('data',read)
    process.stdout.write(prompt)
  })
}

const db=new Database()
const action=process.argv[2]
try {
  if(action==='migrate') {
    await migrate(db)
    console.log('数据库结构已就绪')
  } else if(action==='backup'||action==='restore') {
    const password=await hidden('独立备份口令（至少 16 位，输入不回显）: ')
    if(action==='backup'&&password!==await hidden('再次输入备份口令: '))throw Error('两次口令不一致')
    const started=performance.now()
    const run=action==='backup'?backup:restore
    const result=await run(db,new LocalFiles(),password)
    console.log(action==='backup'?'备份完成':'恢复完成，请核对成员和待核用量后再启用绘图',
      {...result,elapsedMs:Math.round(performance.now()-started)})
  } else if(action==='bootstrap' && process.stdin.isTTY && process.stdout.isTTY) {
    const terminal=createInterface({input:process.stdin,output:process.stdout})
    const login=(await terminal.question('管理员账号（默认 admin）: ')).trim()||'admin'
    terminal.close()
    const password=await hidden('设置管理员密码（至少 12 位，输入不回显）: ')
    const confirmation=await hidden('再次输入密码: ')
    if(password!==confirmation) throw Error('两次密码不一致')
    await db.tx(q=>new Identity().bootstrap(q,login,password))
    console.log('管理员账号已设置。打开 http://127.0.0.1:3210 并使用该账号密码登录。')
  } else throw Error('初始化须在交互终端执行')
} catch(e) {
  if(action==='backup'||action==='restore') {
    console.error(action==='restore'?'恢复失败，请核对口令、备份完整性、空库和空目录':'备份失败，请核对口令、文件、备份库和后台任务')
  } else console.error(e instanceof Refused?'已有账号，不能重复初始化':'初始化失败，请检查数据库、账号名和交互终端')
  process.exitCode=1
} finally {await db.close()}
