export function removeLegacyEsbuildOptions(config: { esbuild?: unknown }): void {
  delete config.esbuild
}

export function migrateCssDevSourcemap(config: {
  css?: { devSourcemap?: boolean }
  dev?: { sourcemap?: boolean | { js?: boolean; css?: boolean } }
}): void {
  const cssDevSourcemap = config.css?.devSourcemap
  if (cssDevSourcemap === undefined || !config.css) return

  const currentSourcemap = config.dev?.sourcemap
  const sourcemap = typeof currentSourcemap === 'object'
    ? currentSourcemap
    : typeof currentSourcemap === 'boolean'
      ? { js: currentSourcemap }
      : {}

  config.dev ??= {}
  config.dev.sourcemap = { ...sourcemap, css: cssDevSourcemap }
  delete config.css.devSourcemap
}

export const migrateCssDevSourcemapPlugin = {
  name: 'gptmd-migrate-css-dev-sourcemap',
  config(config: { css?: { devSourcemap?: boolean }; dev?: { sourcemap?: boolean | { js?: boolean; css?: boolean } } }): void {
    migrateCssDevSourcemap(config)
  }
}

export const nuxtH3ReexportPlugin = {
  name: 'gptmd-fix-nuxt-h3-reexports',
  transform(code: string, id: string): string | null {
    if (!id.endsWith('/@nuxt/nitro-server/dist/h3.mjs')) return null

    return code
      .replace('import { H3Error, H3Event, ', 'import { ')
      .replace('export { H3Error, H3Event, ', 'export { ')
  }
}
