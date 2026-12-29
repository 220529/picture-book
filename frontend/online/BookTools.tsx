import {lazy,Suspense,useEffect,useState} from 'react'
import {App,Button,ConfigProvider,Modal,Select,Space,Spin} from 'antd'
import {reasons,request,type Actor,type Book,type Delivery,type Summary} from './api'

const Editor=lazy(()=>import('./Editor').then(m=>({default:m.Editor})))
export default function BookTools({actor,id,refresh}:{actor:Actor;id:string;refresh:()=>void}){
  const {message}=App.useApp()
  const [book,set]=useState<Book>()
  const [edit,change]=useState<'sample'|'draft'>()
  const [busy,lock]=useState(false)
  const [delivery,update]=useState<Delivery>()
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
    if(delivery?.state!=='queued')return
    const timer=setTimeout(()=>request<Delivery>('exports/'+delivery.id,actor).then(update).catch(e=>{
      update(undefined)
      message.error(e.message)
    }),1200)
    return ()=>clearTimeout(timer)
  },[delivery,actor,message])
  async function open(){
    const current=await request<Book>(path,actor)
    if(!current.editable)throw Error('仅作者可以管理作品。')
    set(current)
    select(undefined)
    choose(current.pages.find(p=>p.reading_id)?.reading_id??undefined)
    update(undefined)
    list((await request<Summary[]>('works',actor)).filter(w=>w.id!==id&&!w.task&&w.empty_pages?.length))
  }
  async function done(next:string){
    change(undefined)
    set(undefined)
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
  async function pack(format:string){
    if(!book)return
    const result=await request<{id:string}>('exports',actor,'POST',{work:id,revision:book.revision,format})
    update(await request('exports/'+result.id,actor))
  }
  return <>
    <Button onClick={()=>run(open)} loading={busy&&!book}>分镜、样品与离线包</Button>
    {book&&<Modal open title={book.title} footer={null} closable={!edit&&!busy} keyboard={!edit&&!busy}
      mask={{closable:!edit&&!busy}} onCancel={()=>set(undefined)} width={edit?1040:560}>
      <ConfigProvider componentDisabled={busy}>
        {edit?<div className="online-account"><Suspense fallback={<Spin/>}>
          <Editor actor={actor} edit={edit==='draft'?book:undefined} sample={edit==='sample'?book:undefined}
            run={run} onOpen={done} back={()=>change(undefined)}/>
        </Suspense></div>:<Space orientation="vertical" size="middle" style={{width:'100%'}}>
          <Space wrap>
            <Button disabled={!!book.job} onClick={()=>change('draft')}>编辑分镜</Button>
            {!book.confirmed&&<Button disabled={!!book.job||book.pages.some(p=>!p.reading_id)}
              onClick={()=>run(async()=>{
                if(book.pages.some(p=>p.trial_id)&&!confirm('确认成品会清除未采用的试画。继续吗？'))return
                await request(path+'/confirm',actor,'POST',{revision:book.revision,assets:book.pages.map(p=>p.reading_id)})
                await open()
              })}>确认成品</Button>}
            {book.confirmed&&<Button onClick={()=>run(async()=>{
              await request(path+'/sample',actor,'PUT',{revision:book.revision,sample:!book.sample})
              await open()
            })}>{book.sample?'撤下样品':'设为样品'}</Button>}
            {book.sample&&<Button onClick={()=>change('sample')}>用这套设置</Button>}
          </Space>
          {book.confirmed?<Space wrap>
            <Button disabled={delivery?.state==='queued'} onClick={()=>run(()=>pack('book'))}>生成图文包</Button>
            <Button disabled={delivery?.state==='queued'} onClick={()=>run(()=>pack('images'))}>生成图片包</Button>
            {delivery?.state==='queued'&&(delivery.waiting?reasons[delivery.waiting]:'正在打包…')}
            {delivery?.state==='done'&&<Button type="primary" href={'/api/exports/'+delivery.id+'/download'}>下载 ZIP</Button>}
            {delivery?.state==='cancelled'&&'打包已停止，请重新生成。'}
          </Space>:<p className="hint">配齐插画并确认成品后，可以生成离线包。</p>}
          {source&&books.length>0&&<Space wrap>
            <Select aria-label="复制插画" value={source} onChange={choose} options={book.pages.flatMap(p=>p.reading_id?[{value:p.reading_id,label:'第 '+p.num+' 页'}]:[])}/>
            <Select aria-label="目标书页" placeholder="选择目标书页" value={target} onChange={select} style={{width:190}}
              options={books.flatMap(b=>b.empty_pages!.map(n=>({value:b.id+'/'+n,label:b.title+' · '+n})))}/>
            <Button disabled={!target} onClick={()=>run(copy)}>复制到缺图页</Button>
          </Space>}
        </Space>}
      </ConfigProvider>
    </Modal>}
  </>
}
