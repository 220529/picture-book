import {DatabaseSync} from 'node:sqlite'
import {mkdirSync, readFileSync} from 'node:fs'
import {join} from 'node:path'
import {randomUUID} from 'node:crypto'
import {Notice} from './errors.ts'
import {bookPath,prepareFolder} from './folders.mjs'
import {writeStory,exportBook} from './books/files.mjs'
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
        if(this.db.prepare('PRAGMA user_version').get().user_version>4)throw new Notice('请使用更新版本打开书库。')
        this.db.exec(readFileSync(new URL('../database/schema.sql',import.meta.url),'utf8'))
      })
      this.prepareFolders()
      this.tasks=new DrawingStore(this)
      this.tasks.recover()
      for(const {book} of this.db.prepare('SELECT book FROM pending_exports').all())this.export(book)
    } catch(error) {
      this.db.close()
      if(error.errcode===5)throw new Notice('书库正在使用，请先关闭另一份绘本服务。')
      throw error
    }
  }
  prepareFolders() {
    const pending=this.db.prepare('SELECT id,title FROM books WHERE id NOT IN (SELECT book FROM book_folders) ORDER BY created').all()
    for(const row of pending){
      const name=prepareFolder(this.folder,row)
      this.transaction(()=>{
        this.db.prepare('INSERT INTO book_folders VALUES(?,?)').run(row.id,name)
        this.markExport(row.id)
      })
    }
  }
  transaction(fn) {
    this.db.exec('BEGIN IMMEDIATE')
    try {const result=fn();this.db.exec('COMMIT');return result}
    catch (error){this.db.exec('ROLLBACK');throw error}
  }
  shelf(){
    return this.db.prepare(`SELECT b.id,title,created,style,d.provider,d.model,count(*) AS total,count(p.image) AS ready,count(p.error) AS errors,
      (SELECT image FROM pages WHERE book=b.id AND image IS NOT NULL ORDER BY num LIMIT 1) AS cover,
      (SELECT state FROM draw_jobs WHERE book=b.id ORDER BY id DESC LIMIT 1) AS taskState,
      (SELECT count(*) FROM draw_pages a JOIN draw_jobs j ON j.id=a.job
        WHERE j.book=b.id AND a.state='unknown' AND a.reviewed IS NULL) AS reviewCount,
      EXISTS(SELECT 1 FROM pending_exports WHERE book=b.id) AS exportPending
      FROM books b JOIN pages p ON b.id=p.book LEFT JOIN book_drawing d ON d.book=b.id
      GROUP BY b.id ORDER BY created DESC`).all()
  }
  // 只在本机记住分组编号和并发数，不写入可分享的绘本文件。
  drawing(id){
    return this.db.prepare('SELECT provider,model,concurrency FROM book_drawing WHERE book=?').get(id)
  }
  saveDrawing(id,{provider,model,concurrency}){
    this.db.prepare(`INSERT INTO book_drawing(book,provider,model,concurrency) VALUES(?,?,?,?)
      ON CONFLICT(book) DO UPDATE SET provider=excluded.provider,model=excluded.model,concurrency=excluded.concurrency`).run(id,provider,model,concurrency)
  }
  book(id) {
    const book=this.db.prepare('SELECT * FROM books WHERE id=?').get(id)
    if(!book) throw new Notice('未找到这本书。')
    return {...book,pages:this.db.prepare('SELECT * FROM pages WHERE book=? ORDER BY num').all(id)}
  }
  folderName(id){
    const row=this.db.prepare('SELECT name FROM book_folders WHERE book=?').get(id)
    if(!row)throw new Notice('未找到绘本文件夹。')
    return row.name
  }
  directory(id){
    return bookPath(this.folder,this.folderName(id))
  }
  create({title,source,style,cast,pages},drawing,draw=false){
    const id=randomUUID()
    const name=prepareFolder(this.folder,{id,title})
    const dir=bookPath(this.folder,name)
    writeStory(dir,source)
    const task=this.transaction(()=>{
      this.db.prepare('INSERT INTO books VALUES(?,?,?,?,?,?)').run(id,title,source,style,cast,new Date().toISOString())
      this.db.prepare('INSERT INTO book_folders VALUES(?,?)').run(id,name)
      if(drawing)this.saveDrawing(id,drawing)
      const insert=this.db.prepare('INSERT INTO pages(book,num,text,prompt) VALUES(?,?,?,?)')
      for(const page of pages) insert.run(id,page.num,page.text,page.prompt)
      this.markExport(id)
      if(draw)return this.tasks.insert(id,drawing,pages)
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
