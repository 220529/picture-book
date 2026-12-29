import {defaultAudience,writingGuide} from '../story.mjs'
import {storyLength} from '../../shared/storyLength.ts'

export function lookupGuide(search:boolean){
  return [
    '用户只给书名、故事名或请求找故事时，优先查找已有作品。先确认作品和版本，再用自己的话讲完整故事。只有明确要求原创时，才围绕题目编新故事。',
    search?'按书名找故事、查版本或核对原文时，优先联网查找可靠来源。核对主线、转折与结局，指定版本只查该版。原创、已有稿件和闲聊通常无需搜索。实际网页来源由应用单独展示。':
      '本次无法搜索网页。熟悉的故事可以凭已有知识讲述，不声称已联网核实。',
    '同名作品无法区分、找不到对应故事、指定版本无法确认或要求逐字原文但无法核实时，返回 chat，简短说明情况，请用户补充作者、版本、情节或提供原文。不虚构情节、书目或来源。'
  ].join('\n')
}

// 只给识别出的书名补充取舍依据。其他经典和原创故事共用通用规则。
const classics=new Map([
  ['三只小猪','开头用“猪妈妈有三个孩子”，再介绍猪大哥、猪二哥和猪小弟。三兄弟各自盖房。狼先后吹倒草房和木房，两个哥哥逃进弟弟的砖房。砖房挡住狼，三兄弟合力赶走狼。围绕三座房子推进，省去另约出门斗智的支线。'],
  ['龟兔赛跑','从嘲笑到约定比赛，兔子领先后睡着，乌龟坚持前进并反超，兔子醒来追赶未及，乌龟获胜。赛道、终点和裁判的位置前后呼应。先让乌龟越过终点线，再宣布结果。单线寓言宜短。'],
  ['灰姑娘','保留受冷落、获得帮助、参加舞会、午夜离场、遗落舞鞋、试鞋相认和结局。精简重复赴宴和服饰清单。'],
  ['丑小鸭','受排斥后离家，历经孤独和寒冬，春天从倒影中认出自己是天鹅。挑选有转折的遭遇。'],
  ['海的女儿','保留小人鱼的愿望、救王子、失去声音换来双腿、王子另娶、她不忍伤害王子、化作泡沫后成为空气的女儿。讲清选择和代价。']
])

// 从书名或明确的讲述请求中提取示例，避免把“灰姑娘的猫”等新题目当成经典。
export function classicTitle(request:string){
  const quoted=request.match(/《([^》]+)》/u)?.[1]
  if(quoted)return classics.has(quoted)?quoted:undefined
  for(const part of request.split(/[，,。！!\n]/u)){
    const subject=part.trim().replace(/(?:的故事|儿童绘本版|绘本版|儿童版)$/u,'')
    for(const title of classics.keys()){
      if(subject===title)return title
      if(subject.endsWith(title)&&/故事名是|书名是|想听|讲|写|编|找|搜|查/u.test(subject.slice(0,-title.length)))return title
    }
  }
}

// 用户当轮指明听众年龄时，只覆盖本次新作，避免把角色的年龄当成共读年龄。
function requestedAudience(request:string,selected:number){
  const age=request.match(/(?:给|适合|面向|写给|读者(?:是|为)?|共读年龄(?:是|为)?)\s*([0-6零一二两三四五六])\s*岁(?:的)?(?:宝宝|小孩|孩子|儿童|小朋友|共读|听|读|讲|幼儿|[，。！,]|$)/u)?.[1]
  if(!age)return selected
  const years=Number.isNaN(Number(age))?'零一二三四五六'.indexOf(age.replace('两','二')):Number(age)
  return years<3?0:years===3?1:years<6?2:3
}

// 明确指定版本时连默认情节提示也不发送，避免两个结局同时进入模型上下文。
const specifiedVersion=/原著|原作|原文|原版|完整版|全文|全本|传统版|版本|译本|格林|安徒生|佩罗|雅各布斯|[\p{L}\d]版/u
const specifiedLength=/[\d零一二两三四五六七八九十百千万半]+\s*(?:个?字|分钟|分半|秒|小时)|字数|篇幅|长篇|短篇|超短|不限长度/u

export function storyBrief(request:string,selected=defaultAudience,preferences:string[]=[]){
  const age=requestedAudience(request,selected)
  const requirements=[request,...preferences].join('\n')
  const version=specifiedVersion.test(requirements.replace(/(?:儿童绘本|儿童|绘本)版/gu,''))
  const title=classicTitle(request)
  const focus=title&&!version&&!/原创|续写|新编|改写|改编/u.test(request)&&classics.get(title)
  return [
    writingGuide(age),
    '以下默认规则仅适用于新故事。先分清原创、经典改编和指定版本，用户提供的正文、指定情节和要求优先。',
    version?'按指定版本核对人物、事件及结局，忠于原版，不能套用其他版本的情节。':
      '只给经典故事名时，优先选国内家庭熟悉、适合当前共读年龄的儿童绘本改编版。先比较版本，再选定一条主线。检索到的早期长版只作核对，不拼接不同版本。独立续篇仅在用户明确要求完整版时纳入。',
    focus?'未另指定情节时，按这条儿童绘本主线来讲。'+focus:'',
    version||specifiedLength.test(requirements)?'遵循指定篇幅、时长或版本，不预设总字数和页数。':
      '新故事正文通常写 '+storyLength(age).range+'（只计文字和数字）。单线故事靠近下限，多次尝试或转折靠近上限，复杂故事为讲清因果可稍长。不要为了凑字数增加事件。',
    version?'交稿前对照指定版本核实顺序与结局。要求完整版时保留该版本的全部情节，不能为了适龄删去支线。':
      '交稿前按文字和数字估算正文长度，过长先删支线、重复描写和无关对话，保留有节奏的重复和关键因果，不截断结尾。'
  ].filter(Boolean).join('\n')
}
