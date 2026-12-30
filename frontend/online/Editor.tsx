import {receipt} from './operations'
import {useEffect,useState} from 'react'
import {useConfirmation} from './feedback'
import {Alert,Button,Input,InputNumber,Select,Tooltip} from 'antd'
import {ArrowDownOutlined,ArrowUpOutlined,DeleteOutlined,PlusOutlined} from '@ant-design/icons'
import {Writing} from './Writing.tsx'
import {modelLabel,frames,request,RequestError,type Actor,type Book,type Draft,type DraftPage,type Frame,type Receipt,type Run} from './api.ts'
import {blankPage,coversStory,exampleStory,paginate,shiftBoundary,startDraft} from './story.ts'

type Props={
  actor:Actor;edit?:Book;sample?:Book;run:Run;onOpen:(id:string)=>Promise<void>;back:()=>void
}
export function Editor({actor,edit,sample,run,onOpen,back}:Props){
  const ask=useConfirmation()
  const [draft,setDraft]=useState(()=>startDraft(edit,sample))
  const [model,setModel]=useState(sample?.image_model??'')
  const [count,setCount]=useState(edit?.pages.length??8)
  const [selected,setSelected]=useState((edit?.position??1)-1)
  const [dirty,setDirty]=useState(false)
  const [conflict,setConflict]=useState(false)
  const [saving,setSaving]=useState(false)
  const [saved,setSaved]=useState<string>()
  const [message,setMessage]=useState('')
  const page=draft.pages[selected]
  const hasStory=!!draft.story.trim()
  const matches=coversStory(draft)
  useEffect(()=>{
    if(!dirty)return
    const warn=(event:BeforeUnloadEvent)=>{event.preventDefault();event.returnValue=true}
    window.addEventListener('beforeunload',warn)
    return ()=>window.removeEventListener('beforeunload',warn)
  },[dirty])
  function change(values:Partial<Draft>){
    if(saving||saved)return
    setMessage('')
    setDraft(prev=>({...prev,...values}))
    setDirty(true)
  }
  function updatePage(values:Partial<DraftPage>){
    change({pages:draft.pages.map((p,i)=>i===selected?{...p,...values}:p)})
  }
  async function fillExample(){
    if(dirty&&!await ask({title:'用示例替换正在编辑的内容？',okText:'载入示例',cancelText:'继续编辑'}))return
    change({...startDraft(undefined,sample),title:'山坡上的蓝花',characters:'小兔米米，白色绒毛，红围巾。',
      story:exampleStory,pages:paginate(exampleStory,24)})
    setCount(24)
    setSelected(0)
  }
  async function split(){
    try{
      const pages=paginate(draft.story,count)
      if(draft.pages.some(p=>p.body||p.prompt||p.scene)&&!await ask({title:'重新分页？',okText:'重新分页',
        content:'当前分镜和画面描述将被替换，保存后这些页需要重新配图。'}))return
      change({pages})
      setSelected(0)
    }catch(error){setMessage((error as Error).message)}
  }
  function move(offset:number){
    const pages=[...draft.pages]
    pages.splice(selected,1)
    pages.splice(selected+offset,0,page)
    change({pages})
    setSelected(selected+offset)
  }
  function shift(direction:'push'|'pull'){
    try{change({pages:shiftBoundary(draft.pages,selected,direction)})}
    catch(error){setMessage((error as Error).message)}
  }
  function insert(){
    const pages=[...draft.pages]
    pages.splice(selected+1,0,blankPage())
    change({pages})
    setSelected(selected+1)
  }
  async function remove(){
    if((page.body||page.prompt)&&!await ask({title:'移除第 '+(selected+1)+' 页及其分镜？',okText:'移除书页',danger:true}))return
    const pages=draft.pages.filter((_,i)=>i!==selected)
    change({pages})
    setSelected(Math.min(selected,pages.length-1))
  }
  async function save(asCopy=false){
    if(!draft.title.trim()||!draft.style.trim())return setMessage('请填写绘本名和画风。')
    const invalid=draft.pages.findIndex(p=>!p.body.trim()||!p.prompt.trim())
    if(invalid>=0){
      setSelected(invalid)
      return setMessage('请补齐第 '+(invalid+1)+' 页的正文和画面描述。')
    }
    const mismatch=hasStory&&!matches
    if(edit&&!asCopy&&edit.pages.some(p=>p.reading_id||p.trial_id)){
      const sameArt=edit.frame===draft.frame&&edit.style===draft.style&&edit.characters===draft.characters
      const kept=edit.pages.filter(p=>p.reading_id&&sameArt&&draft.pages.some(d=>
        d.from===p.num&&d.body===p.body&&d.prompt===p.prompt&&d.scene===p.scene))
      const lost=edit.pages.filter(p=>p.reading_id).length-kept.length
      const trials=edit.pages.filter(p=>p.trial_id).length
      if(!await ask({title:'保存并返回草稿？',okText:'确认保存',danger:lost+trials>0,
        content:<>
          {mismatch&&<p>分镜正文与原文有差异，两份文字将分别保存。</p>}
          {lost+trials>0?<Alert showIcon type="warning" title={'将移除 '+lost+' 张受影响的插画和 '+trials+' 张未采用试画。'}/>:
            '已完成的插画会保留。'}
        </>}))return
    }else if(mismatch&&!await ask({title:'分镜正文与原文有差异',content:'两份文字将分别保存。',okText:'继续保存'}))return
    let result:Receipt
    setSaving(true)
    try{
      const {operation,done}=await receipt(actor.library+':'+actor.id,['editor',edit?.id,edit?.revision,sample?.id,sample?.revision,asCopy,model,draft])
      const headers={'x-book-operation':operation}
      if(edit&&!asCopy){
        result=await request('works/'+edit.id+'/draft',actor,'PUT',{...draft,revision:edit.revision},headers)
      }else if(sample&&!asCopy){
        const {title,story,pages,characters}=draft
        result=await request('works/'+sample.id+'/apply-settings',actor,'POST',{title,story,pages,characters,model:model||undefined,revision:sample.revision},headers)
      }else{
        result=await request('works',actor,'POST',draft,headers)
      }
      done()
    }catch(error){
      if(error instanceof RequestError&&error.status===409){
        if(sample&&error.message.includes('样品模型')){
          setModel('')
          setMessage(error.message+'。本页输入已保留。')
          return
        }
        setConflict(true)
        setMessage('服务器上的作品已变化。本页输入已保留，可将文字另存为新稿，或退出后重新打开。')
        return
      }
      if(!(error instanceof RequestError)||error.status>=500){
        setMessage('未收到保存回执。本页输入已保留，请保持内容不变并再次保存，系统会核对原提交。')
        return
      }
      throw error
    }finally{
      setSaving(false)
    }
    setSaved(result.id)
    setDirty(false)
    setMessage('已同步到书架。')
    await onOpen(result.id)
  }
  return <section>
    <div className="toolbar">
      <div><h1>{edit?'编辑当前稿':sample?'沿用样品设置':'新建绘本'}</h1>
        <span className="muted">{saving?'保存中…':dirty?'修改仅在本页':saved?'已同步':edit?'已同步 · 第 '+edit.revision+' 版':'草稿仅在本页'}</span>
      </div>
      <div className="actions">
        <Button onClick={async()=>{if(!dirty||await ask({title:'放弃未保存的修改？',okText:'放弃修改',cancelText:'继续编辑',danger:true}))back()}}>返回</Button>
        {conflict&&!saved&&<Button disabled={saving} onClick={()=>run(()=>save(true))}>另存文字为新稿</Button>}
        {saved?<Button type="primary" onClick={()=>run(()=>onOpen(saved))}>打开已保存绘本</Button>:
          <Button type="primary" disabled={saving||conflict||(!dirty&&!!edit)} onClick={()=>run(()=>save())}>保存绘本</Button>}
      </div>
    </div>
    {message&&<Alert showIcon type={saved?'success':'warning'} title={message}/>}
    <div className="editor" inert={saving||!!saved}>
      <section className="panel settings">
        <div className="row"><h2>故事与设定</h2>{!edit&&<Button type="link" onClick={fillExample}>载入 24 页示例</Button>}</div>
        <Writing actor={actor} run={run} draft={draft} count={count} edit={edit} apply={values=>{
          change(values)
          if(values.pages)setSelected(0)
        }}/>
        <label>绘本名<Input maxLength={120} placeholder="给故事起个名字" value={draft.title} onChange={e=>change({title:e.target.value})}/></label>
        <div className="pair">
          <label>画风<Input value={draft.style} maxLength={200} readOnly={!!sample} onChange={e=>change({style:e.target.value})}/></label>
          <label>画幅<Select<Frame> aria-label="画幅" disabled={!!sample} value={draft.frame} onChange={frame=>change({frame})}
            options={(Object.keys(frames) as Frame[]).map(value=>({value,label:frames[value]}))}/></label>
        </div>
        {sample&&<label>样品绘图模型（原设置 {sample.image_model?modelLabel(actor,sample.image_model):'未指定'}）
          <Select aria-label="样品绘图模型" value={model} onChange={v=>{setModel(v);change({})}}
            options={[{label:'沿用样品',value:''},...actor.models.filter(m=>m.kind==='image').map(m=>({value:m.code,label:m.label??m.code}))]}/></label>}
        <label>角色设定<Input.TextArea rows={2} maxLength={2000} placeholder="外形、服饰与性格" value={draft.characters}
          onChange={e=>change({characters:e.target.value})}/></label>
        <label>故事原文<Input.TextArea rows={7} maxLength={72000} value={draft.story}
          placeholder="粘贴原文，按句子和段落分页，也可以直接逐页填写。" onChange={e=>change({story:e.target.value})}/></label>
        <div className="row">
          <label className="inline">分成<InputNumber aria-label="分页数量" min={1} max={48} precision={0} value={count||null} onChange={n=>setCount(n??0)}/>页</label>
          <Button disabled={!hasStory} onClick={split}>按原文分页</Button>
        </div>
        {hasStory&&<Alert showIcon type={matches?'success':'warning'} title={matches?'分镜正文已覆盖原文':'分镜正文与原文有差异，保存时会一并保留'}/>}
      </section>
      <section className="panel">
        <div className="row"><h2>逐页分镜</h2><span>第 {selected+1} / {draft.pages.length} 页</span></div>
        <nav className="pager" aria-label="编辑页码">
          {draft.pages.map((item,i)=><Tooltip key={i} title={item.body.slice(0,40)}><Button type={selected===i?'primary':'default'}
            aria-current={selected===i?'page':undefined} onClick={()=>setSelected(i)}>{i+1}</Button></Tooltip>)}
        </nav>
        <label>本页正文<Input.TextArea maxLength={1500} rows={4} value={page.body} onChange={e=>updatePage({body:e.target.value})}/></label>
        {selected<draft.pages.length-1&&<div className="actions">
          <Button size="small" onClick={()=>shift('push')}>末段移到下页</Button>
          <Button size="small" onClick={()=>shift('pull')}>移入下页首段</Button>
        </div>}
        <label>画面描述<Input.TextArea rows={5} maxLength={2000} value={page.prompt}
          placeholder="人物在哪里，正在做什么？" onChange={e=>updatePage({prompt:e.target.value})}/></label>
        <label>场景与机位<Input maxLength={200} placeholder="同一机位填相同名称，留空则独立绘制"
          value={page.scene} onChange={e=>updatePage({scene:e.target.value})}/></label>
        <div className="actions">
          <Button icon={<PlusOutlined/>} disabled={draft.pages.length>=48} onClick={insert}>插入一页</Button>
          <Button icon={<ArrowUpOutlined/>} disabled={!selected} onClick={()=>move(-1)}>前移</Button>
          <Button icon={<ArrowDownOutlined/>} disabled={selected===draft.pages.length-1} onClick={()=>move(1)}>后移</Button>
          <Button danger icon={<DeleteOutlined/>} disabled={draft.pages.length===1} onClick={remove}>移除</Button>
        </div>
      </section>
    </div>
  </section>
}
