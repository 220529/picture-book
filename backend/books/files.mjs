import { renameSync, lstatSync, readFileSync, readdirSync, rmdirSync, mkdirSync, mkdtempSync } from 'node:fs'
import { basename, join } from 'node:path'
import { save } from '../storage.mjs'
import { Notice } from '../errors.ts'
import { renderBook } from '../story.mjs'

export function writeStory(dir, source) {
  save(join(dir, 'story.txt'), source)
}

export function exportBook(dir, book) {
  writeStory(dir, book.source)
  save(join(dir, 'book.json'), JSON.stringify(book, null, 2))
  save(join(dir, 'index.html'), renderBook(book))
}

const formats = ['png', 'jpeg', 'webp']
const offlineFiles = ['index.html','story.txt','book.json']

// 只计当前一版的阅读文件和已采用插图，不遍历目录或读取图片内容。
export function editionBytes(dir, images) {
  const files=new Set(offlineFiles)
  for(const {num,image} of images){
    const match=/^\d{3}-([a-f0-9-]{36})\.(png|jpeg|webp)$/.exec(image)
    if(!match||image!==imageName(num,match[1],match[2]))return null
    files.add(image)
  }
  let bytes=0
  for(const file of files){
    const stat=lstatSync(join(dir,file),{throwIfNoEntry:false})
    if(!stat?.isFile())return null
    bytes+=stat.size
  }
  return bytes
}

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
export function bookFiles(dir,book,images){
  const entries=new Map(readdirSync(dir,{withFileTypes:true}).map(entry=>[entry.name,entry]))
  const owned=new Set(offlineFiles)
  for(const {num,file_id} of images){
    for(const format of formats)owned.add(imageName(num,file_id,format))
  }
  const files=[...owned].filter(name=>entries.has(name))
  if(files.some(name=>!entries.get(name).isFile()))throw new Notice('绘本目录内有异常文件，请检查后再删除。')
  if(!entries.has('book.json')&&(entries.has('story.txt')||entries.has('index.html')))throw new Notice('无法核对离线绘本，请检查绘本目录。')
  if(entries.has('book.json')){
    let id
    try{id=JSON.parse(readFileSync(join(dir,'book.json'),'utf8')).id}catch{}
    if(id!==book)throw new Notice('绘本文件与记录不匹配，请检查后再删除。')
  }
  return {dir,files}
}

// 每批一次系统调用。先核对所有版本，再按原书名归集，避免某一册失败时只移走半批。
export function trashBookFiles(root,books,send){
  const batch=mkdtempSync(join(root,'绘本-'+new Date().toISOString().slice(0,10)+'-'))
  const moved=[],folders=[]
  try{
    for(const {dir,files} of books){
      const folder=join(batch,basename(dir))
      mkdirSync(folder,{mode:0o700})
      folders.push(folder)
      for(const name of files){
        const source=join(dir,name),target=join(folder,name)
        renameSync(source,target)
        moved.push({source,target})
      }
    }
    send(batch)
    if(lstatSync(batch,{throwIfNoEntry:false}))throw new Notice('系统未接收绘本，请检查废纸篓。')
  }catch(error){
    let failed=false
    for(const {source,target} of moved.reverse()){
      try{renameSync(target,source)}catch{failed=true}
    }
    for(const folder of [...folders,batch]){
      try{rmdirSync(folder)}catch{failed=true}
    }
    if(failed)throw new Notice('文件未能完全恢复，请检查书库目录和系统废纸篓。')
    throw error
  }
  for(const {dir} of books){
    try{rmdirSync(dir)}catch{/* 保留用户自己放入的文件及其目录。 */}
  }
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

// 只读取本书当前选中的原图。已画的图片可能超过服务允许的参考图大小。
export function sceneReference(dir,num,file){
  const match=/^\d{3}-([a-f0-9-]{36})\.(png|jpeg|webp)$/.exec(file)
  if(!match||file!==imageName(num,match[1],match[2]))return
  const path=join(dir,file)
  try{
    const stat=lstatSync(path)
    if(!stat.isFile()||stat.size>4*1024*1024)return
    const data=readFileSync(path)
    if(complete(match[2],data))return 'data:image/'+match[2]+';base64,'+data.toString('base64')
  }catch{
    // 参考图可能已被移走或不可读。继续用原有的绘图选项。
    return
  }
}
