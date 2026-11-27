import { useEffect, useRef, useState } from 'react'
import { Link } from 'react-router'
import { api, errorMessage, publicBusinessesPath } from '../../shared/api'
import type { Business } from '../../shared/api'
import { Button, Notice, PageShell, useTitle } from '../../shared/ui'

type Club = Pick<Business, 'slug' | 'name'>
type DirectoryState = { status: 'loading' } | { status: 'ready'; clubs: Club[] } | { status: 'error'; message: string }

export function ClubDirectory() {
  useTitle('Clubes')
  const [state, setState] = useState<DirectoryState>({ status: 'loading' })
  const [attempt, setAttempt] = useState(0)
  const results = useRef<HTMLDivElement>(null)

  useEffect(() => {
    const controller = new AbortController()
    const timeout = window.setTimeout(() => {
      controller.abort()
      setState({ status: 'error', message: 'El listado tardó en cargar. Volvé a intentar.' })
    }, 15_000)

    api<{ businesses: Club[] }>(publicBusinessesPath, { signal: controller.signal }).then(({ businesses }) => {
      if (!controller.signal.aborted) setState({ status: 'ready', clubs: businesses })
    }).catch((error: unknown) => {
      if (!controller.signal.aborted) setState({ status: 'error', message: errorMessage(error) })
    }).finally(() => window.clearTimeout(timeout))

    return () => {
      window.clearTimeout(timeout)
      controller.abort()
    }
  }, [attempt])

  function retry() {
    results.current?.focus()
    setState({ status: 'loading' })
    setAttempt((current) => current + 1)
  }

  return (
    <PageShell>
      <main id="contenido" className="public-site" tabIndex={-1}>
        <div className="page club-directory">
          <header className="page-heading">
            <div>
              <h1>Clubes</h1>
              <p>Elegí un club para ver sus canchas y horarios.</p>
            </div>
          </header>

          <div ref={results} className="directory-results" tabIndex={-1}>
            {state.status === 'loading' && <p className="directory-status" role="status">Cargando clubes…</p>}
            {state.status === 'error' && (
              <div className="directory-status">
                <Notice tone="error">{state.message}</Notice>
                <Button variant="secondary" className="public-outline" onClick={retry}>Reintentar</Button>
              </div>
            )}
            {state.status === 'ready' && (state.clubs.length ? (
              <ul className="club-list" aria-label="Clubes con reservas habilitadas">
                {state.clubs.map((club) => (
                  <li key={club.slug}>
                    <h2>{club.name}</h2>
                    <Link className="button public-outline public-cta" to={`/club/${encodeURIComponent(club.slug)}`}
                      aria-label={`Ver horarios de ${club.name}`}>
                      Ver horarios <span aria-hidden="true">→</span>
                    </Link>
                  </li>
                ))}
              </ul>
            ) : <p className="directory-status" role="status">Por el momento no hay clubes con reservas habilitadas.</p>)}
          </div>
        </div>
      </main>
    </PageShell>
  )
}
