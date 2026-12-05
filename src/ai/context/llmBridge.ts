import type { LlmController } from '../llm'
import type { Message, Role } from './types'

export interface LlmBridge {
  generate(
    messages: Array<{ role: Role; content: string }>,
    opts?: {
      maxNewTokens?: number
      stream?: boolean
      cacheEpoch?: number
      onToken?: (partial: string) => void
    },
  ): Promise<{ text: string; aborted: boolean }>
  summarize(messages: Message[], prompt: string): Promise<string>
  extractFacts(messages: Message[], prompt: string): Promise<string>
  countTokens(text: string): number
}

export class WorkerLlmBridge implements LlmBridge {
  private readonly controller: LlmController

  constructor(controller: LlmController) {
    this.controller = controller
  }

  async generate(
    messages: Array<{ role: Role; content: string }>,
    opts?: {
      maxNewTokens?: number
      stream?: boolean
      cacheEpoch?: number
      onToken?: (partial: string) => void
    },
  ): Promise<{ text: string; aborted: boolean }> {
    return this.controller.generate(messages, opts)
  }

  async summarize(_messages: Message[], prompt: string): Promise<string> {
    return this.controller.summarize(prompt)
  }

  async extractFacts(_messages: Message[], prompt: string): Promise<string> {
    return this.controller.extractFacts(prompt)
  }

  countTokens(text: string): number {
    return this.controller.countTokensSync(text)
  }
}
