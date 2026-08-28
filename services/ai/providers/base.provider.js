// Abstract AI provider. All providers must extend this.
export class BaseAIProvider {
  get name() { return 'base' }
  get defaultModel() { return null }
  supportsJsonMode() { return true }
  supportsStreaming() { return false }

  /**
   * Generate a chat completion.
   * @param {{ messages: Array<{role:string,content:string}>, model?:string, temperature?:number, responseFormat?:'text'|'json' }} params
   * @returns {Promise<string>} raw string content
   */
  async generate(_params) { throw new Error(`${this.name}.generate not implemented`) }

  async generateJSON(params) {
    const raw = await this.generate({ ...params, responseFormat: 'json' })
    try { return JSON.parse(raw) } catch (e) {
      // Try to extract JSON block
      const m = raw.match(/\{[\s\S]*\}/); if (m) return JSON.parse(m[0])
      throw new Error(`${this.name} returned non-JSON: ${raw.slice(0, 120)}`)
    }
  }
}
