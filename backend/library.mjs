import {DatabaseSync} from 'node:sqlite'
import {mkdirSync, readFileSync, lstatSync} from 'node:fs'
import {join} from 'node:path'
import {randomUUID} from 'node:crypto'
import {Notice} from './errors.ts'
import {bookPath,prepareFolder} from './folders.mjs'
import {layoutFor} from './story.mjs'
import {exportBook,stageBookFiles,finishRemoval} from './books/files.mjs'
import {useTrials} from './books/trials.mjs'
import {DrawingStore} from './drawing/store.mjs'

export class Library {
  constructor(root) {
    this.folder=join(root,'books')
    mkdirSync(this.folder,{recursive:true,mode:0o700})
    this.db=new DatabaseSync(join(root,'books.sqlite'))
    try {
      // 只有持有书库写锁的实例才能判定旧请求已经中断。进程退出后 SQLite 自动释放锁。
      this.db.exec('PRAGMA locking_mode=EXCLUSIVE; PRAGMA foreign_keys=ON')
      this.transaction(()=>{
        if(![0,5].includes(this.db.prepare('PRAGMA user_version').get().user_version))throw new Notice('请选择新书库目录。')
        this.db.exec(readFileSync(new URL('../database/schema.sql',import.meta.url),'utf8'))
      })
      this.tasks=new DrawingStore(this)
      this.tasks.recover()
      for(const {book} of this.db.prepare('SELECT book FROM pending_exports').all())this.export(book)
    } catch(error) {
      this.db.close()
      if(error.errcode===5)throw new Notice('书库正在使用，请先关闭另一份绘本服务。')
      throw error
    }
  }
  transaction(fn) {
    this.db.exec('BEGIN IMMEDIATE')
    try {const result=fn();this.db.exec('COMMIT');return result}
    catch (error){this.db.exec('ROLLBACK');throw error}
  }
  shelf(){
    return this.db.prepare(`SELECT b.id,COALESCE(e.story,b.id) AS storyId,title,created,style,b.layout,b.audience,d.provider,d.model,
      COALESCE((SELECT COALESCE(j.size,'auto') FROM pages q JOIN draw_pages a ON a.num=q.num AND a.file_id=substr(q.image,5,36)
        JOIN draw_jobs j ON j.id=a.job AND j.book=q.book WHERE q.book=b.id ORDER BY q.num LIMIT 1),d.size) AS size,count(*) AS total,count(p.image) AS ready,count(p.error) AS errors,
      (SELECT image FROM pages WHERE book=b.id AND image IS NOT NULL ORDER BY num LIMIT 1) AS cover,
      (SELECT state FROM draw_jobs WHERE book=b.id ORDER BY id DESC LIMIT 1) AS taskState,
      (SELECT count(*) FROM draw_pages a JOIN draw_jobs j ON j.id=a.job
        WHERE j.book=b.id AND a.state='unknown' AND a.reviewed IS NULL) AS reviewCount,
      EXISTS(SELECT 1 FROM pending_exports WHERE book=b.id) AS exportPending
      FROM books b JOIN pages p ON b.id=p.book LEFT JOIN book_drawing d ON d.book=b.id
      LEFT JOIN book_editions e ON e.book=b.id WHERE e.removed IS NULL
      GROUP BY b.id ORDER BY created DESC,b.rowid DESC`).all()
  }
  storyId(id){
    return this.db.prepare('SELECT story FROM book_editions WHERE book=?').get(id)?.story??id
  }
  editions(id){
    const story=this.storyId(id)
    return this.db.prepare(`SELECT b.id,b.style,count(*) AS total,count(p.image) AS ready
      FROM books b JOIN pages p ON b.id=p.book LEFT JOIN book_editions e ON e.book=b.id
      WHERE COALESCE(e.story,b.id)=? AND e.removed IS NULL GROUP BY b.id ORDER BY b.created,b.rowid`).all(story)
  }
  trash(){
    return this.db.prepare(`SELECT b.id,b.title,b.style,e.removed FROM book_editions e JOIN books b ON b.id=e.book
      WHERE e.removed IS NOT NULL ORDER BY e.removed DESC`).all()
  }
  moveToTrash(ids){
    const insert=this.db.prepare(`INSERT INTO book_editions(book,story,removed) VALUES(?,?,?)
      ON CONFLICT(book) DO UPDATE SET removed=excluded.removed`)
    const now=Date.now()
    this.transaction(()=>{
      for(const id of ids){
        this.assertVisible(id)
        if(this.db.prepare('SELECT 1 FROM draw_jobs WHERE book=? AND finished IS NULL').get(id))
          throw new Notice('有绘制任务尚未结束，请稍后再删除。')
        insert.run(id,this.storyId(id),now)
      }
    })
  }
  emptyTrash(snapshot){
    const moved=[],dirs=[]
    let committed=false
    try{
      const count=this.transaction(()=>{
        const trash=this.trash()
        const expected=new Map(Array.isArray(snapshot)?snapshot.map(b=>[b?.id,b?.removed]):[])
        if(!trash.length||snapshot?.length!==trash.length||expected.size!==trash.length||
          trash.some(b=>expected.get(b.id)!==b.removed))throw new Notice('回收站内容已变化，请刷新后重新确认。')
        const images=this.db.prepare('SELECT num,file_id FROM draw_pages p JOIN draw_jobs j ON p.job=j.id WHERE j.book=? AND file_id IS NOT NULL')
        for(const {id} of trash){
          if(this.db.prepare('SELECT 1 FROM draw_jobs WHERE book=? AND finished IS NULL').get(id))
            throw new Notice('有绘制任务尚未结束，请稍后再清空。')
          const dir=this.directory(id)
          stageBookFiles(dir,id,images.all(id),moved)
          dirs.push(dir)
          this.db.prepare("UPDATE manuscripts SET state='discarded',book=NULL WHERE state='saved' AND book=?").run(id)
          this.db.prepare('DELETE FROM pages WHERE book=?').run(id)
          this.db.prepare('DELETE FROM books WHERE id=?').run(id)
        }
        return trash.length
      })
      committed=true
      return {count}
    }finally{finishRemoval(moved,dirs,committed)}
  }
  restore(id){
    const result=this.db.prepare('UPDATE book_editions SET removed=NULL WHERE book=? AND removed IS NOT NULL').run(id)
    if(!result.changes)throw new Notice('回收站内容已变化，请刷新。')
  }
  assertVisible(id){
    if(this.db.prepare('SELECT 1 FROM book_editions WHERE book=? AND removed IS NOT NULL').get(id))
      throw new Notice('此版本已在回收站，请先恢复。')
  }
  // 只在本机记住分组编号和并发数，不写入可分享的绘本文件。
  drawing(id){
    const row=this.db.prepare('SELECT provider,model,concurrency,automatic,size,quality FROM book_drawing WHERE book=?').get(id)
    if(!row)return
    return {provider:row.provider,model:row.model,concurrency:row.concurrency,...(row.automatic&&{automatic:true}),
      ...(row.size&&{size:row.size}),...(row.quality&&{quality:row.quality})}
  }
  saveDrawing(id,options){
    const {provider,model,concurrency,automatic,size,quality}=options
    this.db.prepare(`INSERT INTO book_drawing(book,provider,model,concurrency,size,quality,automatic) VALUES(?,?,?,?,?,?,?)
      ON CONFLICT(book) DO UPDATE SET provider=excluded.provider,model=excluded.model,concurrency=excluded.concurrency,
        size=excluded.size,quality=excluded.quality,automatic=excluded.automatic`).run(id,provider,model,concurrency,size??null,quality??null,Number(!!automatic))
  }
  hasReference(id){
    return !!this.db.prepare('SELECT 1 FROM book_references WHERE book=?').get(id)
  }
  reference(id){
    return this.db.prepare('SELECT image FROM book_references WHERE book=?').get(id)?.image
  }
  imageDetails(id){
    const rows=this.db.prepare(`SELECT p.num,p.image,j.origin,j.size,j.quality,j.model,j.provider,d.started,d.finished,
      (SELECT count(*) FROM draw_pages a JOIN draw_jobs b ON a.job=b.id WHERE a.num=p.num AND b.book=p.book AND a.state='saved') AS versions
      FROM pages p JOIN draw_pages d ON d.file_id=substr(p.image,5,36) AND p.num=d.num
      JOIN draw_jobs j ON j.id=d.job AND j.book=p.book WHERE p.book=?`).all(id)
    return rows.map(row=>{
      try{
        const stat=lstatSync(join(this.directory(id),row.image))
        if(stat.isFile())return {...row,bytes:stat.size}
      }catch{/* 文件缺失时仍允许查看记录和重画 */}
      return row
    })
  }
  edit(id,num,text,prompt,question,before){
    if(typeof text!=='string'||!text.trim()||typeof question!=='string'||question.length>100)throw new Notice('请填写本页文字，共读问题最多 100 字。')
    this.transaction(()=>{
      const book=this.book(id)
      const page=book.pages.find(p=>p.num===num)
      if(!page||page.text!==before?.text||page.prompt!==before?.prompt||page.question!==before?.question||
        this.db.prepare('SELECT 1 FROM draw_jobs WHERE book=? AND finished IS NULL').get(id))throw new Notice('书页状态已变，请刷新后再修改。')
      page.text=text
      const source=book.pages.map(p=>p.text).join('')
      if(source.length>6000)throw new Notice('整本故事最多 6000 字。')
      this.db.prepare('UPDATE books SET source=? WHERE id=?').run(source,id)
      this.db.prepare('UPDATE pages SET text=?,prompt=?,question=? WHERE book=? AND num=?').run(text,prompt,question.trim(),id,num)
      this.markExport(id)
    })
    this.export(id)
  }
  book(id) {
    this.assertVisible(id)
    const book=this.db.prepare('SELECT * FROM books WHERE id=?').get(id)
    if(!book) throw new Notice('未找到这本书。')
    const pages=this.db.prepare('SELECT * FROM pages WHERE book=? ORDER BY num').all(id)
    return {...book,pages:pages.map(p=>({...p,layout:layoutFor(book.layout,p.text)}))}
  }
  folderName(id){
    const row=this.db.prepare('SELECT name FROM book_folders WHERE book=?').get(id)
    if(!row)throw new Notice('未找到绘本文件夹。')
    return row.name
  }
  directory(id){
    return bookPath(this.folder,this.folderName(id))
  }
  savedManuscript({id,revision}){
    const row=this.db.prepare('SELECT revision,state,book,plan IS NOT NULL AS ready FROM manuscripts WHERE id=?').get(id)
    if(!row||row.revision!==revision)throw new Notice('书稿已变化，请刷新后再提交。')
    if(row.book)return row.book
    if(!row.ready||!['ready','failed'].includes(row.state))throw new Notice('请先确认书稿的分镜。')
  }
  create({title,source,style,cast,pages,audience,layout},drawing,draw=false,reference,storyId,manuscript,accepted=[]){
    const id=randomUUID()
    const name=prepareFolder(this.folder,{id,title:storyId?title+' · '+style.split('，')[0]:title})
    const task=this.transaction(()=>{
      this.db.prepare('INSERT INTO books VALUES(?,?,?,?,?,?,?,?)').run(id,title,source,style,cast,new Date().toISOString(),audience,layout)
      if(storyId)this.db.prepare('INSERT INTO book_editions(book,story) VALUES(?,?)').run(id,storyId)
      if(reference)this.db.prepare('INSERT INTO book_references VALUES(?,?)').run(id,reference)
      this.db.prepare('INSERT INTO book_folders VALUES(?,?)').run(id,name)
      if(drawing)this.saveDrawing(id,drawing)
      const insert=this.db.prepare('INSERT INTO pages(book,num,text,prompt,question) VALUES(?,?,?,?,?)')
      for(const page of pages) insert.run(id,page.num,page.text,page.prompt,page.question)
      this.markExport(id)
      if(accepted.length)useTrials(this.db,bookPath(this.folder,name),id,drawing,accepted)
      if(manuscript)this.db.prepare("UPDATE manuscripts SET state='saved',book=?,title='',input=NULL,plan=NULL,reference=NULL,error=NULL WHERE id=?").run(id,manuscript.id)
      if(draw)return this.tasks.insert(id,drawing,pages.filter(p=>!accepted.some(t=>t.num===p.num)))
    })
    if(!this.export(id)&&task){
      this.tasks.finish(task)
      return {id}
    }
    return {id,task}
  }
  markExport(id) {
    this.db.prepare('INSERT OR IGNORE INTO pending_exports(book) VALUES(?)').run(id)
  }
  exportPending(id) {
    return !!this.db.prepare('SELECT 1 FROM pending_exports WHERE book=?').get(id)
  }
  export(id) {
    try {
      exportBook(this.directory(id),this.book(id))
      this.db.prepare('DELETE FROM pending_exports WHERE book=?').run(id)
      return true
    } catch {
      // 已提交的图片不能因离线文件导出失败而被标成生图失败。
      console.error('离线绘本暂未更新，请检查本地目录和可用空间。')
      return false
    }
  }
}
