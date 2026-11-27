function railwayOrigin() {
  const value = process.env.SHIFT_API_ORIGIN?.trim()
  if (!value) throw new Error('Definí SHIFT_API_ORIGIN con el dominio HTTPS público de la API en Railway.')

  let url
  try {
    url = new URL(value)
  } catch {
    throw new Error('SHIFT_API_ORIGIN debe ser una URL HTTPS válida.')
  }
  if (url.protocol !== 'https:' || url.username || url.password
    || url.pathname !== '/' || url.search || url.hash) {
    throw new Error('SHIFT_API_ORIGIN debe ser un origen HTTPS sin ruta, parámetros ni credenciales.')
  }
  return url.origin
}

export const config = {
  framework: 'vite',
  installCommand: 'npm ci --include=dev',
  buildCommand: 'npm run build --workspace @passevent/web',
  outputDirectory: 'apps/web/dist',
  rewrites: [
    { source: '/api/:path*', destination: `${railwayOrigin()}/api/:path*` },
    { source: '/(.*)', destination: '/index.html' },
  ],
  headers: [{
    source: '/(.*)',
    headers: [
      { key: 'Referrer-Policy', value: 'no-referrer' },
      { key: 'X-Content-Type-Options', value: 'nosniff' },
      { key: 'X-Frame-Options', value: 'DENY' },
    ],
  }],
}
