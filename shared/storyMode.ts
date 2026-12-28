// 讲述方式与网页来源分开记录，无法判断时不推断原著或作者。
export const storyModes={
  retell:'AI 讲述',
  create:'AI 创作',
  revise:'AI 改写'
} as const
export type StoryMode=keyof typeof storyModes

export function isStoryMode(value:unknown):value is StoryMode{
  return typeof value==='string'&&Object.hasOwn(storyModes,value)
}
