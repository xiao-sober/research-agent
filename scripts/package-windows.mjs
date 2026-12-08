import { createHash } from 'node:crypto'
import { createReadStream } from 'node:fs'
import { readFile, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import electronBuilder from 'electron-builder'

const { name, version } = JSON.parse(await readFile(new URL('../package.json', import.meta.url), 'utf8'))
const { Arch, Platform, build } = electronBuilder
const output = join('release', version)
await build({ targets: Platform.WINDOWS.createTarget(['nsis'], Arch.x64), publish: 'never', config: { directories: { output } } })

const filename = `Research Agent Setup ${version}.exe`
const installer = join(output, filename)
const hash = createHash('sha256')
for await (const chunk of createReadStream(installer)) hash.update(chunk)
await writeFile(`${installer}.sha256`, `${hash.digest('hex').toUpperCase()}  ${filename}\n`, 'ascii')
console.log(`${name} ${version}: ${installer}`)
