import { execFile } from 'node:child_process'
import { mkdtemp, readFile, rm } from 'node:fs/promises'
import { promisify } from 'node:util'
import type { KeyType } from './types.ts'

const ARGS: Record<KeyType, string[]> = { ed25519: ['-t', 'ed25519'], rsa: ['-t', 'rsa', '-b', '4096'] }
export const isKeyType = (t: unknown): t is KeyType => typeof t === 'string' && Object.hasOwn(ARGS, t)

/** Genera un par nuevo. Solo pasa por memoria (/dev/shm), nunca por el disco. */
export async function generate(type: KeyType, comment: string) {
  const dir = await mkdtemp('/dev/shm/clave-')
  try {
    await promisify(execFile)('ssh-keygen', ['-q', ...ARGS[type], '-N', '', '-C', comment, '-f', `${dir}/k`])
    return { privateKey: await readFile(`${dir}/k`, 'utf8'), publicKey: (await readFile(`${dir}/k.pub`, 'utf8')).trim() }
  } finally { await rm(dir, { recursive: true, force: true }) }
}
