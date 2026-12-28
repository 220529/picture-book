// 仅在内存中生成等比例缩略图，原件保存在本机。缩小后铺白底，避免透明像素变黑。
export async function thumbnail(src:string,edge=1600){
  const image=new Image()
  image.src=src
  await image.decode()
  const canvas=document.createElement('canvas')
  const scale=Math.min(1,edge/Math.max(image.naturalWidth,image.naturalHeight))
  canvas.width=Math.max(1,Math.round(image.naturalWidth*scale))
  canvas.height=Math.max(1,Math.round(image.naturalHeight*scale))
  const context=canvas.getContext('2d')
  if(!context)throw Error('无法缩小插画，请检查图片。')
  context.fillStyle='#fff'
  context.fillRect(0,0,canvas.width,canvas.height)
  context.drawImage(image,0,0,canvas.width,canvas.height)
  const output=canvas.toDataURL('image/jpeg',.88)
  if(!output.startsWith('data:image/jpeg;base64,')||output.length>5592408)throw Error('缩略图生成失败或超过 4 MB。')
  return output
}
