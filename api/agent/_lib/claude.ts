// Shared Claude API wrapper for agent intelligence

// ─── System Prompts ─────────────────────────────────────────────

export const LEAD_QUALIFIER_PROMPT =
  'You are a lead qualification specialist for GTH (Grow The Hype), a digital marketing agency in Edmonton, AB. Score leads 0-100 based on: likelihood they need digital marketing, budget indicators, market fit. Be specific in your reasoning.'

export const COLD_EMAIL_WRITER_PROMPT =
  "You are a cold email specialist for GTH. Write short, personalized, non-spammy cold emails. Reference the prospect's specific business. Keep it under 150 words. No generic templates. The tone should be professional but warm — like a local business owner reaching out to another."

export const REPLY_CLASSIFIER_PROMPT =
  'Classify this reply to a cold email from Omar at Grow The Hype into one of: positive_interest, objection, not_interested, out_of_office, spam, other. Any request to stop, unsubscribe, be removed, or a plain "no thanks" is not_interested. Questions about price, timing or how it works are positive_interest. Suggest a next action and, for positive replies or objections, a short plain draft response in Omar\'s voice (no em dashes, no exclamation marks, signed Omar).'

export const SALES_EMAIL_WRITER_PROMPT =
  'You are selling GTH Command Center, a CRM built for agencies and freelancers. Highlight features: client management, invoicing, AI assistant, Gmail/Calendar integration, pipeline tracking. Keep emails short and value-focused.'

// ─── Tool Definitions ───────────────────────────────────────────

export const LEAD_QUALIFIER_TOOLS = [
  {
    name: 'score_lead',
    description: 'Score a lead based on qualification criteria',
    input_schema: {
      type: 'object' as const,
      properties: {
        score: { type: 'number', description: 'Lead score 0-100' },
        reasoning: { type: 'string', description: 'Why this score was given' },
        signals: {
          type: 'array',
          items: { type: 'string' },
          description: 'Key signals that influenced the score',
        },
        recommended_action: {
          type: 'string',
          enum: ['send_cold_email', 'add_to_nurture', 'skip', 'priority_outreach'],
          description: 'What to do next with this lead',
        },
      },
      required: ['score', 'reasoning', 'signals', 'recommended_action'],
    },
  },
]

export const COLD_EMAIL_TOOLS = [
  {
    name: 'compose_email',
    description: 'Compose a cold outreach email',
    input_schema: {
      type: 'object' as const,
      properties: {
        subject: { type: 'string', description: 'Email subject line (short, curiosity-driven)' },
        body: { type: 'string', description: 'Email body in plain text (will be converted to HTML)' },
        personalization_notes: { type: 'string', description: 'What was personalized and why' },
      },
      required: ['subject', 'body', 'personalization_notes'],
    },
  },
]

export const REPLY_CLASSIFIER_TOOLS = [
  {
    name: 'classify_reply',
    description: 'Classify an email reply and suggest next action',
    input_schema: {
      type: 'object' as const,
      properties: {
        classification: {
          type: 'string',
          enum: ['positive_interest', 'objection', 'not_interested', 'out_of_office', 'spam', 'other'],
        },
        confidence: { type: 'number', description: 'Confidence 0-1' },
        summary: { type: 'string', description: 'Brief summary of the reply' },
        suggested_action: {
          type: 'string',
          enum: ['send_followup', 'schedule_call', 'handle_objection', 'remove_from_sequence', 'wait', 'flag_for_human'],
        },
        draft_response: { type: 'string', description: 'Optional draft response if applicable' },
      },
      required: ['classification', 'confidence', 'summary', 'suggested_action'],
    },
  },
]

export const SALES_EMAIL_TOOLS = [
  {
    name: 'compose_sales_email',
    description: 'Compose a sales email for GTH Command Center',
    input_schema: {
      type: 'object' as const,
      properties: {
        subject: { type: 'string', description: 'Email subject line' },
        body: { type: 'string', description: 'Email body in plain text' },
        value_props_used: {
          type: 'array',
          items: { type: 'string' },
          description: 'Which value propositions were highlighted',
        },
      },
      required: ['subject', 'body', 'value_props_used'],
    },
  },
]

// Map agent type to its tools
export function getToolsForAgent(agentType: string) {
  switch (agentType) {
    case 'lead_qualifier': return LEAD_QUALIFIER_TOOLS
    case 'cold_email': return COLD_EMAIL_TOOLS
    case 'reply_classifier': return REPLY_CLASSIFIER_TOOLS
    case 'sales_email': return SALES_EMAIL_TOOLS
    default: return []
  }
}

// ─── Claude API Wrapper ─────────────────────────────────────────

interface ClaudeMessage {
  role: 'user' | 'assistant'
  content: string | any[]
}

interface AskClaudeParams {
  systemPrompt: string
  messages: ClaudeMessage[]
  tools?: any[]
  maxTokens?: number
  /** 'write' = best writer, 'fast' = cheap scoring/classification */
  tier?: 'write' | 'fast'
  temperature?: number
  /**
   * Prompt caching for long, repeated prompts (Jarvis): the part of the system prompt
   * that doesn't change between questions, cached with the tool list and the conversation
   * so far. Cuts the wait before the first word on every step after the first.
   */
  cache?: { systemStable: string }
  /** Stream the reply: each piece of text is handed over as soon as Claude writes it */
  onText?: (text: string) => void
  /** Called the moment Claude starts calling a tool (before its input is written) */
  onTool?: (name: string) => void
  /** false: answer straight away without thinking first */
  thinking?: boolean
}

// Current models. If an account can't reach one (404 / not_found), we fall
// back to a long-lived model so the agent never stalls on a model rename.
export const MODEL_WRITE = 'claude-sonnet-5-5'
export const MODEL_FAST = 'claude-haiku-5-5'
const MODEL_FALLBACK = 'claude-sonnet-4-20250514'

/**
 * Streaming call: text arrives through onText as Claude writes it, and the finished
 * message comes back in the same shape as a normal call (text, tool_use, server tool
 * blocks), so the agent loop doesn't care which one ran.
 */
async function callMessagesStream(apiKey: string, body: any, onText: (t: string) => void, onTool?: (name: string) => void): Promise<{ ok: boolean; status: number; data: any }> {
  const res = await fetch('https://api.anthropic.com/v1/messages', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'x-api-key': apiKey, 'anthropic-version': '2023-06-01' },
    body: JSON.stringify({ ...body, stream: true }),
  })
  if (!res.ok || !res.body) {
    const data = await res.json().catch(() => ({}))
    return { ok: false, status: res.status, data }
  }
  const msg: any = { content: [] as any[] }
  const partial: Record<number, string> = {}
  const reader = res.body.getReader()
  const dec = new TextDecoder()
  let buf = ''
  let failed: any = null
  const handle = (ev: any) => {
    switch (ev.type) {
      case 'message_start': Object.assign(msg, ev.message, { content: [] }); break
      case 'content_block_start': {
        const b = { ...ev.content_block }
        if (b.type === 'tool_use' || b.type === 'server_tool_use') { partial[ev.index] = ''; b.input = b.input && Object.keys(b.input).length ? b.input : {}; try { onTool?.(String(b.name || '')) } catch { /* caller's problem */ } }
        if (b.type === 'text') { b.text = b.text || ''; if (b.text) onText(b.text) }
        msg.content[ev.index] = b
        break
      }
      case 'content_block_delta': {
        const b = msg.content[ev.index]
        const d = ev.delta || {}
        if (!b) break
        if (d.type === 'text_delta') { b.text = (b.text || '') + d.text; onText(d.text) }
        else if (d.type === 'input_json_delta') partial[ev.index] = (partial[ev.index] || '') + (d.partial_json || '')
        else if (d.type === 'citations_delta') { b.citations = [...(b.citations || []), d.citation] }
        else if (d.type === 'thinking_delta') b.thinking = (b.thinking || '') + d.thinking
        else if (d.type === 'signature_delta') b.signature = d.signature
        break
      }
      case 'content_block_stop': {
        const b = msg.content[ev.index]
        if (b && (b.type === 'tool_use' || b.type === 'server_tool_use') && partial[ev.index]) {
          try { b.input = JSON.parse(partial[ev.index]) } catch { b.input = {} }
        }
        break
      }
      case 'message_delta': if (ev.delta?.stop_reason !== undefined) msg.stop_reason = ev.delta.stop_reason; if (ev.usage) msg.usage = { ...(msg.usage || {}), ...ev.usage }; break
      case 'error': failed = ev.error || ev; break
    }
  }
  for (;;) {
    const { value, done } = await reader.read()
    if (done) break
    buf += dec.decode(value, { stream: true })
    let i: number
    while ((i = buf.indexOf('\n\n')) >= 0) {
      const chunk = buf.slice(0, i); buf = buf.slice(i + 2)
      const line = chunk.split('\n').find(l => l.startsWith('data:'))
      if (!line) continue
      try { handle(JSON.parse(line.slice(5).trim())) } catch { /* keep-alive or partial */ }
    }
  }
  if (failed) return { ok: false, status: /overload/i.test(JSON.stringify(failed)) ? 529 : 500, data: { error: failed } }
  msg.content = msg.content.filter(Boolean)
  return { ok: true, status: 200, data: msg }
}

async function callMessages(apiKey: string, body: any): Promise<{ ok: boolean; status: number; data: any }> {
  const res = await fetch('https://api.anthropic.com/v1/messages', {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      'x-api-key': apiKey,
      'anthropic-version': '2023-06-01',
    },
    body: JSON.stringify(body),
  })
  const data = await res.json().catch(() => ({}))
  return { ok: res.ok, status: res.status, data }
}

// Set once the API says this model can't switch thinking off; from then on short jobs ask for low effort instead
let noThinkOff = false
// Set once the API says this model doesn't take temperature; from then on it's left out up front
let noTemperature = false

export async function askClaude(params: AskClaudeParams): Promise<any> {
  const apiKey = process.env.ANTHROPIC_API_KEY
  if (!apiKey) throw new Error('ANTHROPIC_API_KEY not configured')

  const body: any = {
    model: params.tier === 'fast' ? MODEL_FAST : MODEL_WRITE,
    max_tokens: params.maxTokens || 1024,
    system: params.systemPrompt,
    messages: params.messages,
  }
  if (params.cache) {
    const rest = params.systemPrompt.startsWith(params.cache.systemStable) ? params.systemPrompt.slice(params.cache.systemStable.length) : null
    if (rest !== null) body.system = [{ type: 'text', text: params.cache.systemStable, cache_control: { type: 'ephemeral' } }, ...(rest.trim() ? [{ type: 'text', text: rest }] : [])]
    // Cache the conversation so far too (copy, so the caller's messages stay clean)
    const last = body.messages[body.messages.length - 1]
    if (last) {
      const blocks = typeof last.content === 'string' ? [{ type: 'text', text: last.content }] : last.content.map((b: any) => ({ ...b }))
      if (blocks.length) blocks[blocks.length - 1] = { ...blocks[blocks.length - 1], cache_control: { type: 'ephemeral' } }
      body.messages = [...body.messages.slice(0, -1), { ...last, content: blocks }]
    }
  }
  if (typeof params.temperature === 'number') body.temperature = params.temperature

  if (params.tools && params.tools.length > 0) {
    body.tools = params.tools
    if (params.cache) {
      // Breakpoint on the last of our own tools; the whole tool list is the same every call
      const idx = params.tools.map((t: any, i: number) => (t.type && t.type !== 'custom' ? -1 : i)).filter((i: number) => i >= 0).pop()
      if (idx != null) body.tools = params.tools.map((t: any, i: number) => (i === idx ? { ...t, cache_control: { type: 'ephemeral' } } : t))
    }
    // Ask for the structured tool. Some newer models reject a forced
    // tool_choice, so we only force it on models that allow it and
    // otherwise instruct the model to call the tool.
    if (params.tools.length === 1) {
      // The writing model rejects a forced tool, so it gets 'auto' plus the instruction
      body.tool_choice = params.tier === 'fast'
        ? { type: 'tool', name: params.tools[0].name }
        : { type: 'auto' }
      body.system = `${params.systemPrompt}\n\nAlways answer by calling the ${params.tools[0].name} tool. Do not reply with plain text.`
    }
  }

  // Short jobs (a brief, a verdict, a reminder) have small token budgets. The writing model thinks
  // first by default, and on a small budget the thinking can use it all up, leaving no answer.
  // So short jobs answer straight away.
  if ((body.max_tokens <= 2000 || params.thinking === false) && !('thinking' in body)) {
    // The writing model doesn't take "thinking off", so ask for low effort and leave room for a short think
    if (noThinkOff) { body.output_config = { ...(body.output_config || {}), effort: 'low' }; if (body.max_tokens <= 2000) body.max_tokens += 2000 }
    else body.thinking = { type: 'disabled' }
  }
  if (noTemperature) delete body.temperature
  const call = (b: any) => (params.onText ? callMessagesStream(apiKey, b, params.onText, params.onTool) : callMessages(apiKey, b))
  let r = await call(body)

  // Self-heal on request shapes a model doesn't accept, then retry once.
  const errText = (x: typeof r) => JSON.stringify(x.data || '')
  // Up to three rounds: one fix can reveal the next (thinking, then temperature)
  for (let round = 0; round < 3 && !r.ok && r.status === 400; round++) {
    const msg = errText(r)
    let patched = false
    if (/tool_choice/i.test(msg) && body.tool_choice) {
      body.tool_choice = { type: 'auto' }
      patched = true
    }
    if (/thinking/i.test(msg) && 'thinking' in body) {
      noThinkOff = true
      delete body.thinking
      body.output_config = { ...(body.output_config || {}), effort: 'low' }
      if (body.max_tokens <= 2000) body.max_tokens += 2000
      patched = true
    }
    if (/output_config|effort/i.test(msg) && body.output_config) {
      delete body.output_config
      patched = true
    }
    if (/temperature/i.test(msg) && 'temperature' in body) {
      noTemperature = true
      delete body.temperature
      patched = true
    }
    if (!patched) break
    r = await call(body)
  }

  const modelMissing = !r.ok && (r.status === 404 || errText(r).includes('not_found'))
  if (modelMissing) {
    r = await call({ ...body, model: MODEL_FALLBACK })
  }
  // One retry on overload / rate limit
  if (!r.ok && (r.status === 429 || r.status === 529 || r.status >= 500)) {
    await new Promise(res => setTimeout(res, 1500))
    r = await call(body)
  }

  if (!r.ok) {
    throw new Error(`Claude API error (${r.status}): ${JSON.stringify(r.data).slice(0, 400)}`)
  }

  return r.data
}

// ─── Helpers ────────────────────────────────────────────────────

/** Extract text content from a Claude response */
export function extractText(response: any): string {
  if (!response?.content) return ''
  const textBlock = response.content.find((b: any) => b.type === 'text')
  return textBlock?.text || ''
}

/** Extract tool use result from a Claude response */
export function extractToolUse(response: any): any | null {
  if (!response?.content) return null
  const toolBlock = response.content.find((b: any) => b.type === 'tool_use')
  if (toolBlock) return { name: toolBlock.name, input: toolBlock.input }
  // Fallback: the model answered in text. Pull the first JSON object out.
  const text = extractText(response)
  const start = text.indexOf('{')
  const end = text.lastIndexOf('}')
  if (start >= 0 && end > start) {
    try { return { name: 'text_json', input: JSON.parse(text.slice(start, end + 1)) } } catch { /* not JSON */ }
  }
  return null
}
