import {Button,Popover,Tooltip,Typography} from 'antd'
import {GlobalOutlined} from '@ant-design/icons'
import type {StorySource} from '../api'

export function StorySources({sources,searched}:{sources?:StorySource[];searched?:boolean}){
  if(!sources?.length&&searched===undefined)return null
  if(!sources?.length)return <div className="story-sources">
    <Typography.Text type="secondary"><Tooltip title={searched?'服务没有返回可查看的网页链接。':'这次回复没有可核对的网页搜索记录。'}>{searched?'已搜索，未返回来源':'未联网核对'}</Tooltip></Typography.Text>
  </div>
  return <div className="story-sources">
    <Popover trigger="click" title="搜索返回的网页，仅供参考" content={
      <ol className="story-source-list">{sources.map(({url,title})=>{
        const address=new URL(url)
        return <li key={url}><Typography.Link href={url} target="_blank" rel="noreferrer">
          {title&&title!==address.hostname&&<span>{title}</span>}
          {address.host+address.pathname+address.search+address.hash}
        </Typography.Link></li>
      })}</ol>}>
      <Button type="link" size="small" icon={<GlobalOutlined/>}>参考网页（{sources.length}）</Button>
    </Popover>
  </div>
}
