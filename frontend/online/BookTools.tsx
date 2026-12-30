import {lazy,Suspense,useEffect,useState} from 'react'
import {Alert,App,Button,ConfigProvider,Modal,Select,Space,Spin} from 'antd'
import {useConfirmation} from './feedback'
import type {BookAction} from '../src/features/BookDetail'
import {reasons,request,type Actor,type Book,type Delivery,type Summary,type Run} from './api'

const Editor=lazy(()=>import('./Editor').then(m=>({default:m.Editor})))
const History=lazy(()=>import('./History'))
const titles={history:'版本与生成记录',edit:'编辑分镜',sample:'样品设置',copy:'复制插画'}
type Props={actor:Actor;id:string;refresh:()=>void}&({action:BookAction;close:()=>void}|{action:'offline'})

export default function BookTools(props:Props){
  const ask=useConfirmation()
  const {actor,id,action,refresh}=props
  const {message}=App.useApp()
  const [book,set]=useState<Book>()
  const [cloning,clone]=useState(false)
  const [busy,lock]=useState(false)
  const [error,fail]=useState('')
  const [retry,reload]=useState(0)
  const [source,choose]=useState<string>()
  const [target,select]=useState<string>()
  const [books,list]=useState<Summary[]>([])
  const path='works/'+id
  async function run(fn:()=>Promise<void>){
    if(busy)return
    lock(true)
    try{await fn()}catch(e){message.error((e as Error).message)}finally{lock(false)}
  }
  useEffect(()=>{
    let stale=false
    async function load(){
      const current=await request<Book>(path,actor)
      if(!current.editable)throw Error('仅作者可以管理作品。')
      const targets=action==='copy'?await request<Summary[]>('works',actor):[]
      if(stale)return
      set(current)
      choose(current.pages.find(p=>p.reading_id)?.reading_id??undefined)
      list(targets.filter(w=>w.id!==id&&w.editable&&!w.task&&w.empty_pages?.length))
    }
    load().catch(e=>{if(!stale)fail(e.message)})
    return ()=>{stale=true}
  },[actor,path,action,retry])
  async function done(next:string){
    if(props.action!=='offline')props.close()
    refresh()
    location.hash='book/'+next
  }
  async function copy(){
    if(!source||!target)return
    const [key,page]=target.split('/')
    const revision=books.find(b=>b.id===key)?.revision
    await request('works/'+key+'/copies',actor,'POST',{operation:crypto.randomUUID(),revision,page:Number(page),source:id,reading:source})
    await done(key)
  }
  const editing=(action==='edit'||cloning)&&!!book&&!book.job
  function panel(){
    if(error)return <Alert type="error" title={error} action={<Button onClick={()=>{fail('');reload(n=>n+1)}}>重试</Button>}/>
    if(!book)return <Spin/>
    if(action==='history')return <Suspense fallback={<Spin/>}><History book={book} actor={actor} run={run}/></Suspense>
    if(action==='copy')return source&&books.length?<Space wrap>
      <Select aria-label="复制插画" value={source} onChange={choose} options={book.pages.flatMap(p=>p.reading_id?[{value:p.reading_id,label:'第 '+p.num+' 页'}]:[])}/>
      <Select aria-label="目标书页" placeholder="选择目标书页" value={target} onChange={select} style={{width:190}}
        options={books.flatMap(b=>b.empty_pages!.map(n=>({value:b.id+'/'+n,label:b.title+' · '+n})))}/>
      <Button type="primary" disabled={!target} onClick={()=>run(copy)}>复制到缺图页</Button>
    </Space>:<Alert showIcon type="info" title="目前没有可复制的插画或其他绘本的缺图页。"/>
    if(book.job)return <Alert showIcon type="warning" title="请先完成当前绘图任务或核对待处理的请求。"/>
    if(action==='edit'||cloning)return <div className="online-account"><Suspense fallback={<Spin/>}>
      <Editor actor={actor} edit={cloning?undefined:book} sample={cloning?book:undefined}
        run={run} onOpen={done} back={()=>{if(cloning)clone(false);else if(props.action==='edit')props.close()}}/>
    </Suspense></div>
    if(!book.confirmed)return <Space orientation="vertical">
      <Alert type="info" showIcon title={<>确认当前版本的文字和插画后，即可{action==='sample'?'设为样品':'生成离线包'}。修改绘本后需要重新确认。</>}/>
      <Button type="primary" disabled={book.pages.some(p=>!p.reading_id)} onClick={()=>run(async()=>{
        if(book.pages.some(p=>p.trial_id)&&!await ask({title:'确认成品？',content:'未采用的试画将被清除。',okText:'确认成品'}))return
        await request(path+'/confirm',actor,'POST',{revision:book.revision,assets:book.pages.map(p=>p.reading_id)})
        set({...book,confirmed:true})
        refresh()
      })}>确认成品</Button>
    </Space>
    if(action==='offline')return <OfflinePack book={book} actor={actor} run={run}/>
    return <Space orientation="vertical">
      <Alert type="info" showIcon title="设为样品后，可以沿用这本书的画风、画幅和绘图模型制作新绘本。作品仍保留在自己的书架里。"/>
      <Space wrap>
        {book.sample&&<Button type="primary" onClick={()=>clone(true)}>用这套设置</Button>}
        <Button type={book.sample?'default':'primary'} onClick={()=>run(async()=>{
          await request(path+'/sample',actor,'PUT',{revision:book.revision,sample:!book.sample})
          set({...book,sample:!book.sample})
          message.success(book.sample?'已撤下样品':'已设为样品')
          refresh()
        })}>{book.sample?'撤下样品':'设为样品'}</Button>
      </Space>
    </Space>
  }
  const content=<ConfigProvider componentDisabled={busy}>{panel()}</ConfigProvider>
  if(props.action==='offline')return content
  return <Modal open title={titles[props.action]+(book?' · '+book.title:'')} footer={null} closable={!editing&&!busy}
    keyboard={!editing&&!busy} mask={{closable:!editing&&!busy}} onCancel={props.close} width={editing?1040:action==='history'?820:560}>
    {content}
  </Modal>
}

function OfflinePack({book,actor,run}:{book:Book;actor:Actor;run:Run}){
  const {message}=App.useApp()
  const [delivery,update]=useState<Delivery>()
  useEffect(()=>{
    if(delivery?.state!=='queued')return
    let stale=false
    const timer=setTimeout(()=>request<Delivery>('exports/'+delivery.id,actor).then(next=>{
      if(!stale)update(next)
    }).catch(e=>{
      if(!stale){update(undefined);message.error(e.message)}
    }),1200)
    return ()=>{stale=true;clearTimeout(timer)}
  },[delivery,actor,message])
  async function pack(format:'book'|'images'){
    const result=await request<{id:string}>('exports',actor,'POST',{work:book.id,revision:book.revision,format})
    update({id:result.id,state:'queued',waiting:null})
  }
  return <Space orientation="vertical" size="middle">
    <Alert type="info" showIcon title="图文包解压后，打开 index.html 就能离线阅读。只需要插画时可选图片包。"/>
    <Space wrap>
      <Button disabled={delivery?.state==='queued'} onClick={()=>run(()=>pack('book'))}>生成图文包</Button>
      <Button disabled={delivery?.state==='queued'} onClick={()=>run(()=>pack('images'))}>生成图片包</Button>
      {delivery?.state==='queued'&&(delivery.waiting?<Alert showIcon type="warning" title={reasons[delivery.waiting]}/>:
        <Space role="status"><Spin size="small"/>正在打包…</Space>)}
      {delivery?.state==='done'&&<Button type="primary" href={'/api/exports/'+delivery.id+'/download'}>下载 ZIP</Button>}
      {delivery?.state==='cancelled'&&<Alert showIcon type="warning" title="打包已停止，请重新生成。"/>}
    </Space>
  </Space>
}
