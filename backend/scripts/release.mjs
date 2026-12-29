// 仅打包固定入口、已编译模块和迁移。由目标机同一工作区的锁定依赖提供运行环境。
import {readFile,writeFile,mkdir,readdir,stat} from 'node:fs/promises'
import {join,dirname} from 'node:path'
import {zipSync} from 'fflate'
import {createHash} from 'node:crypto'
import {fileURLToPath} from 'node:url'

const sha=data=>createHash('sha256').update(data).digest('hex')
async function list(){
  const files=['ops/site.nginx.conf','ops/runtime.env.example','ops/picture-book@.service',
    'ops/picture-book-backup.service','ops/picture-book-backup.timer','package.json','dist/cli.js','dist/web/index.html','dist/web/app.js','dist/web/logo.svg','dist/web/story-hill.svg']
  for(const file of await readdir('dist/web/assets',{withFileTypes:true})){
    if(!file.isFile()||!/^[-.\w]+\.(js|css|webp|svg|png)$/.test(file.name))throw Error('网页产物含未核准的文件')
    files.push('dist/web/assets/'+file.name)
  }
  for(const dir of ['api','worker','modules','adapters']){
    const src='src/'+dir
    for(const name of await readdir(src,{withFileTypes:true}))
      if(name.isFile()&&/^[a-z][\w-]*(?:\.(?:module|controller|service|filter))?\.ts$/.test(name.name))files.push('dist/'+dir+'/'+name.name.slice(0,-3)+'.js')
  }
  for(const entry of await readdir('db',{withFileTypes:true}))
    if(entry.isFile()&&/^\d{3}_[a-z_]+\.sql$/.test(entry.name))files.push('db/'+entry.name)
  return files.sort()
}

export async function snapshot(){
  const files=await list()
  const digests={}
  for(const path of files)digests[path]=sha(await readFile(path))
  const manifest={node:24,lock:sha(await readFile('../pnpm-lock.yaml')),files:digests}
  const text=JSON.stringify(manifest,null,2)
  const version=sha(text).slice(0,16)
  const directory=join('.runtime','releases',version)
  const exists=await stat(directory).then(()=>true,error=>{if(error.code==='ENOENT')return false;throw error})
  if(!exists){
    await mkdir(dirname(directory),{recursive:true,mode:0o700})
    await mkdir(directory,{mode:0o700})
    for(const path of files){
      const to=join(directory,path)
      await mkdir(dirname(to),{recursive:true,mode:0o700})
      await writeFile(to,await readFile(path),{flag:'wx',mode:0o600})
    }
    await writeFile(join(directory,'manifest.json'),text,{flag:'wx',mode:0o600})
  }
  await verify(version)
  return {directory,version,files:files.length}
}

export async function verify(version){
  if(!/^[a-f0-9]{16}$/.test(version))throw Error('需要指定发布版本摘要')
  const root=join('.runtime','releases',version)
  const text=await readFile(join(root,'manifest.json'))
  if(sha(text).slice(0,16)!==version)throw Error('版本摘要不匹配')
  const manifest=JSON.parse(text)
  if(Number(process.versions.node.split('.')[0])!==manifest.node||sha(await readFile('../pnpm-lock.yaml'))!==manifest.lock)
    throw Error('依赖锁文件或 Node 版本不匹配')
  for(const [name,hash] of Object.entries(manifest.files)){
    if(sha(await readFile(join(root,name)))!==hash)throw Error('发布文件校验失败')
  }
  return root
}

// 只复制白名单文件。绝不遍历运行目录或打包 node_modules。
export async function bundle(){
  const {directory,version}=await snapshot()
  const manifest=JSON.parse(await readFile(join(directory,'manifest.json'),'utf8'))
  const archived={}
  for(const name of [...Object.keys(manifest.files),'manifest.json']){
    archived['backend/'+name]=await readFile(join(directory,name))
  }
  archived['package.json']=Buffer.from(JSON.stringify({private:true,packageManager:'pnpm@10.28.1'}))
  archived['pnpm-workspace.yaml']=Buffer.from('packages:\n  - backend\n')
  archived['pnpm-lock.yaml']=await readFile('../pnpm-lock.yaml')
  if(sha(archived['pnpm-lock.yaml'])!==manifest.lock)throw Error('锁定依赖已经变化')
  const bytes=Buffer.from(zipSync(archived,{level:6,mtime:new Date(2020,0,1)}))
  const file=join('.runtime','releases','picture-book-'+version+'.zip')
  await writeFile(file,bytes,{flag:'wx',mode:0o600}).catch(async error=>{
    if(error.code!=='EEXIST'||!(await readFile(file)).equals(bytes))throw error
  })
  return {version,file,sha256:sha(bytes),size:bytes.length}
}

if(process.argv[1]===fileURLToPath(import.meta.url)){
  if(process.argv[2]==='verify')console.log('校验通过',await verify(process.argv[3]))
  else console.log(await bundle())
}
