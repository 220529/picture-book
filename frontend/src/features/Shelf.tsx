import {useState} from 'react'
import {App,Button,Card,Drawer,Empty,Input,Progress,Segmented,Select,Space,Tag} from 'antd'
import {DeleteOutlined,ArrowRightOutlined,PlusOutlined,SearchOutlined,CommentOutlined} from '@ant-design/icons'
import {api,reason,imageUrl,type Home} from '../api'
import {editionOptions,groupShelf,shelfStatus} from '../shared/options'
import {ManuscriptRows} from './Tasks'
import {layouts,purposeFor,pixels} from '../shared/artPreferences'
import {Picture} from '../shared/Picture'

function labels(book:Home['shelf'][number]){
  const purpose=purposeFor(book.size)
  const use=purpose?.name??(book.size==='1024x1536'?'竖屏故事':book.size==='1536x864'?'宽屏故事':book.size&&book.size!=='auto'?'自选画幅':'默认画幅')
  const layout=book.layout==='side'?'图上文下':layouts[book.layout??'']
  return [
    {name:use,title:'绘本用途 · '+(purpose?.ratio??pixels(book.size))},
    {name:book.style.split('，')[0],title:'插画风格 · '+book.style},
    {name:layout,title:'图文排版 · '+layout}
  ].filter(item=>item.name)
}

function lastEdition(storyId:string){
  try{return localStorage.getItem('reading-edition:'+storyId)}catch{return null}
}

function bookmark(id:string,total:number){
  try{
    const page=Number(localStorage.getItem('reading:/books/'+id+'/index.html'))
    return Number.isInteger(page)&&page>1&&page<=total?page:0
  }catch{return 0}
}

export function Shelf({data,refresh}:{data:Home;refresh:()=>void}){
  const {jobs,shelf,trash=[]}=data
  const {message,modal}=App.useApp()
  const [query,search]=useState('')
  const [filter,choose]=useState('全部')
  const [selected,pick]=useState<Record<string,string>>({})
  const [bin,showBin]=useState(false)
  const [restoring,restore]=useState('')
  const [emptying,setEmptying]=useState(false)
  async function emptyBin(){
    if(!trash.length||restoring||emptying)return
    const versions=trash.map(({id,removed})=>({id,removed}))
    if(!await modal.confirm({title:'清空回收站里的 '+versions.length+' 个版本？',
      content:'将永久删除这些版本的正文、提示词、参考图、历次插画和本机离线绘本，无法恢复。书架上的其他版本和已下载的文件不受影响。',
      okText:'永久删除',cancelText:'取消',okButtonProps:{danger:true},autoFocusButton:'cancel'}))return
    setEmptying(true)
    try{
      const {count}=await api<{count:number}>('books/empty-trash',{versions})
      showBin(false)
      message.success('回收站已清空，已删除 '+count+' 个版本。')
    }catch(e){message.error(reason(e))}finally{refresh();setEmptying(false)}
  }
  async function recover(id:string){
    restore(id)
    try{
      await api('books/restore',{id})
      refresh()
      message.success('已恢复到书架')
    }catch(e){message.error(reason(e))}finally{restore('')}
  }
  const stories=groupShelf(shelf)
  const matches=stories.flatMap(versions=>{
    const story=versions[0]!.storyId
    const choices=versions.map(book=>{
      const job=jobs.find(j=>j.id===book.id)
      return {book,job,status:shelfStatus(book,job)}
    }).filter(({book,status})=>[book.title,...labels(book).map(t=>t.name)].some(value=>value.toLowerCase().includes(query.trim().toLowerCase()))&&
      (filter==='全部'||(filter==='可阅读'?status.read:!status.read)))
    const last=versions.length>1?lastEdition(story):null
    const entry=choices.find(x=>x.book.id===selected[story])??choices.find(x=>x.job)
      ??choices.find(x=>x.status.read&&x.book.id===last)??choices.find(x=>x.status.read)??choices.at(-1)
    return entry?[{...entry,story,versions:choices.map(x=>x.book)}]:[]
  })
  return <>
    <section className="banner">
      <div><h1>今天，读个故事吧</h1>
        <p>把你写下的故事，变成一本可以一起翻读的绘本。</p>
        <Space wrap><Button type="primary" size="large" icon={<PlusOutlined/>} href="#new">制作新绘本</Button>
          <Button type="text" size="large" icon={<CommentOutlined/>} href="#chat">和 AI 写故事</Button></Space>
      </div>
    </section>
    {!!data.manuscripts.length&&<Card className="task-title" title={'创作中的书稿 · '+data.manuscripts.length}>
      <ManuscriptRows data={data} refresh={refresh}/>
    </Card>}
    <div className="row section">
      <h2>我的绘本 <small>{stories.length} 本</small></h2>
      {!!trash.length&&<Button type="text" icon={<DeleteOutlined/>} onClick={()=>showBin(true)}>回收站（{trash.length}）</Button>}
      {(!!shelf.length||!!query||filter!=='全部')&&<Space wrap>
        <Segmented aria-label="绘本状态" options={['全部','可阅读','制作中']} value={filter} onChange={choose}/>
        <Input aria-label="搜索书名或标签" placeholder="搜书名或标签" prefix={<SearchOutlined/>} allowClear value={query}
          onChange={e=>search(e.target.value)} style={{width:184}}/>
      </Space>}
      {!!jobs.length&&<span className="hint">同时绘制 {jobs.reduce((n,j)=>n+j.active.length,0)} / {data.drawLimits.total} 张</span>}
    </div>
    <div className="grid">
      {matches.map(({book:b,job,status,story,versions})=>{
        const done=b.ready===b.total
        const {state,label,color,read}=status
        const href='#book/'+b.id
        const page=read&&bookmark(b.id,b.total)
        const group=data.imageProviders.find(p=>p.id===b.provider)
        return <Card key={b.id} className="book-card" hoverable
          cover={b.cover?<Picture src={imageUrl(b.id,b.cover)} alt={b.title+'封面'} href={href}/>:
            <a className={'cover paper paper-'+(b.title.charCodeAt(0)%3)} href={href}>
              <span>{b.title}</span><img src="/logo.svg" alt=""/>
            </a>}>
          <div className="row"><h3><a href={href}>{b.title}</a></h3><Tag color={color}>{state}</Tag></div>
          {versions.length>1&&<Select aria-label={b.title+'的画风'} style={{width:'100%',marginTop:10}} value={b.id}
            options={editionOptions(versions)} onChange={id=>pick({...selected,[story]:id})}/>}
          <div className="book-tags">{labels(b).map(tag=><span key={tag.title} title={tag.title}>{tag.name}</span>)}</div>
          <p className="hint">{job?(group?.name||'原分组已删除')+' · '+b.model:(b.audience!==undefined?data.audiences[b.audience]+' · ':'')+(versions.length>1?versions.length+' 个版本 · ':'')+new Date(b.created).toLocaleDateString('zh-CN')}</p>
          {job&&<Progress size="small" percent={Math.floor(100*job.done/job.total)} showInfo={false}/>}
          <div className="row foot"><span>{done?b.total+' 页':b.ready+' / '+b.total+' 页已配图'}</span>
            <Button type="link" href={read?'/books/'+b.id+'/index.html':href}>{page?'接着读 · 第 '+page+' 页':label}<ArrowRightOutlined/></Button></div>
        </Card>
      })}
      {!shelf.length&&!data.manuscripts.length&&<Empty description="还没有绘本，试着写下第一个故事吧" image={Empty.PRESENTED_IMAGE_SIMPLE}/>}
      {!!shelf.length&&!matches.length&&<Empty description="没有符合条件的绘本" image={Empty.PRESENTED_IMAGE_SIMPLE}>
        <Button onClick={()=>{search('');choose('全部')}}>查看全部</Button>
      </Empty>}
    </div>
    <Drawer open={bin} title="回收站" onClose={()=>showBin(false)} extra={
      <Button danger disabled={!trash.length||!!restoring} loading={emptying} onClick={emptyBin}>清空回收站</Button>}>
      <p className="hint">移入回收站的绘本仍保留在本机，可按版本恢复。</p>
      {trash.length?trash.map(b=><div key={b.id} className="row group-actions">
        <div><strong>{b.title}</strong><p className="hint">{b.style.split('，')[0]} · {new Date(b.removed).toLocaleDateString('zh-CN')}</p></div>
        <Button disabled={!!restoring||emptying} loading={restoring===b.id} onClick={()=>recover(b.id)}>恢复</Button>
      </div>):<Empty description="回收站为空"/>}
    </Drawer>
  </>
}
