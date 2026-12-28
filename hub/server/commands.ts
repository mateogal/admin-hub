// Comandos guardados para las consolas. Viven en el mismo archivo cifrado que los clientes.
import { randomBytes } from 'node:crypto'
import { HttpError, type Command } from './types.ts'
import * as vault from './vault.ts'

const MAX_TEXT = 4000

/** Solo texto y saltos de línea: un carácter de control podría ejecutar algo que no se ve. Un tabulador haría que la consola complete nombres. */
function clean(given: any): Omit<Command, 'id'> {
  const text = String(given?.text ?? '').replace(/\r\n?/g, '\n').replace(/\t/g, '    ').replace(/[^\P{C}\n]/gu, '').replace(/^\n+|\s+$/g, '')
  if (!text) throw new HttpError(400, 'Escribí el comando')
  if (text.length > MAX_TEXT) throw new HttpError(400, `El comando es demasiado largo: el máximo es ${MAX_TEXT} caracteres`)
  const name = String(given.name ?? '').trim().slice(0, 80)
  if (!name) throw new HttpError(400, 'Poné un nombre para el comando')
  return { name, text, client: given.client ? vault.client(String(given.client)).id : undefined }
}
const find = (id: string) => vault.commands().find(c => c.id === id) ?? (() => { throw new HttpError(404, 'Ese comando ya no existe') })()

/** Los generales y los de ese cliente. */
export const list = (client: string) => vault.commands().filter(c => !c.client || c.client === client)
export const add = (given: unknown) => vault.change(() => {
  if (vault.commands().length >= 1000) throw new HttpError(400, 'Llegaste al máximo de 1000 comandos')
  const c = { id: randomBytes(5).toString('hex'), ...clean(given) }
  vault.commands().push(c)
  return c
})
export const edit = (id: string, given: unknown) => vault.change(() => Object.assign(find(id), clean(given)))
export const remove = (id: string) => vault.change(() => { vault.commands().splice(vault.commands().indexOf(find(id)), 1) })
