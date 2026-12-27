import {useState} from 'react'
import {Button,Card,Checkbox,Empty,Input,Progress,Segmented,Select,Space,Tag} from 'antd'
import {DeleteOutlined,ArrowRightOutlined,PlusOutlined,SearchOutlined,CommentOutlined} from '@ant-design/icons'
import {imageUrl,type Home} from '../api'
import {editionOptions,groupShelf,shelfStatus} from '../shared/options'
import {ManuscriptRows} from './Tasks'
import {kinds,names} from '../../../shared/bookFormat'
import {PurposeTag} from '../shared/PurposeTag'
import {layouts,shelfPurpose} from '../shared/artPreferences'
import {bookmark,lastEdition} from '../shared/reading'
import {Picture} from '../shared/Picture'
import {ReadButton} from './ReadButton'
import {BatchDelete} from './BatchDelete'

function labels(book:Home['shelf'][number]){
  const layout=book.layout==='side'?'图上文下':layouts[book.layout??'']
  return [
    {name:book.style.split('，')[0],title:'插画风格 · '+book.style},
    {name:layout,title:'图文排版 · '+layout}
  ].filter(item=>item.name)
}

export function Shelf({data,refresh}:{data:Home;refresh:()=>void}){
  const {jobs,shelf}=data
  const [,reread]=useState(0)
  const [query,search]=useState('')
  const [filter,choose]=useState('全部')
  const [purpose,setPurpose]=useState('全部用途')
  const [selected,pick]=useState<Record<string,string>>({})
  const [batch,setBatch]=useState(false)
  const [checked,select]=useState<string[]>([])
  function toggle(id:string){
    select(ids=>ids.includes(id)?ids.filter(key=>key!==id):[...ids,id])
  }
  function setMode(active:boolean){
    select([])
    setBatch(active)
  }
  const stories=groupShelf(shelf)
  const filtering=!!query||filter!=='全部'||purpose!=='全部用途'
  const keyword=query.trim().toLowerCase()
  const matches=stories.flatMap(versions=>{
    const story=versions[0]!.storyId
    const choices=versions.map(book=>{
      const job=jobs.find(j=>j.id===book.id)
      return {book,job,status:shelfStatus(book,job)}
    }).filter(({book,status})=>(purpose==='全部用途'||purpose===shelfPurpose(book.size,book.format).name)&&
      (filter==='全部'||(filter==='可阅读'?status.read:!status.read))&&
      (!keyword||[book.title,shelfPurpose(book.size,book.format).title,...labels(book).map(t=>t.name)].some(value=>value.toLowerCase().includes(keyword))))
    const last=versions.length>1?lastEdition(story):null
    const entry=choices.find(x=>x.book.id===selected[story])??choices.find(x=>x.job)
      ??choices.find(x=>x.status.read&&x.book.id===last)??choices.find(x=>x.status.read)??choices.at(-1)
    return entry?[{...entry,story,versions:choices.map(x=>x.book)}]:[]
  })
  const available=matches.filter(m=>!m.job&&m.book.taskState!=='running').map(m=>m.book)
  return <>
    <section className="banner">
      <div><h1>今天，读个故事吧</h1>
        <p>把你写下的故事，变成一本可以一起翻读的绘本。</p>
        <Space wrap><Button type="primary" icon={<PlusOutlined/>} href="#new">制作新绘本</Button>
          <Button type="text" icon={<CommentOutlined/>} href="#chat">和 AI 写故事</Button></Space>
      </div>
    </section>
    {!!data.manuscripts.length&&<Card className="task-title" title={'创作中的书稿 · '+data.manuscripts.length}>
      <ManuscriptRows data={data} refresh={refresh}/>
    </Card>}
    <section className="shelf-books">
    <div className="shelf-tools">
      <div className="shelf-title">
        <h2>我的绘本 <small>{filtering?matches.length+' / ':''}{stories.length} 本</small></h2>
        {batch?<BatchDelete books={available} ids={checked} select={select} close={()=>setMode(false)} refresh={refresh}/>:
          !!shelf.length&&<Button icon={<DeleteOutlined/>} disabled={!matches.length} onClick={()=>setMode(true)}>批量删除</Button>}
      </div>
      {(!!shelf.length||filtering)&&<div className="shelf-filters">
        <Segmented block aria-label="绘本状态" options={['全部','可阅读','制作中']} value={filter} onChange={v=>{select([]);choose(v)}}/>
        <Select aria-label="绘本用途" value={purpose} onChange={v=>{select([]);setPurpose(v)}}
          options={['全部用途',...kinds.map(k=>names[k])].map(value=>({value,label:value}))}/>
        <Input aria-label="搜索书名或标签" placeholder="搜书名或标签" prefix={<SearchOutlined/>} allowClear value={query}
          onChange={e=>{select([]);search(e.target.value)}}/>
      </div>}
    </div>
    {!!jobs.length&&<p className="hint">同时绘制 {jobs.reduce((n,j)=>n+j.active.length,0)} / {data.drawLimits.total} 张</p>}
    <div className="grid">
      {matches.map(({book:b,job,status,story,versions})=>{
        const done=b.ready===b.total
        const {state,label,color,read}=status
        const href='#book/'+b.id
        const page=read&&bookmark(b.id,b.total)
        const group=data.imageProviders.find(p=>p.id===b.provider)
        const blocked=!!job||b.taskState==='running'
        const marked=batch&&!blocked&&checked.includes(b.id)
        return <Card key={b.id} className={'book-card'+(marked?' marked':'')} hoverable
          cover={b.cover?<Picture src={imageUrl(b.id,b.cover)} alt={b.title+'封面'} href={href}/>:
            <a className={'cover paper paper-'+(b.title.charCodeAt(0)%3)} href={href}>
              <span>{b.title}</span><img src="/logo.svg" alt=""/>
            </a>}>
          {batch&&<Checkbox className="book-check" checked={marked} disabled={blocked}
            title={blocked?'绘制尚未结束，暂不可删除':undefined} aria-label={'选择《'+b.title+'》'+b.style.split('，')[0]}
            onChange={()=>toggle(b.id)}/>}
          <div className="row"><h3><a tabIndex={batch?-1:0} href={href}>{b.title}</a></h3><Tag color={color}>{state}</Tag></div>
          {versions.length>1&&<Select aria-label={b.title+'的画风'} style={{width:'100%',marginTop:10}} value={b.id}
            options={editionOptions(versions)} onChange={id=>{select(ids=>ids.filter(key=>key!==b.id));pick({...selected,[story]:id})}}/>}
          <div className="book-tags"><PurposeTag format={b.format} size={b.size}/>{labels(b).map(tag=><Tag key={tag.title} title={tag.title} variant="filled">{tag.name}</Tag>)}</div>
          <p className="hint">{job?(group?.name||'原分组已删除')+' · '+b.model:(b.audience!==undefined?data.audiences[b.audience]+' · ':'')+(versions.length>1?versions.length+' 个版本 · ':'')+new Date(b.created).toLocaleDateString('zh-CN')}</p>
          {job&&<Progress size="small" percent={Math.floor(100*job.done/job.total)} showInfo={false}/>}
          <div className="row foot"><span>{b.format?.spread?b.total*2+' 页 · '+b.ready+' / '+b.total+' 幅':done?b.total+' 页':b.ready+' / '+b.total+' 页已配图'}</span>
            {read?<ReadButton id={b.id} storyId={story} disabled={batch} onClose={()=>reread(n=>n+1)}
              label={page?'接着读 · 第 '+page+(b.format?.spread?' 幅':' 页'):label}/>:
              <Button type="link" tabIndex={batch?-1:0} href={href}>{label}<ArrowRightOutlined/></Button>}</div>
        </Card>
      })}
      {!shelf.length&&!data.manuscripts.length&&<Empty description="还没有绘本，试着写下第一个故事吧" image={Empty.PRESENTED_IMAGE_SIMPLE}/>}
      {!!shelf.length&&!matches.length&&<Empty description="没有符合条件的绘本" image={Empty.PRESENTED_IMAGE_SIMPLE}>
        <Button onClick={()=>{search('');choose('全部');setPurpose('全部用途')}}>查看全部</Button>
      </Empty>}
    </div>
    </section>
  </>
}
