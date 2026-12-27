import {Button,Popover,Typography} from 'antd'
import {GlobalOutlined} from '@ant-design/icons'
import type {StorySource} from '../api'

export function StorySources({sources,searched}:{sources?:StorySource[];searched?:boolean}){
  if(!sources?.length&&searched===undefined)return null
  if(!sources?.length)return <div className="story-sources">
    <Typography.Text type="secondary">{searched?'已联网搜索，未返回可核对来源':'本次未使用网页来源'}</Typography.Text>
  </div>
  return <div className="story-sources">
    <Popover trigger="click" title="本次搜索返回的网页" content={
      <ol className="story-source-list">{sources.map(({url,title})=>{
        const address=new URL(url)
        return <li key={url}><Typography.Link href={url} target="_blank" rel="noreferrer">
          {title&&title!==address.hostname&&<span>{title}</span>}
          {address.host+address.pathname+address.search+address.hash}
        </Typography.Link></li>
      })}</ol>}>
      <Button type="link" size="small" icon={<GlobalOutlined/>}>联网参考（{sources.length}）</Button>
    </Popover>
  </div>
}
