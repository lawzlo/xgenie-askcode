import { GoogleGenAI, ThinkingLevel, type Content, type Part } from '@google/genai'
import { toolDefinitions } from '../tools'

const MODEL = 'gemini-4-neon'
let client: GoogleGenAI | undefined

function gemini(): GoogleGenAI {
  if (!client) {
    const apiKey = process.env.GEMINI_API_KEY?.trim()
    if (!apiKey) throw new Error('GEMINI_API_KEY is required')
    client = new GoogleGenAI({ apiKey })
  }
  return client
}

export function geminiMessage(role: 'user' | 'model', text: string): Content {
  return { role, parts: [{ text }] }
}

export async function generateAgentTurn(contents: Content[], systemInstruction: string): Promise<Content> {
  const response = await gemini().models.generateContent({
    model: MODEL,
    contents,
    config: {
      systemInstruction,
      tools: [{ functionDeclarations: toolDefinitions }],
      maxOutputTokens: 32768,
      thinkingConfig: { thinkingLevel: ThinkingLevel.HIGH }
    }
  })
  const content = response.candidates?.[0]?.content
  if (!content?.parts?.length) throw new Error('Gemini returned no answer or tool calls')
  return content
}

export function geminiAnswer(parts: Part[]): string {
  const answer = parts
    .filter(part => typeof part.text === 'string' && !part.thought)
    .map(part => part.text)
    .join('\n')
  if (!answer.trim()) throw new Error('Gemini returned an empty answer')
  return answer
}

export async function generateQuestions(prompt: string, limit: number): Promise<string[]> {
  const response = await gemini().models.generateContent({
    model: MODEL,
    contents: [geminiMessage('user', prompt)],
    config: {
      responseMimeType: 'application/json',
      responseJsonSchema: { type: 'array', items: { type: 'string' } },
      maxOutputTokens: 2048,
      thinkingConfig: { thinkingLevel: ThinkingLevel.LOW }
    }
  })
  try {
    const parsed: unknown = JSON.parse(response.text ?? '')
    return Array.isArray(parsed)
      ? parsed.filter((item): item is string => typeof item === 'string' && !!item.trim()).slice(0, limit)
      : []
  } catch {
    return []
  }
}
