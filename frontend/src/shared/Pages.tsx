import {useRef,useState,type ReactNode} from 'react'
import {Button,Grid,Pagination,Popover,Typography} from 'antd'
import {FileTextOutlined} from '@ant-design/icons'
import type {Page} from '../api'

export function PromptInfo({page}:{page:Page}){
  return <Popover title={'第 '+page.num+' 页 · 插画提示词'} content={
    <Typography.Paragraph copyable={{tooltips:['复制','已复制']}} className="prompt-info">{page.prompt}</Typography.Paragraph>}>
    <Button type="text" icon={<FileTextOutlined/>} size="small" aria-label={'查看第 '+page.num+' 页插画提示词'}>提示词</Button>
  </Popover>
}

type Props={pages:Page[];children:(page:Page)=>ReactNode}
export function Pages({pages,children}:Props){
  const area=useRef<HTMLDivElement>(null)
  const [first,setFirst]=useState(0)
  const screens=Grid.useBreakpoint()
  const size=screens.xl?8:screens.md?6:4
  const current=Math.min(Math.floor(first/size)+1,Math.max(1,Math.ceil(pages.length/size)))
  const start=(current-1)*size
  const pager=<Pagination current={current} pageSize={size} total={pages.length} showSizeChanger={false}
    size="small" hideOnSinglePage showLessItems simple={!screens.md} onChange={n=>{
      setFirst((n-1)*size)
      area.current?.scrollIntoView({block:'start'})
    }}/>
  return <div ref={area} className="pages">
    <div className="row pages-nav">
      <strong>第 {start+1}–{Math.min(start+size,pages.length)} 页，共 {pages.length} 页</strong>
      {pager}
    </div>
    <div className="grid">{pages.slice(start,start+size).map(children)}</div>
    {pages.length>size&&<div className="pages-bottom">{pager}</div>}
  </div>
}
