import {DatabaseSync} from 'node:sqlite'
import {mkdirSync, readFileSync, writeFileSync, renameSync} from 'node:fs'
import {join} from 'node:path'
import {randomUUID} from 'node:crypto'
import {Notice, settings} from './provider.mjs'
import {renderBook} from './story.mjs'

function save(path,data) {
  const tmp=path+'.'+randomUUID()+'.tmp'
  writeFileSync(tmp,data,{mode:0o600,flag:'wx'})
  renameSync(tmp,path)
}
export class Library {
  constructor(root, vault) {
    this.folder=join(root,'books')
    mkdirSync(this.folder,{recursive:true,mode:0o700})
    this.vault=vault
    this.db=new DatabaseSync(join(root,'books.sqlite'))
    this.db.exec(readFileSync(new URL('../database/schema.sql',import.meta.url),'utf8'))
  }
  transaction(fn) {
    this.db.exec('BEGIN IMMEDIATE')
    try {const result=fn();this.db.exec('COMMIT');return result}
    catch (error){this.db.exec('ROLLBACK');throw error}
  }
  providers() {return this.db.prepare('SELECT * FROM providers ORDER BY current DESC, rowid').all()}
  resolve(input) {
    const previous=this.providers().find(row=>row.id===input.id)
    if (input.id && !previous) throw new Notice('没有找到该配置。')
    const parsed=settings({base:input.base,model:input.model,key:input.key||'unchanged'})
    if (!input.key) {
      if (previous?.base!==parsed.base) throw new Notice('新增配置或修改地址时需要填写 Key。')
      parsed.key=this.vault.get(previous.id,previous.base)
    }
    return parsed
  }
  provider(id) {
    const row=this.providers().find(r=>r.id===id)
    if (!row) throw new Notice('请先在生图设置里添加中转。')
    return this.resolve(row)
  }
  configure(input) {
    const {base,key,model}=this.resolve(input)
    const id=input.id||randomUUID()
    const name=String(input.name||'').trim().slice(0,36)||new URL(base).hostname
    if (input.key) this.vault.set(id,base,key)
    this.transaction(()=>{
      this.db.exec('UPDATE providers SET current=0')
      this.db.prepare('INSERT INTO providers VALUES(?,?,?,?,1) ON CONFLICT(id) DO UPDATE SET name=excluded.name, base=excluded.base, model=excluded.model, current=1').run(id,name,base,model)
    })
    return id
  }
  remove(id) {
    const provider=this.providers().find(p=>p.id===id)
    if (!provider) throw new Notice('没有找到该配置。')
    this.vault.remove(id)
    this.transaction(()=>{
      this.db.prepare('DELETE FROM providers WHERE id=?').run(id)
      if(provider.current) this.db.exec('UPDATE providers SET current=1 WHERE rowid=(SELECT min(rowid) FROM providers)')
    })
  }
  shelf(){
    return this.db.prepare(`SELECT b.id,title,created,style,count(*) AS total,count(p.image) AS ready,
      (SELECT image FROM pages WHERE book=b.id AND image IS NOT NULL ORDER BY num LIMIT 1) AS cover
      FROM books b JOIN pages p ON b.id=p.book GROUP BY b.id ORDER BY created DESC`).all()
  }
  book(id) {
    const book=this.db.prepare('SELECT * FROM books WHERE id=?').get(id)
    if(!book) throw new Notice('未找到这本书。')
    return {...book,pages:this.db.prepare('SELECT * FROM pages WHERE book=? ORDER BY num').all(id)}
  }
  create({title,source,style,cast,pages}){
    const id=randomUUID()
    const dir=join(this.folder,id)
    mkdirSync(dir,{mode:0o700})
    save(join(dir,'story.txt'),source)
    this.transaction(()=>{
      this.db.prepare('INSERT INTO books VALUES(?,?,?,?,?,?)').run(id,title,source,style,cast,new Date().toISOString())
      const insert=this.db.prepare('INSERT INTO pages(book,num,text,prompt) VALUES(?,?,?,?)')
      for(const page of pages) insert.run(id,page.num,page.text,page.prompt)
    })
    this.export(id)
    return id
  }
  export(id) {
    const book=this.book(id)
    const dir=join(this.folder,id)
    save(join(dir,'book.json'),JSON.stringify(book,null,2))
    save(join(dir,'index.html'),renderBook(book))
  }
  write(id,num,src,model) {
    const match=/^data:image\/(png|jpeg|webp);base64,/.exec(src)
    if (!match || !this.book(id).pages[num-1]) throw new Notice('页码或图片无效。')
    const data=Buffer.from(src.slice(match[0].length),'base64')
    if ((match[1]==='png' && data.subarray(-8).toString('hex')!=='49454e44ae426082') ||
        (match[1]==='jpeg' && data.subarray(-2).toString('hex')!=='ffd9') ||
        (match[1]==='webp' && data.readUInt32LE(4)+8!==data.length)) throw new Notice('图片下载不完整。')
    const file=String(num).padStart(3,'0')+'-'+randomUUID()+'.'+match[1]
    save(join(this.folder,id,file),data)
    this.db.prepare('UPDATE pages SET image=?,model=?,error=NULL WHERE book=? AND num=?').run(file,model,id,num)
    this.export(id)
  }
  fail(id,num,reason){
    this.db.prepare('UPDATE pages SET error=? WHERE book=? AND num=?').run(reason,id,num)
    this.export(id)
  }
}
