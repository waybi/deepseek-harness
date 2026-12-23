/** JSONL permanent session delete: artifact removal, write-ownership refusal, and deleted event. @module */
import { mkdtemp, rm, stat } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { describe, expect, it, onTestFinished } from 'vitest'
import { Context } from '@deepseek-ai/cordis'
import type { SessionId } from '@deepseek-ai/dsh-session'
import { SessionAlreadyOwnedError, SessionPersistenceNotFoundError } from '@deepseek-ai/dsh-session-persistence'
import * as JsonlSessionPersistence from '../src/index.ts'
import { sessionDir } from '../src/format.ts'
import { meta, oneTurnLog } from '../../session-persistence/tests/contract.ts'

async function mount() {
  const root = await mkdtemp(join(tmpdir(), 'dsh-jsonl-delete-'))
  const ctx = new Context()
  onTestFinished(async () => {
    await ctx.fiber.dispose()
    await rm(root, { recursive: true, force: true })
  })
  await ctx.plugin(JsonlSessionPersistence, { root, compression: 'none' })
  return { root, ctx, persistence: ctx.sessionPersistence }
}

describe('JSONL session delete', () => {
  it('removes the whole session directory and emits one deleted event', async () => {
    const { root, ctx, persistence } = await mount()
    const deleted: SessionId[] = []
    ctx.on('session-persistence/deleted', (id: SessionId) => { deleted.push(id) })
    const m = meta('jsonl-delete', '/work')
    const writer = await persistence.create(m)
    await writer.append(oneTurnLog())
    await writer.close()
    const directory = sessionDir(root, m.cwd, m.id)
    expect((await stat(directory)).isDirectory()).toBe(true)

    await persistence.delete(m.id)

    await expect(stat(directory)).rejects.toThrow(/ENOENT/)
    expect(deleted).toEqual([m.id])
    expect(await persistence.stat(m.id)).toBeUndefined()
    expect(await persistence.list()).toEqual([])
  })

  it('refuses while an active write handle owns the session', async () => {
    const { persistence } = await mount()
    const writer = await persistence.create(meta('jsonl-owned', '/work'))
    await expect(persistence.delete(writer.id)).rejects.toBeInstanceOf(SessionAlreadyOwnedError)
    await writer.close()
    await expect(persistence.delete(writer.id)).rejects.toBeInstanceOf(SessionPersistenceNotFoundError)
  })

  it('refuses a created-but-unmaterialized session without removing anything', async () => {
    const { persistence } = await mount()
    const writer = await persistence.create(meta('jsonl-pending', '/work'))
    await expect(persistence.delete(writer.id)).rejects.toBeInstanceOf(SessionAlreadyOwnedError)
    await writer.close()
    expect(await persistence.stat(writer.id)).toBeUndefined()
  })
})
