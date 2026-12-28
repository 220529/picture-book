import {DatabaseSync} from 'node:sqlite'
import {mkdirSync, readFileSync, lstatSync} from 'node:fs'
import {join} from 'node:path'
import {randomUUID} from 'node:crypto'
import {Notice} from './errors.ts'
import {bookPath,prepareFolder} from './folders.mjs'
import {checkedPrompt} from './planning.mjs'
import {checkedSetting} from './setting.mjs'
import {layoutFor} from './story.mjs'
import {exportBook,bookFiles,trashBookFiles,sceneReference,editionBytes} from './books/files.mjs'
import {sendToTrash} from './books/systemTrash.mjs'
import {useTrials} from './books/trials.mjs'
import {DrawingStore} from './drawing/store.mjs'
import {storyNeedsReview} from '../shared/storyReview.ts'
import {sameComposition} from '../shared/bookFormat.ts'

export class Library {
  constructor(root,trash=sendToTrash) {
    this.sendToTrash=trash
    this.folder=join(root,'books')
    mkdirSync(this.folder,{recursive:true,mode:0o700})
    this.db=new DatabaseSync(join(root,'books.sqlite'))
    try {
      // 只有持有书库写锁的实例才能判定旧请求已经中断。进程退出后 SQLite 自动释放锁。
      this.db.exec('PRAGMA locking_mode=EXCLUSIVE; PRAGMA foreign_keys=ON; PRAGMA secure_delete=ON')
      this.transaction(()=>{
        const version=this.db.prepare('PRAGMA user_version').get().user_version
        if(![0,6].includes(version))throw new Notice('请选择新书库目录。')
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
    return this.db.prepare(`SELECT b.id,COALESCE(e.story,b.id) AS storyId,title,created,style,b.layout,b.audience,d.provider,d.model,f.spec,
      COALESCE((SELECT COALESCE(j.size,'auto') FROM pages q JOIN draw_pages a ON a.num=q.num AND a.file_id=substr(q.image,5,36)
        JOIN draw_jobs j ON j.id=a.job AND j.book=q.book WHERE q.book=b.id ORDER BY q.num LIMIT 1),d.size) AS size,count(*) AS total,count(p.image) AS ready,count(p.error) AS errors,
      (SELECT image FROM pages WHERE book=b.id AND image IS NOT NULL ORDER BY num LIMIT 1) AS cover,
      (SELECT state FROM draw_jobs WHERE book=b.id ORDER BY id DESC LIMIT 1) AS taskState,
      (SELECT max(a.finished) FROM draw_pages a JOIN draw_jobs j ON j.id=a.job
        WHERE j.book=b.id AND a.state='saved') AS lastDrawn,
      (SELECT count(*) FROM draw_pages a JOIN draw_jobs j ON j.id=a.job
        WHERE j.book=b.id AND a.state='unknown' AND a.reviewed IS NULL) AS reviewCount,
      EXISTS(SELECT 1 FROM pending_exports WHERE book=b.id) AS exportPending
      FROM books b JOIN pages p ON b.id=p.book LEFT JOIN book_drawing d ON d.book=b.id LEFT JOIN book_formats f ON f.book=b.id
      LEFT JOIN book_editions e ON e.book=b.id
      GROUP BY b.id ORDER BY created DESC,b.rowid DESC`).all()
      .map(({spec,...entry})=>spec?{...entry,format:JSON.parse(spec)}:entry)
  }
  storyId(id){
    return this.db.prepare('SELECT story FROM book_editions WHERE book=?').get(id)?.story??id
  }
  editions(id){
    const story=this.storyId(id)
    return this.db.prepare(`SELECT b.id,b.style,count(*) AS total,count(p.image) AS ready
      FROM books b JOIN pages p ON b.id=p.book LEFT JOIN book_editions e ON e.book=b.id
      WHERE COALESCE(e.story,b.id)=? GROUP BY b.id ORDER BY b.created,b.rowid`).all(story)
  }
  // 所有校验和数据库写入都先于移入系统废纸篓。
  deleteBooks(ids){
    this.transaction(()=>{
      const exists=this.db.prepare('SELECT 1 FROM books WHERE id=?')
      const drawing=this.db.prepare('SELECT 1 FROM draw_jobs WHERE book=? AND finished IS NULL')
      const images=this.db.prepare('SELECT num,file_id FROM draw_pages p JOIN draw_jobs j ON p.job=j.id WHERE j.book=? AND file_id IS NOT NULL')
      const books=ids.map(id=>{
        if(!exists.get(id))throw new Notice('书架内容已变化，请刷新后重新选择。')
        if(drawing.get(id))throw new Notice('有绘制任务尚未结束，请稍后再删除。')
        return bookFiles(this.directory(id),id,images.all(id))
      })
      for(const id of ids){
        this.db.prepare("UPDATE manuscripts SET state='discarded',book=NULL WHERE state='saved' AND book=?").run(id)
        this.db.prepare('DELETE FROM pages WHERE book=?').run(id)
        this.db.prepare('DELETE FROM books WHERE id=?').run(id)
      }
      trashBookFiles(this.folder,books,this.sendToTrash)
    })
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
  // 仅打开卡片信息时查询。文件缺失不影响查看时间和绘制进度。
  editionInfo(id){
    const pages=this.db.prepare('SELECT num,image FROM pages WHERE book=?').all(id)
    if(!pages.length)throw new Notice('未找到这本绘本，请刷新书架。')
    const images=pages.filter(row=>row.image)
    const {started,last,saved,active,duration}=this.tasks.summary(id)
    let bytes=null
    try{bytes=editionBytes(this.directory(id),images)}catch{/* 本机文件不可用 */}
    return {started,duration,active,bytes,redrawn:Math.max(0,saved-images.length),
      finished:!active&&images.length===pages.length?last:null}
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
  setVisualSetting(id,raw,before){
    const setting=checkedSetting(raw,true)
    this.transaction(()=>{
      const book=this.book(id)
      if(JSON.stringify(book.setting)!==JSON.stringify(checkedSetting(before))||
        this.db.prepare('SELECT 1 FROM draw_jobs WHERE book=? AND finished IS NULL').get(id))
        throw new Notice('画面设定已更新或正在绘制，请刷新后再试。')
      const update=this.db.prepare('UPDATE pages SET prompt=? WHERE book=? AND num=?')
      for(const page of book.pages)update.run(checkedPrompt(page.prompt,setting),id,page.num)
      this.db.prepare('INSERT INTO book_context(book,setting) VALUES(?,?) ON CONFLICT(book) DO UPDATE SET setting=excluded.setting')
        .run(id,JSON.stringify(setting))
      this.markExport(id)
    })
    this.export(id)
  }
  sceneReference(id,num){
    const file=this.db.prepare('SELECT image FROM pages WHERE book=? AND num=?').get(id,num)?.image
    if(file)return sceneReference(this.directory(id),num,file)
  }
  edit(id,num,text,prompt,before){
    if(typeof text!=='string'||!text.trim())throw new Notice('请填写本页文字。')
    this.transaction(()=>{
      const book=this.book(id)
      const page=book.pages.find(p=>p.num===num)
      if(!page||page.text!==before?.text||page.prompt!==before?.prompt||
        this.db.prepare('SELECT 1 FROM draw_jobs WHERE book=? AND finished IS NULL').get(id))throw new Notice('书页状态已变，请刷新后再修改。')
      page.text=text
      const source=book.pages.map(p=>p.text).join('')
      if(source.length>6000)throw new Notice('整本故事最多 6000 字。')
      this.db.prepare('UPDATE books SET source=? WHERE id=?').run(source,id)
      this.db.prepare('UPDATE pages SET text=?,prompt=? WHERE book=? AND num=?').run(text,checkedPrompt(prompt,book.setting),id,num)
      this.markExport(id)
    })
    this.export(id)
  }
  book(id) {
    const book=this.db.prepare('SELECT * FROM books WHERE id=?').get(id)
    if(!book) throw new Notice('未找到这本书。')
    const pages=this.db.prepare('SELECT * FROM pages WHERE book=? ORDER BY num').all(id)
    const spec=this.db.prepare('SELECT spec FROM book_formats WHERE book=?').get(id)?.spec
    const {original,setting}=this.db.prepare('SELECT original,setting FROM book_context WHERE book=?').get(id)??{}
    return {...book,...(original&&{original}),...(setting&&{setting:JSON.parse(setting)}),...(spec&&{format:JSON.parse(spec)}),pages:pages.map(p=>({...p,layout:layoutFor(book.layout,p.text)}))}
  }
  folderName(id){
    const row=this.db.prepare('SELECT name FROM book_folders WHERE book=?').get(id)
    if(!row)throw new Notice('未找到绘本文件夹。')
    return row.name
  }
  directory(id){
    return bookPath(this.folder,this.folderName(id))
  }
  savedManuscript({id,revision},input){
    const row=this.db.prepare('SELECT revision,state,book,plan FROM manuscripts WHERE id=?').get(id)
    if(!row||row.revision!==revision)throw new Notice('书稿已变化，请刷新后再提交。')
    if(row.book)return row.book
    if(!row.plan||!['ready','failed'].includes(row.state))throw new Notice('请先确认书稿的分镜。')
    const {book,format,input:saved}=JSON.parse(row.plan)
    if(!sameComposition(format,input.format))throw new Notice('绘本用途或跨页设置已变化，请先重新分镜。')
    if(saved.targetPages!==input.targetPages||
      JSON.stringify(saved.pageEnds)!==JSON.stringify(input.pageEnds))throw new Notice('分页要求已变化，请先重新分镜。')
    if(JSON.stringify(checkedSetting(input.outline?.setting))!==JSON.stringify(book.setting))throw new Notice('全书画面设定已变化，请核对后再生成。')
    if(storyNeedsReview(book))throw new Notice('请先打开书稿，检查故事的开头、衔接和结尾。')
    const pages=input.outline?.pages
    if((book.original??book.source)!==String(input.story??'').replace(/\r\n?/g,'\n').trim()||!Array.isArray(pages)||
      !!saved.adapt!==!!input.adapt||book.pages.length!==pages.length||
      book.outline.pages.some((p,i)=>p.end!==pages[i]?.end||p.reading!==pages[i]?.reading))
      throw new Notice('正文或分页已变化，请重新分镜后再生成。')
  }
  create({title,source,original,setting,style,cast,pages,audience,layout,format},drawing,draw=false,reference,storyId,manuscript,accepted=[],editionTask){
    const id=randomUUID()
    const name=prepareFolder(this.folder,{id,title:storyId?title+' · '+style.split('，')[0]:title})
    const task=this.transaction(()=>{
      this.db.prepare('INSERT INTO books VALUES(?,?,?,?,?,?,?,?)').run(id,title,source,style,cast,new Date().toISOString(),audience,layout)
      if(original||setting)this.db.prepare('INSERT INTO book_context(book,original,setting) VALUES(?,?,?)').run(id,original??null,setting?JSON.stringify(setting):null)
      if(format)this.db.prepare('INSERT INTO book_formats(book,spec) VALUES(?,?)').run(id,JSON.stringify(format))
      if(storyId)this.db.prepare('INSERT INTO book_editions(book,story) VALUES(?,?)').run(id,storyId)
      // 与新版和可选的绘制任务一起提交。重启时可区分设计中断和已进入绘制队列。
      if(editionTask)this.db.prepare('UPDATE edition_tasks SET result=? WHERE id=?').run(id,editionTask)
      if(reference)this.db.prepare('INSERT INTO book_references VALUES(?,?)').run(id,reference)
      this.db.prepare('INSERT INTO book_folders VALUES(?,?)').run(id,name)
      if(drawing)this.saveDrawing(id,drawing)
      const insert=this.db.prepare('INSERT INTO pages(book,num,text,prompt) VALUES(?,?,?,?)')
      for(const page of pages) insert.run(id,page.num,page.text,page.prompt)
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
