import {useState} from 'react'
import {Alert,Button,Input,Space} from 'antd'
import type {Preview} from '../api'
import {addPassages} from '../../../shared/storyReview'

type Props={book:Preview;busy:boolean;apply:(story:string)=>void;keep:()=>void}

export function StoryReview({book,busy,apply,keep}:Props){
  const {pages,storyNotes=[]}=book
  const [edits,setEdits]=useState<Record<number,string>>({})
  const selected=storyNotes.map((note,i)=>({...note,addition:edits[i]})).filter(e=>e.addition?.trim())
  const story=addPassages(pages,selected)
  const count=storyNotes.length
  return <Alert showIcon type="warning" title={count?'故事有 '+count+' 处值得再读一遍':'这份分镜还没有检查故事'}
    description={<>
      <p>原文未改动。请连读相关页面，确认人物怎么出场、事情最后怎么样了。需要修改时，只填想补的句子，再重新分镜。</p>
      <div className="story-checks">
        {storyNotes.map(({num,kind,reason,addition},i)=>{
          const label=kind==='衔接'?'第 '+(num-1)+' → '+num+' 页':kind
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
      {story.length>6000&&<p className="error">补充后超过单册 6000 字，请按章节分册。</p>}
      <Space wrap>
        <Button size="small" type="primary" disabled={busy} onClick={keep}>已读过，保留原文</Button>
        {count>0&&<Button size="small" disabled={busy||!selected.length||story.length>6000} onClick={()=>apply(story)}>将补句加入原文</Button>}
      </Space>
    </>}/>
}
