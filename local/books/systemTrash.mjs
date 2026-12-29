import {execFileSync} from 'node:child_process'
import {Notice} from '../errors.ts'

// 由系统处理卷和同名文件，失败时绝不改为永久删除。
export function sendToTrash(folder){
  const options={stdio:'ignore'}
  try{
    if(process.platform==='darwin'){
      execFileSync('/usr/bin/osascript',['-l','JavaScript','-e',`
        ObjC.import('Foundation')
        function run(argv) {
          const url = $.NSURL.fileURLWithPath(argv[0])
          if (!$.NSFileManager.defaultManager.trashItemAtURLResultingItemURLError(url, null, null))
            throw Error('Trash failed')
        }`,folder],options)
    }else if(process.platform==='linux'){
      execFileSync('gio',['trash','--',folder],options)
    }else{
      throw new Notice('当前系统不支持移入废纸篓，未删除绘本。')
    }
  }catch(error){
    if(error instanceof Notice)throw error
    throw new Notice('无法移入系统废纸篓，请检查书库所在磁盘和文件权限。')
  }
}
