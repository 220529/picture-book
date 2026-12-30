import {useEffect,useState} from 'react'
import {Alert,Button,Space,Typography} from 'antd'
import {api,isOnline,reason} from '../api'
import type {Draft} from './draft'

type Content=Pick<Draft,'text'|'choice'|'original'>
type Record={token?:string;payload?:Content|null;revision?:number}
type Info={message?:string;conflict?:Record;error?:string}
type Meta={revision?:number;base?:string|null;pending?:string;dirty?:boolean}

// 每个编辑器只保留一个在途写入。断线重连先核对上一次操作号，再决定是否重送。
export function useDraftSync(scope:string,revision:number,draft:Draft,apply:(content:Content|null)=>void){
  const [info,set]=useState<Info>({})
  const [sync]=useState(()=>{
    const path='sync/drafts/'+scope
    const key='picture-book:sync:'+scope
    let meta:Meta={}
    try{meta=JSON.parse(sessionStorage.getItem(key)??'{}')}catch{}
    let active=false,ready=false,blocked=false,finished=false,version=revision
    let dirty=!!meta.dirty||(!version&&!!(draft.text.title||draft.text.story)&&meta.base===undefined)
    let timer:ReturnType<typeof setTimeout>|undefined
    let queue=Promise.resolve()
    function persist(){
      try{sessionStorage.setItem(key,JSON.stringify({...meta,dirty,revision:version}))}catch{}
    }
    function show(value:Info){if(active)set(value)}
    function conflict(remote:Record){
      blocked=true
      show({conflict:remote})
    }
    function adopt(remote:Record){
      meta={base:remote.token??null}
      dirty=false
      blocked=false
      ready=true
      persist()
      apply(remote.payload??null)
      show({message:remote.payload?'已载入账号草稿':''})
    }
    async function load(){
      const remote=await api<Record>(path)
      if(finished)return
      const token=remote.token??null
      ready=true
      // 分镜已提交但存稿回执丢失时，保留原令牌和输入，让保存接口回放同一笔操作。
      if(!dirty&&draft.submission&&meta.base&&token!==meta.base&&!remote.payload){
        show({message:'上次提交未收到回执，可原样重试'})
        return
      }
      const changed=token!==meta.base&&token!==meta.pending&&(meta.base!==undefined||remote.payload)
      if(dirty&&(changed||meta.revision!==undefined&&meta.revision!==version)){
        conflict(remote)
        return
      }
      if(!dirty&&active&&!(draft.submission&&token===meta.base)&&(remote.payload||meta.base&&meta.base!==token)){
        if(remote.payload&&remote.revision!==undefined&&remote.revision!==version){conflict(remote);return}
        adopt(remote)
      }else{
        meta={base:token}
        persist()
        show({})
      }
    }
    async function save(){
      if(!ready)await load()
      if(!dirty||blocked||finished)return
      const {text,choice,original}=draft
      const payload=scope==='new'&&!text.story&&!text.title&&!text.cast&&!text.prefix?null:{text,choice,original}
      const token=crypto.randomUUID()
      const sent=version
      meta.pending=token
      persist()
      show({message:'正在同步草稿…'})
      try{
        await api(path,{value:{base:meta.base??null,token,payload,revision:sent||undefined}})
      }catch(e){
        ready=false
        if((e as {status?:number}).status===409){
          const remote=await api<Record>(path)
          if(remote.token===meta.base)throw Error('书稿版本已改变，请重新打开并核对原文。')
          conflict(remote)
          return
        }
        throw e
      }
      if(finished)return
      meta={base:token}
      dirty=text!==draft.text||choice!==draft.choice||sent!==version
      persist()
      if(!dirty)show({message:payload?'草稿已同步':'草稿已清空'})
    }
    function flush(){
      clearTimeout(timer)
      queue=queue.then(save).catch(e=>show({error:reason(e)}))
      return queue
    }
    function mark(rev:number){
      if(!isOnline()||finished)return
      version=rev
      dirty=true
      persist()
      if(!blocked)show({message:'草稿待同步'})
      clearTimeout(timer)
      timer=setTimeout(flush,700)
    }
    function start(){
      if(!isOnline())return
      active=true
      void flush()
      window.addEventListener('online',flush)
      return ()=>{
        active=false
        window.removeEventListener('online',flush)
        if(dirty&&!finished)void flush()
      }
    }
    return {mark,start,flush,adopt,
      keep(remote:Record){
        blocked=false
        ready=true
        meta={base:remote.token??null}
        mark(version)
        void flush()
      },
      async beforeSubmit(){
        if(!isOnline())return
        await flush()
        if(!ready||blocked||dirty)throw Error('请先同步草稿或处理版本冲突。')
        return meta.base??undefined
      },
      finish(){
        if(!isOnline())return
        finished=true
        clearTimeout(timer)
        try{sessionStorage.removeItem(key)}catch{}
      }}
  })
  useEffect(sync.start,[sync])
  const remote=info.conflict
  const banner=remote?<Alert type="warning" title="另一份草稿与本页不同，已暂停自动保存"
    description={<><p style={{overflowWrap:'anywhere'}}>{remote.payload?remote.payload.text.title+' · '+remote.payload.text.story.slice(0,100):'账号草稿已清空或已提交。'}</p>
      <Space wrap><Button onClick={()=>sync.adopt(remote)}>使用账号版本</Button>
        <Button onClick={()=>sync.keep(remote)}>保留本页并同步</Button></Space></>}/>:
    info.error?<Alert type="warning" title="草稿尚未同步，已保留本页输入" description={info.error}
      action={<Button onClick={()=>void sync.flush()}>重试同步</Button>}/>:
    info.message?<Typography.Text type="secondary" role="status">{info.message}</Typography.Text>:null
  return {...sync,banner}
}
