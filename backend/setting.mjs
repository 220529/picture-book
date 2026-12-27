import {Notice} from './errors.ts'
import {visualSetting} from '../shared/visualSetting.ts'

export const settingGuide=[
  '先统一全书画面设定 setting，独立于插画技法。优先尊重用户明确的地点、年代、角色和改编要求，再根据故事背景选择一个自洽的世界。未指定时也要选定具体的视觉依据，不能只写“童话风”或“保持一致”。',
  'period 写地域文化、年代和技术水平。wardrobe 用可画的细节统一各阶层服装的剪裁、衣领、帽子、鞋和发型，包括配角、儿童、群众和远景人物。places 统一室内外建筑、街道、器物和交通。各项用一两句话，不列角色名字或剧情。自然故事按真实物种、栖息地和季节写，避免凭空添衣服。穿越或多地故事按原文明示的场景分别约定。',
  'cast 的每个人和群体都要具体符合这套设定，避免只写长袍、上衣或颜色。称谓的中文译名不决定服饰。跨页复核帽型、衣领、鞋履、门窗和器物，排除无依据的跨时代、跨地域混搭。角色换装、季节和成长只按正文推进。'
].join('\n')
export const settingSchema='"setting":{"period":"时代与地域","wardrobe":"服装与造型","places":"建筑与器物"}'
export function checkedSetting(raw,required=false){
  if(raw===undefined&&!required)return
  const value=visualSetting(raw)
  if(!value)throw new Notice('全书画面设定不完整。请检查时代与地域、服装与造型、建筑与器物，每项限 200 字。')
  return value
}
