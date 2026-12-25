import {constants,copyFileSync,lstatSync,mkdirSync,readFileSync,readdirSync} from 'node:fs'
import {join} from 'node:path'
import {Notice} from './errors.ts'

const uuid=/^[a-f0-9-]{36}$/
const asset=/^(?:story\.txt|index\.html|book\.json|\d{3}-[a-f0-9-]{36}\.(?:png|jpeg|webp))$/
const stat=path=>lstatSync(path,{throwIfNoEntry:false})
export function titleFolder(title){
  const clean=title.normalize('NFC').replace(/[\\/:*?"<>|\p{Cc}\p{Cf}]/gu,' ').replace(/\s+/g,' ').trim().replace(/^[. ]+|[. ]+$/g,'')
  const name=Array.from(clean).slice(0,60).join('')||'未命名绘本'
  return uuid.test(name)||/^(con|prn|aux|nul|com\d|lpt\d)(\.|$)/i.test(name)?'绘本 '+name:name
}

export function bookPath(root,name){
  if(!name||name==='.'||name==='..'||/[\\/]/.test(name)||!stat(root)?.isDirectory())throw new Notice('绘本目录无效。')
  const dir=join(root,name)
  if(!stat(dir)?.isDirectory())throw new Notice('绘本目录不存在或不是本地文件夹。')
  return dir
}

function belongsTo(path,id){
  const file=join(path,'book.json')
  if(!stat(path)?.isDirectory()||!stat(file)?.isFile())return false
  try{return JSON.parse(readFileSync(file,'utf8')).id===id}catch{return false}
}

// 已有编号目录保留原样。新服务首次接管时只补齐同一本书中缺少的文件。
export function prepareFolder(root,{id,title}){
  if(!uuid.test(id)||!stat(root)?.isDirectory())throw new Notice('无法定位书库。')
  const old=join(root,id)
  if(stat(old)&&!stat(old).isDirectory())throw new Notice('原绘本目录无效。')
  const base=titleFolder(title)
  for(let n=1;n<=10000;n++){
    const name=n===1?base:base+'（'+n+'）'
    const dir=join(root,name)
    try{mkdirSync(dir,{mode:0o700})}
    catch(e){
      if(e.code!=='EEXIST')throw e
      if(!belongsTo(dir,id))continue
    }
    if(stat(old)){
      const entries=readdirSync(old,{withFileTypes:true})
      for(const entry of entries){
        if(!entry.isFile()||!asset.test(entry.name))continue
        const dest=join(dir,entry.name)
        if(stat(dest)){
          if(!stat(dest).isFile())throw new Notice('绘本文件异常，请检查书库。')
          continue
        }
        copyFileSync(join(old,entry.name),dest,constants.COPYFILE_EXCL|constants.COPYFILE_FICLONE)
      }
    }
    return name
  }
  throw new Notice('同名绘本过多，无法创建文件夹。')
}
