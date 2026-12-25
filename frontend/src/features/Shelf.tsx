import {useState} from 'react'
import {Button,Card,Empty,Input,Progress,Segmented,Space,Tag} from 'antd'
import {ArrowRightOutlined,PlusOutlined,SearchOutlined,CommentOutlined} from '@ant-design/icons'
import {imageUrl,type Home} from '../api'
import {shelfStatus} from '../shared/options'
import {Picture} from '../shared/Picture'

function bookmark(id:string,total:number){
  try{
    const page=Number(localStorage.getItem('reading:/books/'+id+'/index.html'))
    return Number.isInteger(page)&&page>1&&page<=total?page:0
  }catch{return 0}
}

export function Shelf({data}:{data:Home}){
  const {jobs,shelf}=data
  const [query,search]=useState('')
  const [filter,choose]=useState('全部')
  const matches=shelf.map(book=>{
    const job=jobs.find(j=>j.id===book.id)
    return {book,job,status:shelfStatus(book,job)}
  }).filter(({book,status})=>book.title.toLowerCase().includes(query.trim().toLowerCase())&&
    (filter==='全部'||(filter==='可阅读'?status.read:!status.read)))
  return <>
    <section className="banner">
      <div><h1>今天，读个故事吧</h1>
        <p>把你写下的故事，变成一本可以一起翻读的绘本。</p>
        <Space wrap><Button type="primary" size="large" icon={<PlusOutlined/>} href="#new">制作新绘本</Button>
          <Button type="text" size="large" icon={<CommentOutlined/>} href="#chat">和 AI 写故事</Button></Space>
      </div>
    </section>
    <div className="row section">
      <h2>我的绘本 <small>{shelf.length} 本</small></h2>
      {(shelf.length>3||!!query||filter!=='全部')&&<Space wrap>
        <Segmented aria-label="绘本状态" options={['全部','可阅读','制作中']} value={filter} onChange={choose}/>
        <Input aria-label="搜索书名" placeholder="搜索书名" prefix={<SearchOutlined/>} allowClear value={query}
          onChange={e=>search(e.target.value)} style={{width:184}}/>
      </Space>}
      {!!jobs.length&&<span className="hint">同时绘制 {jobs.reduce((n,j)=>n+j.active.length,0)} / {data.drawLimits.total} 张</span>}
    </div>
    <div className="grid">
      {matches.map(({book:b,job,status})=>{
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
          <p className="hint">{job?(group?.name||'原分组已删除')+' · '+b.model:b.style.split('，')[0]+' · '+new Date(b.created).toLocaleDateString('zh-CN')}</p>
          {job&&<Progress size="small" percent={Math.round(100*b.ready/b.total)} showInfo={false}/>}
          <div className="row foot"><span>{done?b.total+' 页':b.ready+' / '+b.total+' 页已配图'}</span>
            <Button type="link" href={read?'/books/'+b.id+'/index.html':href}>{page?'接着读 · 第 '+page+' 页':label}<ArrowRightOutlined/></Button></div>
        </Card>
      })}
      {!shelf.length&&<Empty description="还没有绘本，试着写下第一个故事吧" image={Empty.PRESENTED_IMAGE_SIMPLE}/>}
      {!!shelf.length&&!matches.length&&<Empty description="没有符合条件的绘本" image={Empty.PRESENTED_IMAGE_SIMPLE}>
        <Button onClick={()=>{search('');choose('全部')}}>查看全部</Button>
      </Empty>}
    </div>
  </>
}
