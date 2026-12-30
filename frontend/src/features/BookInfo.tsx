import {useEffect,useState} from 'react'
import {Alert,Button,Popover,Spin} from 'antd'
import {InfoCircleOutlined} from '@ant-design/icons'
import {api,isOnline,reason,type EditionInfo,type Entry,type Job} from '../api'
import {formatDuration} from '../shared/elapsed'
import {ElapsedTime} from '../shared/ElapsedTime'
import {drawingStatus} from '../shared/options'
import {pixels,shelfPurpose} from '../shared/artPreferences'
import {bookSize,bookTime} from './shelfBooks'

type Props={book:Entry;job?:Job;provider?:string}

function Details({book,job,provider}:Props){
  const [info,setInfo]=useState<EditionInfo & {since:number}>()
  const [error,setError]=useState('')
  const requests=job?.active.map(p=>p.started).join(',')
  useEffect(()=>{
    let stale=false
    api<EditionInfo>('books/info',{id:book.id}).then(result=>{
      if(!stale){setInfo({...result,since:Date.now()-(result.duration??0)});setError('')}
    }).catch(e=>{if(!stale)setError(reason(e))})
    return ()=>{stale=true}
  },[book.id,book.lastDrawn,book.taskState,book.ready,job?.done,requests])
  if(error)return <Alert type="error" showIcon title={error}/>
  if(!info)return <Spin size="small"/>
  const duration=info.duration==null?'—':info.active&&job?
    <ElapsedTime started={info.since}/>:formatDuration(info.duration/1000,1)
  return <>
    <dl>
      <dt>开始绘制</dt><dd>{info.started!=null?bookTime(info.started):book.ready?'—':'尚未开始'}</dd>
      <dt>{job?'当前状态':'完成绘制'}</dt><dd>{job?drawingStatus(job):info.finished!=null?bookTime(info.finished):book.ready===book.total?'—':'尚未完成'}</dd>
      <dt>绘制耗时</dt><dd>{duration}</dd>
      <dt>绘本大小</dt><dd>{bookSize(info.bytes)}</dd>
      <dt>插图进度</dt><dd>{book.ready} / {book.total} 幅{info.redrawn>0&&' · 重画 '+info.redrawn+' 次'}</dd>
      <dt>绘本用途</dt><dd>{shelfPurpose(book.size,book.format).label}</dd>
      <dt>绘制画幅</dt><dd>{pixels(book.size)}</dd>
      {book.model&&<><dt>绘图设置</dt><dd>{provider&&provider+' · '}{book.model}</dd></>}
    </dl>
    <p className="hint">{isOnline()?'耗时含排队、重画和重试，大小只计当前阅读图。':'耗时包含重画和重试，并行只计一次，排队和暂停时间除外。大小只计当前插图和离线阅读文件。'}</p>
  </>
}

export function BookInfo(props:Props){
  const [open,show]=useState(false)
  const title=props.book.title
  return <Popover destroyOnHidden open={open} onOpenChange={show} placement="top"
    content={<div className="shelf-info"><strong>{title}</strong>{open&&<Details {...props}/>}</div>}>
    <Button type="text" size="small" className="book-info" aria-expanded={open} onKeyDown={e=>{if(e.key==='Escape')show(false)}} aria-label={'查看绘本信息 · '+title} icon={<InfoCircleOutlined/>}/>
  </Popover>
}
