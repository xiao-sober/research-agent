import { build } from 'esbuild'

await build({
  entryPoints: { main: 'src/main/index.ts', preload: 'src/preload/index.ts', 'document-worker': 'src/documents/file-worker.ts' },
  outdir: 'dist',
  outExtension: { '.js': '.cjs' },
  bundle: true,
  platform: 'node',
  target: 'node24',
  format: 'cjs',
  external: ['electron', 'pdfjs-dist', '@napi-rs/canvas'],
})
