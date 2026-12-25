import {useEffect,useState} from 'react'
import {Alert,App,Button,Card,Input,Space} from 'antd'
import {FileTextOutlined,PictureOutlined} from '@ant-design/icons'
import {api,reason,type Book,type Home,type Manuscript} from '../api'
import {ArtOptions,StyleSelect,DrawingControls,confirmDraw,Field} from '../shared/Controls'
import {initialDrawing} from '../shared/options'

import {draft,clearDraft,rememberDraft} from './draft'

export function CreateBook({data}:{data:Home}){
  const {message,modal}=App.useApp()
  const [text,setText]=useState(draft.text)
  const [drawing,setDrawing]=useState(()=>initialDrawing(data,draft.choice,Number(localStorage.getItem('drawConcurrency'))))
  const [preview,setPreview]=useState<Book>()
  const [error,setError]=useState('')
  const [saving,setSaving]=useState(false)
  const filled=!!text.story.trim()
  function update(changes:Partial<Manuscript>){
    draft.text={...text,...changes}
    if(changes.story!==undefined&&changes.story!==text.story)draft.outline=undefined
    rememberDraft()
    setText(draft.text)
    setPreview(undefined)
    setError('')
  }
  useEffect(()=>{
    if(!text.story.trim())return
    let stale=false
    const outline=draft.outline
    const timer=setTimeout(()=>{
      if(draft.outline!==outline)return
      api<Book>('plan',{...text,outline}).then(book=>{if(!stale&&draft.outline===outline)setPreview(book)})
        .catch(e=>{if(!stale&&draft.outline===outline)setError(reason(e))})
    },200)
    return ()=>{clearTimeout(timer);stale=true}
  },[text])
  const textGroup=data.textProviders.find(s=>s.current&&s.model&&!s.issue&&!s.needsKey)
  const [thinking,setThinking]=useState(false)
  async function ai(mode:'write'|'plan'){
    if(!textGroup||thinking||saving)return
    const writing=mode==='write'
    if(!writing&&!await modal.confirm({title:'让 AI 安排翻页和画面？',content:'将书名、故事和插画要求发送给「'+textGroup.name+'」的 '+textGroup.model+'。原文会保留。',okText:'开始分页',cancelText:'取消'}))return
    const snapshot=draft.text
    setThinking(true)
    setError('')
    try{
      const target={textProvider:textGroup.id}
      if(writing){
        const result=await api<{text:string}>('write',{...target,title:text.title,audience:text.audience})
        if(result.text.length>6000)throw Error('新故事超过 6000 字，请在文本 AI 中先缩短故事。')
        if(snapshot===draft.text)update({story:result.text})
      }else{
        const book=await api<Book>('plan-ai',{...text,...target})
        if(snapshot===draft.text){
          draft.outline=book.outline
          rememberDraft()
          setPreview(book)
          message.success('已按故事情节分页，请检查文字和画面描述。')
        }
      }
    }catch(e){
      if(snapshot===draft.text)setError((writing?'AI 写作未完成。':'AI 分页未完成，原有预览保持不变。')+reason(e))
    }finally{setThinking(false)}
  }
  async function example(){
    if((filled||text.title.trim())&&!await modal.confirm({title:'用示例替换当前书名和故事？',okText:'填入示例',cancelText:'保留原文'}))return
    update({title:'小兔的月亮',story:'天快黑了，小白兔穿着蓝色背带裤，提着空篮子沿山路回家。它发现月亮也在跟着自己走。\n\n小兔停下来，仰头问：“你也要去我家吃晚饭吗？”月亮弯弯的，像在笑。'})
  }
  async function save(draw:boolean){
    if(saving||thinking||!preview)return
    const count=preview.pages.length
    try{
      if(draw&&!await confirmDraw(modal,data,drawing,preview.title,count))return
      setSaving(true)
      const selection=data.imageProviders.some(p=>p.id===drawing.provider)&&drawing.model.trim()&&drawing.concurrency?drawing:undefined
      const {id}=await api<{id:string}>('create',{...text,...selection,count,draw,outline:preview.outline})
      const current=text===draft.text
      if(current)clearDraft()
      if(current&&location.hash==='#new')location.hash='book/'+id
      else message.success('绘本已保存到书架。')
    }catch(e){message.error(reason(e))}finally{setSaving(false)}
  }
  return <>
    <div className="row heading"><div><h1>制作绘本</h1><p>写下故事，空一行可以指定换页。</p></div>
      {filled&&<Button type="text" disabled={saving||thinking} onClick={async()=>{
        if(!await modal.confirm({title:'清空当前书稿？',content:'书架上已保存的绘本不会受影响。',okText:'清空书稿',cancelText:'取消',okButtonProps:{danger:true}}))return
        update({story:'',title:'',prefix:'',audience:0})
      }}>清空书稿</Button>}
    </div>
    <div className="split">
      <Card className="manuscript">
        <Field label="书名" action={<Button type="link" size="small" onClick={example}>填入小故事</Button>}>
          <Input aria-label="书名" maxLength={60} value={text.title} placeholder="输入书名，留空自动起名" onChange={e=>update({title:e.target.value})}/>
        </Field>
        <Field label="故事原文" action={textGroup&&!filled&&<Button type="link" disabled={!text.title.trim()} loading={thinking} onClick={()=>ai('write')}>按书名写新故事</Button>}>
          <Input.TextArea aria-label="故事原文" value={text.story} maxLength={6000} showCount autoSize={{minRows:9,maxRows:18}}
            placeholder="从前，在山脚下有一座小屋……" onChange={e=>update({story:e.target.value})}/>
        </Field>
        <Space wrap>
        {textGroup?<Button type="primary" ghost loading={thinking} disabled={!filled||saving} onClick={()=>ai('plan')}>{preview?.outline?'重新用 AI 分页':'AI 分页并写提示词'}</Button>:<Button href="#settings">配置文本模型</Button>}
        <Button icon={<FileTextOutlined/>} disabled={!preview} onClick={()=>document.getElementById('preview')?.scrollIntoView({behavior:'smooth'})}>查看分页</Button>
        </Space>
        <div className="row"><p className="hint">{preview?.outline?'已按情节分页':preview?'本机分页':'输入故事后自动分页'}{textGroup?' · '+textGroup.name+' / '+textGroup.model:''}</p>
          {draft.outline&&<Button size="small" type="link" disabled={thinking||saving} onClick={()=>{draft.outline=undefined;update({})}}>改用本机分页</Button>}</div>
        {error&&<Alert type="error" showIcon title={error}/>}
      </Card>
      <Card className="options">
        <h2>{text.title.trim()||preview?.title||'绘本设置'}</h2>
        <p className="hint">{preview?`共 ${preview.pages.length} 页，每页一幅插图`:filled&&!error?'正在分页…':'选择适合这个故事的画面风格。'}</p>
        <div className="art-pair">
          <StyleSelect styles={data.styles} value={text.style} onChange={style=>update({style})}/>
          <ArtOptions data={data} value={text} onChange={update}/>
        </div>
        <DrawingControls data={data} value={drawing} onChange={d=>{draft.choice=d;rememberDraft();setDrawing(d)}}/>
        <Space wrap className="actions">
          <Button disabled={!preview||saving||thinking} onClick={()=>save(false)}>存为草稿</Button>
          <Button type="primary" icon={<PictureOutlined/>} disabled={!preview||thinking||!data.imageProviders.length} loading={saving} onClick={()=>save(true)}>生成绘本</Button>
        </Space>
      </Card>
    </div>
    {preview&&<Card id="preview" title={'分页预览 · '+preview.pages.length+' 页'}>
      {preview.pages.map(p=><div className="excerpt" key={p.num}><strong>第 {p.num} 页</strong><p>{p.text}</p><details><summary>插画提示词</summary><p>{p.prompt}</p></details></div>)}
    </Card>}
  </>
}
