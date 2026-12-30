import {Tag,Tooltip} from 'antd'
import {profiles,type BookFormat} from '../../../shared/bookFormat'
import {shelfPurpose} from './artPreferences'

export function PurposeTag({format,size}:{format?:BookFormat;size?:string}){
  const tag=shelfPurpose(size,format)
  return <Tooltip title={tag.title}><Tag variant="filled" color={tag.kind&&profiles[tag.kind].color}>{tag.label}</Tag></Tooltip>
}
