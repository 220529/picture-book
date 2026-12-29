import { createCipheriv,createDecipheriv,randomBytes,randomUUID,scryptSync } from 'node:crypto'
import { existsSync,mkdirSync } from 'node:fs'
import { join } from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import { environment } from './db.js'
import { id,Refused } from '../modules/common.js'

// SQLite 只作本机独立备份容器。业务库始终使用 PostgreSQL。
export function backupDirectory() {
  const suffix=environment().stage==='test'?'test-'+id.parse(process.env.PB_TEST_RUN):'dev'
  return join('.runtime','backup-'+suffix)
}

function openStore(create=false) {
  const directory=backupDirectory()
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
      CREATE TABLE IF NOT EXISTS disabled (library TEXT NOT NULL, member TEXT NOT NULL, PRIMARY KEY(library,member));
    `)
    return store
  } catch(error) {
    store.close()
    throw error
  }
}

// 删除与停用先留下最少的编号，保证业务库在提交后立即丢失时仍能撤权。
function recordExclusion(vault:string,sql:string,first:string,second:string) {
  let store:DatabaseSync|undefined
  try {
    store=openStore()
    const result=store.prepare(sql).run(first,second,vault)
    if(!result.changes)throw Error('备份库绑定不匹配')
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
    if(!store.prepare(`SELECT 1 FROM head,exclusions WHERE vault=? AND work=? AND cleanup=?`).get(vault,work,cleanup))
      throw Error('无法核实备份清理记录')
    store.prepare('DELETE FROM records WHERE work=?').run(work)
  } finally {store.close()}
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
    this.store.prepare('UPDATE head SET generation=?,catalog=?').run(generation,data)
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
    return {generation,catalog,disabled}
  }

  finishRestore() {
    // 即使原库在删除提交后、清理前丢失，也要接管尚在备份中的副本。
    this.store.exec('DELETE FROM records WHERE work IN (SELECT work FROM exclusions); COMMIT')
  }
}
