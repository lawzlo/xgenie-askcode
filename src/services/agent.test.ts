import assert from 'node:assert/strict'
import { mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test } from 'node:test'

test('AskCode resumes a signed Gemini tool turn and streams the converged answer', async (t) => {
  const workspacePath = await mkdtemp(join(tmpdir(), 'askcode-gemini-test-'))
  t.after(() => rm(workspacePath, { recursive: true, force: true }))
  await writeFile(join(workspacePath, 'example.txt'), 'The synthetic project uses a blue button.')

  process.env.GEMINI_API_KEY = 'test-gemini-key'
  process.env.SUPABASE_URL = 'https://database.example.test'
  process.env.SUPABASE_ANON_KEY = 'test-anon-key'
  process.env.SUPABASE_SERVICE_ROLE_KEY = 'test-service-key'

  const call = {
    functionCall: { id: 'call-example', name: 'read_file', args: { file_path: 'example.txt' } },
    thoughtSignature: 'dGVzdA=='
  }
  const generationRequests: Array<Record<string, unknown>> = []
  t.mock.method(globalThis, 'fetch', async (input: RequestInfo | URL, init?: RequestInit) => {
    const request = new Request(input, init)
    const url = new URL(request.url)
    if (url.hostname === 'generativelanguage.googleapis.com') {
      assert.match(url.pathname, /\/models\/gemini-4-neon:generateContent$/)
      generationRequests.push(await request.json())
      const parts = [
        [call],
        [{ text: 'internal reasoning', thought: true }, { text: 'It uses a blue button.' }],
        [{ text: '["What triggers the button?"]' }]
      ][generationRequests.length - 1]
      assert.ok(parts, 'Unexpected Gemini request')
      return Response.json({ candidates: [{ content: { role: 'model', parts } }] })
    }
    assert.equal(url.hostname, 'database.example.test')
    switch (url.pathname) {
      case '/rest/v1/teams':
        return Response.json({ owner_id: 'user-1' })
      case '/rest/v1/conversations':
        if (request.method === 'POST') return Response.json({ id: 'answer-1' })
        return Response.json([{
          id: 'answer-0',
          question: 'What is the project?',
          answer: 'A synthetic example.',
          created_at: '2026-01-01T00:00:00Z'
        }])
      case '/rest/v1/audit_logs':
        return new Response(null, { status: 201 })
      default:
        throw new Error(`Unexpected fixture request: ${url.pathname}`)
    }
  })

  const { askQuestionStream } = await import('./agent')
  const events = await Array.fromAsync(askQuestionStream({
    id: 'project-1',
    userId: 'user-1',
    teamId: 'team-1',
    name: 'Synthetic project',
    gitUrl: '',
    branch: 'main',
    workspacePath,
    lastSyncedAt: null,
    createdAt: new Date(0),
    syncStatus: 'ready'
  }, 'What color is its button?', { userId: 'user-1', userEmail: 'user@example.test', teamId: 'team-1' }))

  assert.deepEqual(events.map(event => event.type), ['status', 'status', 'step_complete', 'status', 'complete'])
  assert.deepEqual(events.at(-1), {
    type: 'complete',
    data: {
      id: 'answer-1',
      answer: 'It uses a blue button.',
      filesRead: ['example.txt'],
      conversationLength: 2,
      followUpSuggestions: ['What triggers the button?']
    }
  })
  assert.deepEqual(generationRequests[0].contents, [
    { role: 'user', parts: [{ text: 'What is the project?' }] },
    { role: 'model', parts: [{ text: 'A synthetic example.' }] },
    { role: 'user', parts: [{ text: 'What color is its button?' }] }
  ])
  assert.deepEqual((generationRequests[1].contents as unknown[]).slice(-2), [
    { role: 'model', parts: [call] },
    { role: 'user', parts: [{
      functionResponse: {
        id: 'call-example',
        name: 'read_file',
        response: { result: 'The synthetic project uses a blue button.' }
      }
    }] }
  ])
})
