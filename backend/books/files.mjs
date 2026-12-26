import { writeFileSync, renameSync, lstatSync, readFileSync, unlinkSync, readdirSync, rmdirSync } from 'node:fs'
import { join } from 'node:path'
import { randomUUID } from 'node:crypto'
import { Notice } from '../errors.ts'
import { renderBook } from '../story.mjs'

function save(path, data) {
  const tmp = path + '.' + randomUUID() + '.tmp'
  try {
    writeFileSync(tmp, data, {mode: 0o600, flag: 'wx'})
    renameSync(tmp, path)
  } catch (error) {
    if (error.code !== 'EEXIST') try { unlinkSync(tmp) } catch {}
    throw error
  }
}
export function writeStory(dir, source) {
  save(join(dir, 'story.txt'), source)
}

export function exportBook(dir, book) {
  writeStory(dir, book.source)
  save(join(dir, 'book.json'), JSON.stringify(book, null, 2))
  save(join(dir, 'index.html'), renderBook(book))
}

const formats = ['png', 'jpeg', 'webp']

function imageName(num, token, format) {
  if (!Number.isInteger(num) || !/^[a-f0-9-]{36}$/.test(token) || !formats.includes(format)) {
    throw new Notice('页码或图片无效。')
  }
  return String(num).padStart(3, '0') + '-' + token + '.' + format
}

function complete(format, data) {
  if (!Buffer.isBuffer(data)) return false
  if (format === 'png') return data.subarray(0,8).toString('hex') === '89504e470d0a1a0a' &&
    data.subarray(-8).toString('hex') === '49454e44ae426082'
  if (format === 'jpeg') return data[0] === 255 && data[1] === 216 && data.subarray(-2).toString('hex') === 'ffd9'
  return data.toString('ascii',0,4) === 'RIFF' && data.toString('ascii',8,12) === 'WEBP' &&
    data.readUInt32LE(4) + 8 === data.length
}

export function writeImage(dir, num, {format, data}, token) {
  const file = imageName(num, token, format)
  if (!complete(format, data)) throw new Notice('图片下载不完整。')
  save(join(dir, file), data)
  return file
}

// 只处理该版本的离线文件与历次配图。用户放进目录的其他文件留在原处。
export function stageBookFiles(dir,book,images,moved){
  const entries=new Map(readdirSync(dir,{withFileTypes:true}).map(entry=>[entry.name,entry]))
  const owned=new Set(['index.html','story.txt','book.json'])
  for(const {num,file_id} of images){
    for(const format of formats)owned.add(imageName(num,file_id,format))
  }
  const files=[...owned].filter(name=>entries.has(name))
  if(files.some(name=>!entries.get(name).isFile()))throw new Notice('绘本目录内有异常文件，请检查后再清空。')
  if(!entries.has('book.json')&&(entries.has('story.txt')||entries.has('index.html')))throw new Notice('无法核对离线绘本，请先恢复该版本并检查文件。')
  if(entries.has('book.json')){
    let id
    try{id=JSON.parse(readFileSync(join(dir,'book.json'),'utf8')).id}catch{}
    if(id!==book)throw new Notice('绘本文件与记录不匹配，请检查后再清空。')
  }
  for(const name of files){
    const path=join(dir,name)
    const pending=join(dir,'.purge-'+randomUUID())
    renameSync(path,pending)
    moved.push({path,pending})
  }
}

export function finishRemoval(moved,dirs,committed){
  let failed=false
  for(const {path,pending} of moved){
    try{
      if(committed)unlinkSync(pending)
      else renameSync(pending,path)
    }catch{failed=true}
  }
  if(committed)for(const dir of dirs){
    try{rmdirSync(dir)}catch(error){if(error.code!=='ENOTEMPTY')failed=true}
  }
  if(failed)throw new Notice(committed?'回收站已清空，部分本机文件未能移除，请检查绘本目录。':'文件未能完全恢复，请检查绘本目录。')
}

// 只认本次请求的最终文件。原图、其他重画版本和写到一半的临时文件都不能当作结果。
export function recoveredImage(dir, num, token) {
  for (const format of formats) {
    const file = imageName(num, token, format)
    const path = join(dir, file)
    const stat = lstatSync(path, {throwIfNoEntry: false})
    if (stat?.isFile() && stat.size <= 48000000 && complete(format, readFileSync(path))) return file
  }
}
