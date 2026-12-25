import {randomUUID} from 'node:crypto'
import {join} from 'node:path'
import {mkdirSync,lstatSync,readdirSync,readFileSync,writeFileSync,renameSync,unlinkSync} from 'node:fs'
import {Notice} from '../errors.ts'

const datePattern=/^\d{4}-\d{2}-\d{2}$/
const localDay=d=>[d.getFullYear(),d.getMonth()+1,d.getDate()].map(n=>String(n).padStart(2,'0')).join('-')
const changed=()=>new Notice('对话已更新或已删除，请重新打开后再操作。')
const corrupt=()=>new Notice('这一天的对话文件无法读取，请检查本机备份。原文件未改动。')

function validChat(chat) {
  return typeof chat?.id==='string' && /^[a-f0-9-]{36}$/.test(chat.id) &&
    typeof chat.provider==='string' && typeof chat.model==='string' && Number.isSafeInteger(chat.updated) &&
    Array.isArray(chat.messages) && chat.messages.length>0 && chat.messages.length%2===0 &&
    chat.messages.every((m,i)=>m?.role===(i%2?'assistant':'user') && typeof m.content==='string' &&
      (m.title===undefined||typeof m.title==='string'))
}

// 按首次发送时的本机日期归档，跨天续聊仍写原会话。只读取选中的一天。
export class ChatHistory {
  constructor(root, now=()=>new Date()) {
    this.dir=join(root,'chats')
    this.now=now
  }
  directory() {
    const stat=lstatSync(this.dir,{throwIfNoEntry:false})
    if(stat&&!stat.isDirectory())throw new Notice('对话目录必须是本机文件夹。')
    return stat
  }
  file(day) {
    if(typeof day!=='string'||!datePattern.test(day))throw new Notice('对话日期无效。')
    this.directory()
    return join(this.dir,day+'.json')
  }
  read(day) {
    const file=this.file(day)
    const stat=lstatSync(file,{throwIfNoEntry:false})
    if(!stat)return []
    if(!stat.isFile())throw corrupt()
    let doc
    try { doc=JSON.parse(readFileSync(file,'utf8')) } catch { throw corrupt() }
    if(doc?.version!==1||doc.day!==day||!Array.isArray(doc.chats)||!doc.chats.every(validChat)||
       new Set(doc.chats.map(c=>c.id)).size!==doc.chats.length)throw corrupt()
    return doc.chats
  }
  write(day,chats) {
    const file=this.file(day)
    if(!this.directory())mkdirSync(this.dir,{mode:0o700})
    const tmp=file+'.'+randomUUID()+'.tmp'
    try {
      writeFileSync(tmp,JSON.stringify({version:1,day,chats},null,2)+'\n',{flag:'wx',mode:0o600,flush:true})
      renameSync(tmp,file)
    } catch(error) {
      if(error.code!=='EEXIST')try{unlinkSync(tmp)}catch{}
      throw new Notice('对话保存失败，请检查本机目录和磁盘空间。')
    }
  }
  days() {
    return this.directory()?readdirSync(this.dir,{withFileTypes:true})
      .filter(e=>e.isFile()&&e.name.endsWith('.json')&&datePattern.test(e.name.slice(0,-5)))
      .map(e=>e.name.slice(0,-5)).sort().reverse():[]
  }
  list({day,id,indexOnly}={}) {
    const days=this.days()
    if(indexOnly)return {days}
    const selected=day??days[0]??localDay(this.now())
    return this.describe(days,selected,this.read(selected),id)
  }
  describe(days,day,chats,id) {
    const sessions=chats.map(chat=>({
      id:chat.id,updated:chat.updated,
      title:(chat.messages.findLast(m=>m.title)?.title||chat.messages[0].content).replace(/\s+/g,' ').slice(0,48)
    }))
    const active=id===undefined?chats[0]:chats.find(c=>c.id===id)
    return {days,day,sessions,active}
  }
  find(chats,{id,revision}) {
    const chat=chats.find(c=>c.id===id)
    if(!chat||chat.messages.length!==revision)throw changed()
    return chat
  }
  remove(ref) {
    const chats=this.read(ref.day)
    const current=this.find(chats,ref)
    const remaining=chats.filter(c=>c!==current)
    if(remaining.length)this.write(ref.day,remaining)
    else unlinkSync(this.file(ref.day))
    return {ok:true}
  }
  prepare(ref,provider,model) {
    const day=ref?ref.day:localDay(this.now())
    const chats=this.read(day)
    const chat=ref?this.find(chats,ref):{id:randomUUID(),provider,model,messages:[]}
    if(chat.provider!==provider)throw new Notice('切换文本分组请新建对话，原记录仍可查看。')
    return {
      messages:chat.messages,
      append:(question,answer)=>{
        // 不同分组可以同时写完。重新读同一天的其他对话，避免旧快照覆盖新回复。
        const latest=this.read(day)
        const current=ref?this.find(latest,ref):chat
        const updated={...current,model,updated:this.now().getTime(),
          messages:[...current.messages,{role:'user',content:question},{role:'assistant',...answer}]}
        if(!validChat(updated))throw corrupt()
        const all=[updated,...latest.filter(c=>c.id!==updated.id)]
        this.write(day,all)
        return this.describe(this.days(),day,all,updated.id)
      }
    }
  }
}
