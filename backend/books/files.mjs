import { writeFileSync, renameSync, lstatSync, readFileSync, unlinkSync } from 'node:fs'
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

// 只认本次请求的最终文件。原图、其他重画版本和写到一半的临时文件都不能当作结果。
export function recoveredImage(dir, num, token) {
  for (const format of formats) {
    const file = imageName(num, token, format)
    const path = join(dir, file)
    const stat = lstatSync(path, {throwIfNoEntry: false})
    if (stat?.isFile() && stat.size <= 48000000 && complete(format, readFileSync(path))) return file
  }
}
