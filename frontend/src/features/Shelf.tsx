import {useState} from 'react'
import {Button,Card,Checkbox,Empty,Input,Segmented,Select,Space,Tag,Tooltip} from 'antd'
import {DeleteOutlined,ArrowRightOutlined,LoadingOutlined,PlusOutlined,SearchOutlined,CommentOutlined} from '@ant-design/icons'
import {imageUrl,type Home} from '../api'
import {BookInfo} from './BookInfo'
import {bookTime,labels,shelfBooks} from './shelfBooks'
import {ManuscriptRows} from './Tasks'
import {kinds,names} from '../../../shared/bookFormat'
import {PurposeTag} from '../shared/PurposeTag'
import {bookmark} from '../shared/reading'
import {Picture} from '../shared/Picture'
import {ReadButton} from './ReadButton'
import {BatchDelete} from './BatchDelete'

export function Shelf({data,refresh}:{data:Home;refresh:()=>void}){
  const {jobs,shelf}=data
  const [,reread]=useState(0)
  const [query,search]=useState('')
  const [filter,choose]=useState('全部')
  const [purpose,setPurpose]=useState('全部用途')
  const [batch,setBatch]=useState(false)
  const [checked,select]=useState<string[]>([])
  function toggle(id:string){
    select(ids=>ids.includes(id)?ids.filter(key=>key!==id):[...ids,id])
  }
  function setMode(active:boolean){
    select([])
    setBatch(active)
  }
  const {cards,available}=shelfBooks(data,{filter,purpose,query})
  const filtering=!!query||filter!=='全部'||purpose!=='全部用途'
  return <>
    <section className="banner">
      <div><h1>今天，读个故事吧</h1>
        <p>把喜欢的故事，做成一本和孩子一起读的绘本。</p>
        <Space wrap><Button type="primary" icon={<PlusOutlined/>} href="#new">制作新绘本</Button>
          <Button type="text" icon={<CommentOutlined/>} href="#chat">找故事</Button></Space>
      </div>
    </section>
    {!!data.manuscripts.length&&<Card className="task-title" title={'创作中的书稿 · '+data.manuscripts.length}>
      <ManuscriptRows data={data} refresh={refresh}/>
    </Card>}
    <section className="shelf-books">
    <div className="shelf-tools">
      <div className="shelf-title">
        <h2>我的绘本 <small>{filtering?cards.length+' / ':''}{shelf.length} 本</small></h2>
        {batch?<BatchDelete books={available} ids={checked} select={select} close={()=>setMode(false)} refresh={refresh}/>:
          !!shelf.length&&<Button icon={<DeleteOutlined/>} disabled={!cards.length} onClick={()=>setMode(true)}>批量删除</Button>}
      </div>
      {(!!shelf.length||filtering)&&<div className="shelf-filters">
        <Segmented block aria-label="绘本状态" options={['全部','可阅读','制作中']} value={filter} onChange={v=>{select([]);choose(v)}}/>
        <Select aria-label="绘本用途" value={purpose} onChange={v=>{select([]);setPurpose(v)}}
          options={['全部用途',...kinds.map(k=>names[k])].map(value=>({value,label:value}))}/>
        <Input aria-label="搜索书名或标签" placeholder="搜书名或标签" prefix={<SearchOutlined/>} allowClear value={query}
          onChange={e=>{select([]);search(e.target.value)}}/>
      </div>}
    </div>
    {batch?<p className="hint shelf-note">全选只勾选当前列表中可删除的绘本。</p>:
      !!jobs.length&&<p className="hint shelf-note">同时绘制 {jobs.reduce((n,j)=>n+j.active.length,0)} / {data.drawLimits.total} 张</p>}
    <div className="grid shelf-grid">
      {cards.map(({book:b,job,status,blocked})=>{
        const done=b.ready===b.total
        const {state,label,color,read}=status
        const href='#book/'+b.id
        const page=read&&bookmark(b.id,b.total)
        const group=data.imageProviders.find(p=>p.id===b.provider)
        const marked=batch&&!blocked&&checked.includes(b.id)
        return <Card key={b.id} className={'book-card'+(marked?' marked':'')} hoverable
          cover={b.cover?<Picture src={imageUrl(b.id,b.cover)} alt={b.title+'封面'} href={href}/>:
            <a className={'cover paper paper-'+(b.title.charCodeAt(0)%3)} href={href}>
              <span>{b.title}</span><img src="/logo.svg" alt=""/>
            </a>}>
          {batch&&<Tooltip title={blocked?blocked+'，暂不可删除':undefined}><Checkbox className="book-check" checked={marked} disabled={!!blocked}
            aria-label={'选择《'+b.title+'》 · '+bookTime(b.created)}
            onChange={()=>toggle(b.id)}/></Tooltip>}
          <div className="shelf-heading">
            <h3><Tooltip title={b.title}><a tabIndex={batch?-1:0} href={href}>{b.title}</a></Tooltip></h3>
            <BookInfo book={b} job={job} provider={group?.name}/>
            <Tooltip title={state}><Tag color={color} icon={job?<LoadingOutlined spin/>:undefined}>
              {job?(job.paused?'等待已发请求':job.batch?.resting?'批次间隔':job.active.length?'绘制中':'排队中'):state}
            </Tag></Tooltip>
          </div>
          <div className="book-tags"><PurposeTag format={b.format} size={b.size}/>{labels(b).map(tag=><Tooltip key={tag.title} title={tag.title}><Tag variant="filled">{tag.name}</Tag></Tooltip>)}</div>
          <p className="hint book-date">{b.audience!=null&&data.audiences[b.audience]+' · '}
            <Tooltip title="创建时间"><time dateTime={b.created}>{bookTime(b.created)}</time></Tooltip>
          </p>
          <div className="row foot"><span>{b.format?.spread?b.total*2+' 页 · '+b.ready+' / '+b.total+' 幅':done?b.total+' 页':b.ready+' / '+b.total+' 页已配图'}</span>
            {batch?<span className="batch-state">{blocked||(marked?'已选中':'点击选择')}</span>:read?<ReadButton id={b.id} storyId={b.storyId} onClose={()=>reread(n=>n+1)}
              label={page?'接着读 · 第 '+page+(b.format?.spread?' 幅':' 页'):label}/>:
              <Button type="link" tabIndex={batch?-1:0} href={href}>{label}<ArrowRightOutlined/></Button>}</div>
        </Card>
      })}
      {!shelf.length&&!data.manuscripts.length&&<Empty description="还没有绘本，试着写下第一个故事吧" image={Empty.PRESENTED_IMAGE_SIMPLE}/>}
      {!!shelf.length&&!cards.length&&<Empty description="没有符合条件的绘本" image={Empty.PRESENTED_IMAGE_SIMPLE}>
        <Button onClick={()=>{search('');choose('全部');setPurpose('全部用途')}}>查看全部</Button>
      </Empty>}
    </div>
    </section>
  </>
}
