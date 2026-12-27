import {writeFileSync,renameSync,unlinkSync,lstatSync,readFileSync} from 'node:fs'
import {randomUUID} from 'node:crypto'
import {join} from 'node:path'

export function save(path, data) {
  const tmp = path + '.' + randomUUID() + '.tmp'
  try {
    writeFileSync(tmp, data, {mode: 0o600, flag: 'wx'})
    renameSync(tmp, path)
  } catch (error) {
    if (error.code !== 'EEXIST') try { unlinkSync(tmp) } catch {}
    throw error
  }
}

export function jsonFile(root,filename){
  const path=join(root,filename)
  return {
    read(){
      try{
        const stat=lstatSync(path)
        if(!stat.isFile()||stat.size>65536)throw Error()
        return JSON.parse(readFileSync(path,'utf8'))
      }catch(e){
        if(e.code==='ENOENT')return {}
        throw e
      }
    },
    write(value){save(path,JSON.stringify(value,null,2)+'\n')}
  }
}
