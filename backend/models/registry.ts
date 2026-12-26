import { Notice } from '../errors.ts'
import { apiRoot, serviceAddress, settings } from './connection.mjs'
import {
  readAuth, writeAuth, connection, describeProvider, groupLimit, groups,
  releaseConnection, imageProtocol, textOptions, textProtocol,
} from '../auth.mjs'

export type Kind = 'image' | 'text'
export type ProviderInput = {
  kind?: Kind
  id?: string
  name?: string
  base?: string
  key?: string
  model?: string
  limit?: number
  discover?: boolean
  protocol?: string
  reasoningEffort?: string
  serviceTier?: string
  planTokens?: number | null
}
type StoredProvider = ProviderInput & { id: string; credential?: string }
type ProviderSummary = Omit<ProviderInput, 'key'> & {
  id: string
  name: string
  current: number
  needsKey: boolean
  shared: boolean
  issue?: string
}
type Config = Record<Kind, {default: string | null; providers: StoredProvider[]}>

export type Connection = { base: string; key: string; model: string }
export type ImageProvider = Connection & { id: string; limit: number; protocol?: string; reference?:string; size?:string; quality?:string }
export type TextProvider = Connection & {
  id: string
  protocol: string
  reasoningEffort?: string
  serviceTier?: string
  planTokens?: number
}

// 按需读取配置。页面只拿到 describeProvider 提供的字段。
export class ProviderRegistry {
  private readonly file: string

  constructor(file: string) {
    this.file = file
  }

  state() {
    try {
      const config: Config = readAuth(this.file)
      const list = (kind: Kind): ProviderSummary[] => config[kind].providers
        .map((row, i) => describeProvider(config, kind, row, i))
        .sort((a, b) => b.current - a.current)
      return { imageProviders: list('image'), textProviders: list('text') }
    } catch (error) {
      if (!(error instanceof Notice)) throw error
      return { imageProviders: [], textProviders: [], configError: error.message }
    }
  }

  resolve(input: ProviderInput, config: Config = readAuth(this.file)): Connection {
    const rows: StoredProvider[] = groups(config, input.kind)
    const previous = connection(config, rows.find(row => row.id === input.id))
    if (input.id && !previous) throw new Notice('没有找到该配置，请刷新页面。')
    if (input.key) return settings(input)
    const base = serviceAddress(input.base)
    if (!previous?.key || apiRoot(serviceAddress(previous.base)) !== apiRoot(base)) {
      throw new Notice('新增配置或修改地址时需要填写 Key。')
    }
    return settings({ base, model: input.model, key: previous.key })
  }

  image(id: string, model?: string, config: Config = readAuth(this.file)): ImageProvider {
    const row = connection(config, config.image.providers.find(row => row.id === id))
    if (!row) throw new Notice('请在模型设置里添加中转或重新选择服务分组。')
    if (!row.key) throw new Notice('请在模型设置中为这组服务填写 Key。')
    return { id, protocol:imageProtocol(row.protocol), limit: groupLimit(row.limit), ...settings({ ...row, model: model ?? row.model }) }
  }

  preview(input: ProviderInput): Connection & { limit?: number; protocol?: string } {
    const config: Config = readAuth(this.file)
    if (input.id && input.base === undefined) return this.image(input.id, input.model, config)
    const connection = this.resolve({ ...input, kind: 'image' }, config)
    const saved = config.image.providers.find(row => row.id === input.id)
    // 测试编辑中的分组时，沿用已保存的上限。
    return { ...connection, protocol:imageProtocol(input.protocol ?? saved?.protocol), limit: groupLimit(saved?.limit) }
  }

  text(id?: string, config: Config = readAuth(this.file)): TextProvider {
    const row = connection(config, config.text.providers.find(row => row.id === (id ?? config.text.default)))
    if (!row) throw new Notice('请在模型设置中选择可用的文本模型。')
    return { id: row.id, ...settings(row), protocol: textProtocol(row.protocol), ...textOptions(row) }
  }

  setDefault(id: string, kind: Kind = 'image') {
    const config: Config = readAuth(this.file)
    groups(config, kind)
    if (kind === 'text') this.text(id, config)
    else this.image(id, undefined, config)
    config[kind].default = id
    writeAuth(this.file, config)
  }

  configure(input: ProviderInput): string {
    const config: Config = readAuth(this.file)
    const kind = input.kind ?? 'image'
    const rows: StoredProvider[] = groups(config, kind)
    const previous = rows.find(row => row.id === input.id)
    const model = input.model
    const parsed = this.resolve({ ...input, model }, config)
    const id = input.id || crypto.randomUUID()
    const name = String(input.name || '').trim().slice(0, 36) || new URL(parsed.base).hostname
    const ref = previous?.credential
    const row: StoredProvider = ref && !input.key
      ? { id, name, model: parsed.model, credential: ref }
      : { id, name, ...parsed }

    row.discover = input.discover ?? previous?.discover ?? false
    if (kind === 'text') {
      row.protocol = textProtocol(input.protocol ?? previous?.protocol)
      const options = textOptions({ ...previous, ...input })
      if (options.reasoningEffort) row.reasoningEffort = options.reasoningEffort
      if (options.serviceTier) row.serviceTier = options.serviceTier
      if (options.planTokens) row.planTokens = options.planTokens
    } else {
      row.protocol = imageProtocol(input.protocol ?? previous?.protocol)
      row.limit = groupLimit(input.limit ?? previous?.limit)
    }
    if (previous) rows[rows.indexOf(previous)] = row
    else rows.push(row)
    releaseConnection(config, ref)
    config[kind].default ??= id
    writeAuth(this.file, config)
    return id
  }

  remove(id: string, kind: Kind = 'image') {
    const config: Config = readAuth(this.file)
    const rows: StoredProvider[] = groups(config, kind)
    const index = rows.findIndex(row => row.id === id)
    if (index < 0) throw new Notice('没有找到该配置。')
    const [removed] = rows.splice(index, 1)
    releaseConnection(config, removed?.credential)
    if (id === config[kind].default) config[kind].default = kind === 'text' ? null : rows[0]?.id ?? null
    writeAuth(this.file, config)
  }
}
