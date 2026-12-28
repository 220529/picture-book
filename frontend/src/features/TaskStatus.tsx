import type {DesignTask,Job,ManuscriptTask} from '../api'
import {ElapsedTime} from '../shared/ElapsedTime'
import {drawingStatus} from '../shared/options'
import {taskLabel} from './bookTasks'

export function ManuscriptStatus({task}:{task:ManuscriptTask}){
  return <>{taskLabel(task)}{task.state==='running'&&<> · 已用 <ElapsedTime started={task.started??task.created}/></>}</>
}

export function DesignStatus({task}:{task:DesignTask}){
  return <>{task.retrying?'设计内容较长，正在自动重试':'正在设计新版插画'} · 已用 <ElapsedTime started={task.started}/></>
}

export function DrawingStatus({job}:{job:Job}){
  return <>{drawingStatus(job)}{job.started!=null&&<> · 已用 <ElapsedTime started={job.started}/></>}</>
}
