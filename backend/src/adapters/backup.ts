import { createCipheriv,createDecipheriv,randomBytes,randomUUID,scryptSync } from 'node:crypto'
import { existsSync,mkdirSync,statSync } from 'node:fs'
import { isAbsolute,join } from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import { statePath } from './runtime.js'
import { environment } from './db.js'
import { id,Refused } from '../modules/common.js'

// SQLite 只作本机独立备份容器。业务库始终使用 PostgreSQL。
export function backupDirectory() {
  const suffix=environment().stage==='test'?'test-'+id.parse(process.env.PB_TEST_RUN):'dev'
  return statePath(environment().stage==='isolated'?'backup':'backup-'+suffix)
}

export function replicaDirectory(){
  if(environment().stage==='test')return backupDirectory()+'-copy'
  const directory=process.env.PB_BACKUP_COPY_DIR
  if(!directory)return
  if(!isAbsolute(directory)||!existsSync(directory))throw Error('请挂载独立备份目录')
  return directory
}

function openStore(create=false,directory=backupDirectory()) {
  const path=join(directory,'vault.sqlite')
  if(!create&&!existsSync(path))throw Error('缺少已绑定的备份库')
  if(create)mkdirSync(directory,{recursive:true,mode:0o700})
  const store=new DatabaseSync(path,{timeout:1500})
  try {
    store.exec('PRAGMA secure_delete=ON; PRAGMA synchronous=FULL;')
    if(create)store.exec(`
      CREATE TABLE IF NOT EXISTS head (
        singleton INTEGER PRIMARY KEY CHECK(singleton=1), vault TEXT NOT NULL,
        salt BLOB NOT NULL, proof BLOB NOT NULL, generation TEXT, catalog BLOB
      );
      CREATE TABLE IF NOT EXISTS records (
        work TEXT NOT NULL, generation TEXT NOT NULL, part TEXT NOT NULL, body BLOB NOT NULL,
        PRIMARY KEY(work,generation,part)
      );
      CREATE TABLE IF NOT EXISTS exclusions (work TEXT PRIMARY KEY, cleanup TEXT NOT NULL);
      CREATE TABLE IF NOT EXISTS replica_binding (singleton INTEGER PRIMARY KEY CHECK(singleton=1), vault TEXT NOT NULL);
      CREATE TABLE IF NOT EXISTS password_revocations (member TEXT NOT NULL, verifier TEXT NOT NULL, PRIMARY KEY(member,verifier));
      CREATE TABLE IF NOT EXISTS disabled (library TEXT NOT NULL, member TEXT NOT NULL, PRIMARY KEY(library,member));
    `)
    return store
  } catch(error) {
    store.close()
    throw error
  }
}

// SQLite 同步提交两个独立文件。已绑定后即使环境变量漏配，也不能跳过副本。
function attach(store:DatabaseSync,publish=false){
  const head=store.prepare('SELECT vault FROM head').get()
  const bound=store.prepare('SELECT vault FROM replica_binding').get()
  if(!publish&&!bound)return false
  const directory=replicaDirectory()
  if(!directory&&!bound)return false
  if(!directory||!head||bound&&bound.vault!==head.vault)throw Error('独立副本不可用')
  if(publish&&!bound){
    const initial=openStore(true,directory)
    initial.close()
  }
  const path=join(directory,'vault.sqlite')
  const main=statSync(join(backupDirectory(),'vault.sqlite')),other=statSync(path)
  if(!other.isFile()||main.dev===other.dev&&main.ino===other.ino)throw Error('独立副本不可用')
  store.prepare('ATTACH DATABASE ? AS replica').run(path)
  store.exec('PRAGMA replica.secure_delete=ON; PRAGMA replica.synchronous=FULL;')
  const replica=store.prepare('SELECT vault FROM replica.head').get()
  if((bound||replica)&&replica?.vault!==head.vault)throw Error('独立副本与当前备份库不匹配')
  return true
}

// 放行前核对主文件与已绑定副本均在，清单属于最近成功的同一次发布。
export function mirroredSnapshot(vault:string,generation:string){
  const store=openStore()
  try{
    if(!attach(store))return false
    return !!store.prepare(`SELECT 1 FROM main.head h JOIN replica.head r USING(vault,generation)
      WHERE h.vault=? AND h.generation=? AND h.catalog=r.catalog AND h.proof=r.proof`).get(vault,generation)
  }finally{store.close()}
}

function synchronized(store:DatabaseSync,run:(mirrored:boolean)=>void,publish=false){
  const mirrored=attach(store,publish)
  store.exec('BEGIN IMMEDIATE')
  try{
    run(mirrored)
    store.exec('COMMIT')
  }catch(error){
    store.exec('ROLLBACK')
    throw error
  }
}

// 删除与停用先留下最少的编号，保证业务库在提交后立即丢失时仍能撤权。
function recordExclusion(vault:string,sql:string,first:string,second:string) {
  let store:DatabaseSync|undefined
  try {
    store=openStore()
    const opened=store
    synchronized(opened,mirrored=>{
      for(const prefix of mirrored?['main.','replica.']:['main.']){
        const scoped=sql.replace('INTO ','INTO '+prefix).replace('FROM head','FROM '+prefix+'head')
        if(!opened.prepare(scoped).run(first,second,vault).changes)throw Error('备份库绑定不匹配')
      }
    })
  } catch {
    throw new Refused(503,'备份库暂不可用，本次操作未完成，请恢复备份库连接后重试')
  } finally {store?.close()}
}

export function excludeWork(vault:string,work:string,cleanup:string) {
  recordExclusion(vault,`INSERT OR REPLACE INTO exclusions(work,cleanup)
    SELECT ?,? FROM head WHERE vault=?`,work,cleanup)
}

export function purgeWork(vault:string,work:string,cleanup:string) {
  const store=openStore()
  try {
    synchronized(store,mirrored=>{
      for(const prefix of mirrored?['main.','replica.']:['main.']){
        if(!store.prepare(`SELECT 1 FROM ${prefix}head,${prefix}exclusions WHERE vault=? AND work=? AND cleanup=?`).get(vault,work,cleanup))
          throw Error('无法核实备份清理记录')
        store.prepare('DELETE FROM '+prefix+'records WHERE work=?').run(work)
      }
    })
  } finally {store.close()}
}

export function revokePassword(vault:string,user:string,oldVerifier:string){
  recordExclusion(vault,`INSERT OR REPLACE INTO password_revocations(member,verifier)
    SELECT ?,? FROM head WHERE vault=?`,user,oldVerifier)
}

export function excludeMember(vault:string,library:string,user:string) {
  recordExclusion(vault,`INSERT OR REPLACE INTO disabled(library,member)
    SELECT ?,? FROM head WHERE vault=?`,library,user)
}

function seal(key:Buffer,label:string,data:Buffer) {
  const iv=randomBytes(12)
  const cipher=createCipheriv('aes-256-gcm',key,iv)
  cipher.setAAD(Buffer.from(label))
  return Buffer.concat([iv,cipher.update(data),cipher.final(),cipher.getAuthTag()])
}

function unseal(key:Buffer,label:string,bytes:unknown) {
  if(!(bytes instanceof Uint8Array)||bytes.length<28)throw Error('缺少备份内容')
  const decipher=createDecipheriv('aes-256-gcm',key,bytes.subarray(0,12))
  decipher.setAAD(Buffer.from(label))
  decipher.setAuthTag(bytes.subarray(-16))
  return Buffer.concat([decipher.update(bytes.subarray(12,-16)),decipher.final()])
}

export class BackupVault {
  private constructor(private store:DatabaseSync,readonly vault:string,private key:Buffer) {}

  static open(password:string,create=false) {
    if(password.length<16)throw Error('备份口令至少 16 位')
    const store=openStore(create)
    try {
      const head=store.prepare('SELECT vault,salt,proof FROM head').get()
      const vault=head?id.parse(head.vault):randomUUID()
      const salt=head?.salt??randomBytes(16)
      if(!(salt instanceof Uint8Array))throw Error('备份库损坏')
      const key=scryptSync(password,salt,32,{N:65536,r:8,p:1,maxmem:128*1024*1024})
      if(head)unseal(key,vault,head.proof)
      else if(create)store.prepare('INSERT INTO head(singleton,vault,salt,proof) VALUES (1,?,?,?)')
        .run(vault,salt,seal(key,vault,Buffer.alloc(0)))
      else throw Error('空备份库')
      return new BackupVault(store,vault,key)
    } catch(error) {
      store.close()
      throw error
    }
  }

  close() {
    this.key.fill(0)
    this.store.close()
  }

  hasSnapshot() {
    return !!this.store.prepare('SELECT 1 FROM head WHERE generation IS NOT NULL').get()
  }

  put(generation:string,work:string,part:string,data:Buffer) {
    const encrypted=seal(this.key,[this.vault,generation,work,part].join('/'),data)
    this.store.prepare('INSERT INTO records VALUES (?,?,?,?)').run(work,generation,part,encrypted)
  }

  get(generation:string,work:string,part:string) {
    const row=this.store.prepare('SELECT body FROM records WHERE work=? AND generation=? AND part=?')
      .get(work,generation,part)
    return unseal(this.key,[this.vault,generation,work,part].join('/'),row?.body)
  }

  // 新快照全部写完才原子切换指针。失败和崩溃留下的非当前数据可随时回收。
  publish(generation:string,catalog:Buffer) {
    const data=seal(this.key,this.vault+'/'+generation,catalog)
    synchronized(this.store,mirrored=>{
      this.store.prepare('UPDATE head SET generation=?,catalog=?').run(generation,data)
      if(!mirrored)return
      this.store.exec(`
        DELETE FROM replica.records;
        INSERT INTO replica.records SELECT * FROM main.records WHERE generation=(SELECT generation FROM main.head);
        DELETE FROM replica.head;
        INSERT INTO replica.head SELECT * FROM main.head;
        DELETE FROM replica.exclusions;
        INSERT INTO replica.exclusions SELECT * FROM main.exclusions;
        DELETE FROM replica.disabled;
        INSERT INTO replica.disabled SELECT * FROM main.disabled;
        DELETE FROM replica.password_revocations;
        INSERT INTO replica.password_revocations SELECT * FROM main.password_revocations;
        INSERT OR REPLACE INTO main.replica_binding SELECT 1,vault FROM main.head;
      `)
    },true)
  }

  discardInactive() {
    this.store.exec('DELETE FROM records WHERE generation IS NOT (SELECT generation FROM head)')
  }

  excluded(work:string) {
    return !!this.store.prepare('SELECT 1 FROM exclusions WHERE work=?').get(work)
  }

  // 仅在持有该作品的 PostgreSQL 共享行锁并确认它仍存在时修复回滚的删除意图。
  keepLive(work:string) {
    this.store.prepare('DELETE FROM exclusions WHERE work=?').run(work)
  }

  startRestore() {
    // 离线恢复期间固定快照和删除清单，关闭连接自动释放锁。
    this.store.exec('BEGIN IMMEDIATE')
    const head=this.store.prepare('SELECT generation,catalog FROM head').get()
    const generation=id.parse(head?.generation)
    const catalog=unseal(this.key,this.vault+'/'+generation,head?.catalog)
    const disabled=this.store.prepare('SELECT library,member FROM disabled').all()
    const revoked=this.store.prepare('SELECT member,verifier FROM password_revocations').all()
    return {generation,catalog,disabled,revoked}
  }

  finishRestore() {
    // 即使原库在删除提交后、清理前丢失，也要接管尚在备份中的副本。
    this.store.exec('DELETE FROM records WHERE work IN (SELECT work FROM exclusions); COMMIT')
  }
}
