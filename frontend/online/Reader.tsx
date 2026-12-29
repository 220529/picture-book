import {useEffect,useRef,useState} from 'react'
import {Button} from 'antd'
import {LeftOutlined,RightOutlined} from '@ant-design/icons'
import {frames,imageUrl,reasons,request,RequestError,type Actor,type Book,type Delivery,type Job,type Receipt,type Run,type Summary} from './api.ts'

type Props={
  actor:Actor;book:Book;back:()=>void;run:Run;edit:()=>void;apply:()=>void;busy:boolean
  open:(id:string)=>Promise<void>;home:()=>Promise<void>;notice:(text:string)=>void
}
function jobText(job:Job){
  if(job.state==='review')return '绘图结果不明，等待管理员核账'
  const done=job.pages.filter(p=>p.state==='done').length
  const delay=job.pages.find(p=>p.waiting)?.waiting
  const sending=job.pages.find(p=>p.state==='sending')
  const prefix=job.trial?'试画':job.model==='copy'?'复制插画':'绘制'
  const detail=delay?reasons[delay]:sending?'正在处理第 '+sending.num+' 页':'排队中'
  return prefix+'已完成 '+done+' / '+job.pages.length+' 页 · '+detail
}

export function Reader({actor,book,run,open,home,edit,apply,back,busy,notice}:Props){
  const [index,setIndex]=useState((book.position??1)-1)
  const [delivery,setDelivery]=useState<Delivery>()
  const [targets,setTargets]=useState<Summary[]>([])
  const [destination,setDestination]=useState('')
  const [number,setNumber]=useState(1)
  const [reading,setReading]=useState(false)
  const touch=useRef<number|null>(null)
  const [progress,setProgress]=useState('')
  const saves=useRef(Promise.resolve())
  const latest=useRef(0)
  const page=book.pages[index]??book.pages[0]
  const path='works/'+book.id
  const missing=book.pages.filter(p=>!p.reading_id).length
  const trials=book.pages.filter(p=>p.trial_id).length
  const canChange=book.editable&&!book.job
  const post=<T,>(url:string,body:unknown)=>request<T>(url,actor,'POST',body)
  const reload=()=>open(book.id)
  const update=async (work:Promise<unknown>)=>{
    await work
    await reload()
  }
  function turn(next:number){
    if(next<0||next>=book.pages.length)return
    setTargets([])
    setIndex(next)
    if(!book.editable||next===index)return
    const step=++latest.current
    setProgress('正在记录阅读位置…')
    // 串行发送翻页，避免较慢的旧请求覆盖最后一页。
    saves.current=saves.current.then(async()=>{
      if(step!==latest.current)return
      try{
        await request(path+'/progress',actor,'PUT',{revision:book.revision,page:next+1})
        if(step===latest.current)setProgress('已记录第 '+(next+1)+' 页')
      }catch(error){
        if(step!==latest.current)return
        if(error instanceof RequestError&&error.status===401)run(async()=>{throw error})
        else setProgress('阅读位置未同步，请检查网络或重新打开绘本。')
      }
    })
  }
  useEffect(()=>{
    if(!reading)return
    const key=(event:KeyboardEvent)=>{
      if(event.key==='Escape')setReading(false)
      if(event.key==='ArrowLeft')turn(index-1)
      if(event.key==='ArrowRight')turn(index+1)
    }
    window.addEventListener('keydown',key)
    return ()=>window.removeEventListener('keydown',key)
  })
  useEffect(()=>{
    if(busy||book.job?.state!=='active')return
    const timer=setTimeout(()=>run(reload),book.job.pages.some(p=>p.waiting)?5000:1600)
    return ()=>clearTimeout(timer)
  })
  useEffect(()=>{
    if(busy||delivery?.state!=='queued')return
    const timer=setTimeout(()=>run(async()=>{
      try{setDelivery(await request('exports/'+delivery.id,actor))}
      catch(error){setDelivery(undefined);throw error}
    }),delivery.waiting?5000:1000)
    return ()=>clearTimeout(timer)
  })
  function draw(mode:'trial'|'redraw'|'missing'){
    const description=mode==='trial'?'试画第 '+page.num+' 页':mode==='redraw'?'重画第 '+page.num+' 页':'生成 '+missing+' 页缺图'
    const replace=mode==='missing'?book.pages.filter(p=>!p.reading_id&&p.trial_id).length:page.trial_id?1:0
    const warning=replace?'，将替换 '+replace+' 张未采用的试画':''
    if(!confirm(description+warning+'？本机模拟，消耗 '+(mode==='missing'?missing:1)+' 张模拟额度。'))return
    const options=mode==='trial'?{trial:page.num}:mode==='redraw'?{redraw:{page:page.num,previous:page.reading_id}}:{}
    run(()=>update(post(path+'/draws',{revision:book.revision,model:'mock',operation:crypto.randomUUID(),...options})))
  }
  async function exportBook(){
    const result=await post<Receipt>('exports',{work:book.id,revision:book.revision})
    setDelivery(await request('exports/'+result.id,actor))
  }
  async function remove(){
    if(!confirm('永久删除《'+book.title+'》及专属图片、导出包和受控备份？删除后无法恢复。'))return
    const {cleanup}=await request<{cleanup:string}>(path,actor,'DELETE',{}, {'if-match':String(book.revision)})
    await home()
    notice('已停止访问，正在清理文件和受控备份。')
    for(let i=0;i<12;i++){
      const status=await request<{pending:boolean}>('cleanups/'+cleanup,actor)
      if(!status.pending){notice('作品已删除。');return}
      await new Promise(resolve=>setTimeout(resolve,300))
    }
  }
  function choose(target:Summary){
    setDestination(target.id)
    setNumber(target.empty_pages![0])
  }
  async function copy(){
    const works=await request<Summary[]>('works',actor)
    const choices=works.filter(w=>w.id!==book.id&&!w.task&&w.empty_pages?.length)
    if(!choices.length)return notice('请先保存另一本有缺图页的绘本。')
    setTargets(choices)
    choose(choices[0])
  }
  const target=targets.find(w=>w.id===destination)
  async function submitCopy(){
    if(!target)return
    await post('works/'+target.id+'/copies',{operation:crypto.randomUUID(),revision:target.revision,
      page:number,source:book.id,reading:page.reading_id})
    await open(target.id)
  }
  return <section className={reading?'reading':''}>
    <div className="toolbar">
      <div>
        <h1>{book.title}</h1>
        <span className="muted">{book.style} · {frames[book.frame]} · {book.pages.length} 页 · {book.confirmed?'成品':'草稿'}{!book.editable&&' · 只读'}</span>
      </div>
      <div className="actions">
        <Button onClick={()=>setReading(!reading)}>{reading?'退出共读':'共读模式'}</Button>
        {!reading&&canChange&&<Button onClick={edit}>编辑分镜</Button>}
        {!reading&&<Button onClick={back}>回书架</Button>}
      </div>
    </div>
    {!reading&&book.job&&<div role="status" className="row note">
      <span>{jobText(book.job)}</span>
      <div className="actions">
        <Button onClick={()=>run(reload)}>刷新进度</Button>
        {book.job.pages.some(p=>p.state==='queued')&&<Button onClick={()=>run(()=>update(post('jobs/'+book.job!.id+'/cancel',{})))}>取消排队页</Button>}
      </div>
    </div>}
    <div className="spread">
      <article className="paper" onTouchStart={e=>touch.current=e.touches[0].clientX} onTouchEnd={e=>{
        if(touch.current!==null){
          const distance=e.changedTouches[0].clientX-touch.current
          if(Math.abs(distance)>65)turn(index+(distance>0?-1:1))
          touch.current=null
        }
      }}>
        {page.reading_id?<img alt={'第 '+page.num+' 页插画'} src={imageUrl(book.id,page.reading_id)}/>
          :<div className="placeholder">第 {page.num} 页 · 等待配图</div>}
        <p>{page.body}</p>
        <div className="row">
          <Button icon={<LeftOutlined/>} disabled={index===0} onClick={()=>turn(index-1)}>上一页</Button>
          <span>{page.num} / {book.pages.length}</span>
          <Button disabled={index===book.pages.length-1} onClick={()=>turn(index+1)}>下一页 <RightOutlined/></Button>
        </div>
        {progress&&<small role="status">{progress}</small>}
      </article>
      {!reading&&<aside className="panel">
        <h2>全书 {book.pages.length-missing} / {book.pages.length} 页已配图</h2>
        <nav className="pager" aria-label="绘本页码">
          {book.pages.map((p,i)=><button key={p.num} type="button" onClick={()=>turn(i)}
            aria-current={i===index?'page':undefined}
            className={i===index?'selected':p.reading_id?'illustrated':p.trial_id?'tried':''}>{p.num}</button>)}
        </nav>
        {book.editable&&<>
          {page.trial_id&&<div className="trial">
            <h3>第 {page.num} 页试画 · 未采用</h3>
            <img src={imageUrl(book.id,page.trial_id)} alt="试画预览"/>
            {canChange&&<Button type="primary" onClick={()=>run(()=>update(post(path+'/adopt',{
              revision:book.revision,page:page.num,reading:page.trial_id
            })))}>采用为本页插画</Button>}
          </div>}
          {canChange&&<>
            <div className="actions">
              <Button onClick={()=>draw('trial')}>试画本页</Button>
              {page.reading_id&&<>
                <Button onClick={()=>draw('redraw')}>重画本页</Button>
                <Button onClick={()=>run(copy)}>复制插画</Button>
              </>}
            </div>
            {target&&<div className="copy">
              <p>独立复制{page.original_bytes?'原图和阅读图':'阅读图'}，共 {(((page.reading_bytes??0)+(page.original_bytes??0))/1024).toFixed(1)} KiB。目标页保留自己的正文和画面描述。</p>
              <label>目标绘本<select value={destination} onChange={e=>choose(targets.find(t=>t.id===e.target.value)!)}>
                {targets.map(item=><option key={item.id} value={item.id}>{item.title}</option>)}
              </select></label>
              <label>缺图页<select value={number} onChange={e=>setNumber(Number(e.target.value))}>
                {target.empty_pages?.map(num=><option key={num} value={num}>第 {num} 页</option>)}
              </select></label>
              <div className="actions"><Button onClick={()=>run(submitCopy)}>确认复制</Button><Button onClick={()=>setTargets([])}>取消</Button></div>
            </div>}
            {missing>0?<Button block type="primary" onClick={()=>draw('missing')}>生成 {missing} 页缺图</Button>
              :!book.confirmed&&<Button block type="primary" onClick={()=>{
                if(!trials||confirm('确认成品将清除 '+trials+' 张未采用的试画，继续吗？'))
                  run(()=>update(post(path+'/confirm',{revision:book.revision,assets:book.pages.map(p=>p.reading_id)})))
              }}>确认成品</Button>}
          </>}
          {book.confirmed&&<>
            <div className="actions">
              <Button onClick={()=>run(()=>update(request(path+'/sample',actor,'PUT',{revision:book.revision,sample:!book.sample})))}>
                {book.sample?'撤下样品':'设为样品'}
              </Button>
              {book.sample&&<Button onClick={apply}>用这套设置</Button>}
            </div>
            {delivery?.state==='done'?<Button block type="primary" href={'/api/exports/'+delivery.id+'/download'}>下载 ZIP</Button>
              :<Button block type="primary" disabled={delivery?.state==='queued'} onClick={()=>run(exportBook)}>
                {delivery?.state==='queued'?delivery.waiting?reasons[delivery.waiting]:'正在打包…':'生成图文包'}
              </Button>}
            {delivery?.state==='done'&&<small>解压后打开 index.html 即可离线共读。</small>}
          </>}
          <Button type="text" danger onClick={()=>run(remove)}>永久删除</Button>
        </>}
      </aside>}
    </div>
  </section>
}
