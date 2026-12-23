// Copies the WebAssembly binaries the app loads at runtime (SQLite for .ray
// files, Typst for PDF export) from node_modules into public/wasm, so they are
// served locally and the app never has to fetch them from the network.
import { copyFileSync, mkdirSync } from 'node:fs'
import { dirname, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

const root = dirname(fileURLToPath(import.meta.url))
const out = resolve(root, 'public/wasm')
const files = [
    'node_modules/sql.js/dist/sql-wasm.wasm',
    'node_modules/@myriaddreamin/typst-ts-web-compiler/pkg/typst_ts_web_compiler_bg.wasm',
]

mkdirSync(out, { recursive: true })
for (const file of files) {
    copyFileSync(resolve(root, file), resolve(out, file.split('/').pop()))
}
console.log(`copy-wasm: ${files.length} files → public/wasm`)
