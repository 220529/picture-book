import {useState} from 'react'
import {Alert,Button,Checkbox,Drawer,Input,Popover,Space,Tag} from 'antd'
import {InfoCircleOutlined,OrderedListOutlined} from '@ant-design/icons'
import type {Preview,Service} from '../api'
import {addPassages,isStoryIssue,type StoryNote} from '../../../shared/storyReview'
import {wordCount} from '../shared/storyText'

type Props={book:Preview;busy:boolean;apply:(story:string)=>void;keep:()=>void}

function locationLabel({kind,num}:StoryNote){
  return kind==='衔接'?'第 '+(num-1)+' → '+num+' 页':kind
}

export function Storyline({book,spread}:{book:Preview;spread:boolean}){
  const [open,show]=useState(false)
  const [compare,setCompare]=useState(false)
  const {pages,outline,original}=book
  if(!outline.pages.some(p=>p.event)&&!original)return null
  const words=wordCount(pages.map(p=>p.text).join(''))
  return <>
    <Button size="small" icon={<OrderedListOutlined/>} onClick={()=>show(true)}>查看故事线</Button>
    <Drawer open={open} size={560} onClose={()=>show(false)} title="故事线与共读稿"
      extra={original&&<Checkbox checked={compare} onChange={e=>setCompare(e.target.checked)}>对照原文</Checkbox>}>
      <div className="hint">{pages.length} 幅插画 · {original?'原文 '+wordCount(original)+' 字 · 共读稿 '+words+' 字':'保留原文 '+words+' 字'}</div>
      <ol className="story-turns">
        {pages.map(({num,text,original:before},i)=><li key={num}>
          <Space size={6} wrap>
            <Tag color="processing">第 {spread?num*2-1+'–'+num*2:num} 页</Tag>
            <strong>{outline.pages[i]?.event}</strong>
          </Space>
          <p className="story-text">{text.trim().replace(/\n\s*\n/g,'\n')}</p>
          {compare&&(before?<div className="hint"><strong>原文</strong>　{before.trim().replace(/\n\s*\n/g,'\n')}</div>:<div className="hint">沿用原文</div>)}
        </li>)}
      </ol>
    </Drawer>
  </>
}

export function PlanInfo({book,from='',providers}:{book:Preview;from?:string;providers:Service[]}){
  const lengths=book.pages.map(p=>wordCount(p.text))
  const total=lengths.reduce((sum,n)=>sum+n,0)
  const average=Math.round(total/lengths.length)
  const min=Math.min(...lengths),max=Math.max(...lengths)
  const [group,...model]=from.split(' · ')
  const service=providers.find(s=>s.id===group)?.name
  const unverified=book.storyNotes?.filter(note=>!isStoryIssue(note)).map(locationLabel)??[]
  return <Popover title="分镜详情" content={<div className="prompt-info">
    <p>全文 {total} 字，不计标点、空格和换行。{min!==max&&<>每页 {min}–{max} 字。</>}</p>
    <p>AI 按情节和画面变化分页，各年龄段的字数范围仅供参考。</p>
    {unverified.length>0&&<p className="hint">AI 引文未能核对（{unverified.join('、')}）。可逐页试读，不影响生成。</p>}
    {from&&<p className="hint">{[service??group,...model].join(' · ')}</p>}
  </div>}>
    <Button type="text" size="small" icon={<InfoCircleOutlined/>} aria-label="查看分镜详情">平均每页约 {average} 字</Button>
  </Popover>
}

export function StoryReview({book,busy,apply,keep}:Props){
  const {pages}=book
  const storyNotes=book.storyNotes?.filter(isStoryIssue)??[]
  const [edits,setEdits]=useState<Record<number,string>>({})
  const selected=storyNotes.map((note,i)=>({...note,addition:edits[i]})).filter(e=>e.addition?.trim())
  const story=addPassages(pages.map(p=>({num:p.num,text:p.original??p.text})),selected)
  const count=storyNotes.length
  return <Alert showIcon type="warning" title={count?'请核对 '+count+' 处情节':'这份分镜还没有检查故事'}
    description={<>
      <div className="story-checks">
        {storyNotes.map((note,i)=>{
          const {num,kind,reason,addition}=note
          const label=locationLabel(note)
          const edit=(value:string)=>setEdits({...edits,[i]:value})
          const context=kind==='衔接'?pages.slice(num-2,num):kind==='开头'?pages.slice(0,2):
            pages.filter(p=>p.num===1||p.num>pages.length-3)
          return <div className="story-check" key={label}>
            <strong>{label} · {reason}</strong>
            {context.map(p=><p key={p.num}><span className="hint">第 {p.num} 页　</span>{p.text.trim()}</p>)}
            {addition&&<p className="hint">建议补句　{addition}
              {!edits[i]&&<Button type="link" size="small" disabled={busy} onClick={()=>edit(addition)}>填入建议</Button>}</p>}
            <Input.TextArea aria-label={label+'补句'} placeholder={kind==='结尾'?'补在全篇结尾（选填）':'补在第 '+num+' 页开头（选填）'}
              autoSize={{minRows:1,maxRows:4}} value={edits[i]??''} disabled={busy} onChange={e=>edit(e.target.value)}/>
          </div>
        })}
      </div>
      {story.length>6000&&<Alert showIcon type="error" title="补充后超过单册 6000 字，请按章节分册。"/>}
      <Space wrap>
        <Button size="small" type="primary" disabled={busy} onClick={keep}>{book.original?'已读过，保留共读稿':'已读过，保留原文'}</Button>
        {count>0&&<Button size="small" disabled={busy||!selected.length||story.length>6000} onClick={()=>apply(story)}>将补句加入原文</Button>}
      </Space>
    </>}/>
}
