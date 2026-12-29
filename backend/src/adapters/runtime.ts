import {isAbsolute,resolve} from 'node:path'
import {readFileSync,statSync} from 'node:fs'

export function publicOrigin(value:string|undefined){
  if(!value||!/^https:\/\/[a-z0-9.-]+(?::\d+)?$/.test(value)||new URL(value).origin!==value)
    throw Error('隔离环境需指定 HTTPS 同源地址')
  return value
}
export function statePath(name:string){
  if(process.env.PB_STAGE!=='isolated')return '.runtime/'+name
  const root=process.env.PB_STATE_DIR??''
  if(!isAbsolute(root)||root==='/'||!statSync(root).isDirectory())throw Error('缺少独立运行目录')
  return resolve(root,name)
}
export function databaseOptions(){
  const stage=process.env.PB_STAGE
  const port=Number(process.env.PB_DB_PORT)
  if(!Number.isInteger(port)||port<1||port>65535)throw Error('数据库端口无效')
  if(stage==='isolated'){
    const user=process.env.PB_DB_USER??'',database=process.env.PB_DB_NAME??'',file=process.env.PB_DB_PASSWORD_FILE??''
    if(!/^pb_[a-z0-9_]{3,32}$/.test(user)||!/^pb_release_[a-z0-9_]{3,32}$/.test(database)||!isAbsolute(file))
      throw Error('隔离库与角色未配置')
    const st=statSync(file)
    if(!st.isFile()||st.size>4096||st.mode&0o077||st.uid!==process.getuid?.())throw Error('数据库口令文件权限无效')
    const password=readFileSync(file,'utf8').replace(/\r?\n$/,'')
    if(password.length<16)throw Error('数据库口令无效')
    return {stage,port,password,user,database}
  }
  const password=process.env.PB_DB_PASSWORD
  if((stage!=='test'&&stage!=='development')||!password)throw Error('请使用独立环境启动')
  return {stage,port,password,user:'postgres',database:stage==='test'?'pb_test':'pb_dev'}
}
