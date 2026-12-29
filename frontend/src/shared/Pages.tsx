import {useLayoutEffect,useRef,useState,type ReactNode} from 'react'
import {Button,Pagination,Popover,Typography} from 'antd'
import {FileTextOutlined} from '@ant-design/icons'
import type {Page} from '../api'

export function PromptInfo({page}:{page:Page}){
  return <Popover title={'第 '+page.num+' 页 · 插画提示词'} content={
    <Typography.Paragraph copyable={{tooltips:['复制','已复制']}} className="prompt-info">{page.prompt}</Typography.Paragraph>}>
    <Button type="text" icon={<FileTextOutlined/>} size="small" aria-label={'查看第 '+page.num+' 页插画提示词'}/>
  </Popover>
}

const gap=14
const minWidth=240
type Props={pages:Page[];spread?:boolean;children:(page:Page)=>ReactNode}
export function Pages({pages,spread,children}:Props){
  const area=useRef<HTMLDivElement>(null)
  const [columns,setColumns]=useState(1)
  const [first,setFirst]=useState(0)
  useLayoutEffect(()=>{
    const el=area.current!
    // 用列表实际可用宽度算每行容量，侧栏和分镜卡片的内边距都会影响列数。
    const measure=()=>setColumns(Math.max(1,Math.floor((el.clientWidth+gap)/(minWidth+gap))))
    const observer=new ResizeObserver(measure)
    observer.observe(el)
    measure()
    return ()=>observer.disconnect()
  },[])
  // 每组两整行，单列手机一次看四张。收起侧栏或转屏后保留原来那张书页。
  const size=columns===1?4:columns*2
  const current=Math.floor(Math.min(first,Math.max(0,pages.length-1))/size)+1
  const start=(current-1)*size
  const visible=pages.slice(start,start+size)
  const end=start+visible.length
  // 只对末组的剩余卡片调整列宽，避免单张插画拉伸到整个桌面。
  const rows=Math.max(1,Math.ceil(visible.length/columns))
  const perRow=Math.max(1,Math.ceil(visible.length/rows))
  const unit=spread?'幅':'页'
  return <div ref={area} className="pages">
    {pages.length>size&&<nav className="row pages-nav" aria-label="书页分页">
      <strong aria-live="polite">第 {start+1}{end>start+1&&'–'+end} {unit}<span className="pages-total">，共 {pages.length} {unit}</span></strong>
      <Pagination current={current} pageSize={size} total={pages.length} showSizeChanger={false}
        size="small" showLessItems simple={columns===1} onChange={n=>{
          setFirst((n-1)*size)
          const section=area.current
          if(section&&section.getBoundingClientRect().top<0)section.scrollIntoView({block:'start'})
        }}/>
    </nav>}
    <div className="grid" style={{gap,gridTemplateColumns:'repeat('+perRow+',minmax(0,1fr))',
      maxWidth:columns>1?perRow*380:undefined}}>{visible.map(children)}</div>
  </div>
}
