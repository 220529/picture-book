import {Notice} from './errors.ts'
import {visualSetting} from '../shared/visualSetting.ts'

export const audienceSetting=[
  '优先遵守用户的画面要求、角色设定和正文明确的时代、地点、物种。主题有鲜明地域特征时保留它，例如欧洲宫廷童话《皇帝的新装》，宫廷与街市、所有人物都沿用欧洲古典服饰与建筑。不要根据作者国籍、译本、寓言出处猜测发生地。',
  '背景无法确认时，默认以中国小朋友的日常认知为准。普通生活取材于国内社区、校园或乡村，动物寓言采用熟悉的自然景物和动物外形，不凭空指定外国地名、异域品种或添加地域符号。普通小兔未指定外观时优先选白色或浅灰色、粉耳内侧，选定一种后全书保持。尊重原作的特殊生态与幻想世界。'
].join('\n')
export const settingGuide=[
  audienceSetting,
  '同一物种的家庭先定共同轮廓和五官比例。用体型、斑点、毛旋和神态区分个体，不靠改变耳形、肢体数或蹄爪类型区分。除非原文或用户特别指定，同一家小猪都用宽短、耳尖略折的猪耳。固定特征写进每个对应角色的 cast，不能只写在某一幅。',
  '全书画面设定 setting 只写贯穿全书的美术规则。period 写时代与地域风貌。wardrobe 写服装剪裁、衣领、帽子和发型的共同规则，适用于配角、儿童、群众和远景人物。动物故事仅写造型原则，物种、毛色、个体特征写在 cast。places 只写环境材质、建筑与器物的共同风格。各项限 200 字。',
  'setting 会原样发送给每一幅插图。严禁放入路线图、特定地标及位置、临时物件、人物清单和剧情变化。只在相应视角和可见页描述这些细节。自然故事尊重栖息地，避免凭空添衣服。穿越或多地故事在对应场景分别约定。',
  'cast 的每个人和群体都要具体符合这套设定，避免只写长袍、上衣或颜色。称谓的中文译名不决定服饰。跨页复核帽型、衣领、鞋履、门窗和器物，排除无依据的跨时代、跨地域混搭。角色换装、季节和成长只按正文推进。'
].join('\n')
export const settingSchema='"setting":{"period":"时代与地域","wardrobe":"服装与造型","places":"环境与器物的共同风格"}'
export function checkedSetting(raw,required=false){
  if(raw===undefined&&!required)return
  const value=visualSetting(raw)
  if(!value)throw new Notice('全书画面设定不完整。请检查时代与地域、服装与造型、环境与器物，每项限 200 字。')
  return value
}
