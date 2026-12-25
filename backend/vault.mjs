import { spawnSync } from 'node:child_process'
import { Notice } from './provider.mjs'

const service = 'local.picture-book.image-provider'
function security(args, input) {
  const result = spawnSync('/usr/bin/security',args,{input, encoding:'utf8',timeout:30000})
  if (result.status !== 0) throw new Notice('无法访问 macOS 钥匙串，请确认系统已解锁并允许访问。')
  return result.stdout.trim()
}
function account(id) {
  if (!/^[0-9a-f-]{36}$/.test(id)) throw new Notice('中转编号无效。')
  return ['-a',id,'-s',service]
}
// 写入值走标准输入，不放到命令行参数或配置文件。钥匙串中的地址用于阻止跨站复用。
export const vault = {
  get(id,base) {
    const raw = security(['find-generic-password',...account(id),'-w'])
    let value
    try { value=JSON.parse(raw) } catch { throw new Notice('钥匙串内容无效，请重新保存 Key。') }
    if (value.base!==base || !value.key) throw new Notice('中转地址已改变，请重新填写 Key。')
    return value.key
  },
  set(id,base,key) {
    const value = Buffer.from(JSON.stringify({base,key})).toString('hex')
    const fields = account(id).join(' ')
    security(['-i'],'add-generic-password -U '+fields+' -X '+value+'\n')
    if (this.get(id,base)!==key) throw new Notice('Key 未能保存，请重试。')
  },
  remove(id) { security(['delete-generic-password',...account(id)]) }
}
