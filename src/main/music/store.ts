import { app } from 'electron'
import { promises as fs } from 'fs'
import { dirname, join } from 'path'

const EMPTY_LIBRARY = {
  version: 1,
  likes: [],
  playlists: [],
  history: [],
  stats: { artists: {}, songs: {} }
}

let filePath = ''

function getFilePath(): string {
  if (!filePath) filePath = join(app.getPath('userData'), 'library.json')
  return filePath
}

export async function readLibrary(): Promise<unknown> {
  try {
    const raw = await fs.readFile(getFilePath(), 'utf8')
    return JSON.parse(raw)
  } catch {
    return EMPTY_LIBRARY
  }
}

export async function writeLibrary(data: unknown): Promise<void> {
  const path = getFilePath()
  await fs.mkdir(dirname(path), { recursive: true })
  const tmp = `${path}.tmp`
  await fs.writeFile(tmp, JSON.stringify(data), 'utf8')
  await fs.rename(tmp, path)
}
