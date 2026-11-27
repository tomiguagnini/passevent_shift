import { useCallback, useEffect, useState } from 'react'
import { api, ApiError, errorMessage } from '../../shared/api'
import { Button, Notice } from '../../shared/ui'
import type { PaginationData } from './model'

export function useSettlementQuery<T>(path: string | null, onSessionExpired: () => void) {
  const [state, setState] = useState<{ path: string; value?: T; loading: boolean; error: string }>()
  const [revision, setRevision] = useState(0)
  const reload = useCallback(() => setRevision((value) => value + 1), [])

  useEffect(() => {
    if (!path) return
    const request = new AbortController()
    setState((current) => ({ path, value: current?.path === path ? current.value : undefined, loading: true, error: '' }))
    api<T>(path, { signal: request.signal })
      .then((value) => {
        if (!request.signal.aborted) setState({ path, value, loading: false, error: '' })
      })
      .catch((cause: unknown) => {
        if (request.signal.aborted) return
        if (cause instanceof ApiError && cause.status === 401) onSessionExpired()
        else setState((current) => ({
          path, value: current?.path === path ? current.value : undefined, loading: false, error: errorMessage(cause),
        }))
      })
    return () => request.abort()
  }, [onSessionExpired, path, revision])

  return {
    value: state?.path === path ? state?.value : undefined,
    loading: Boolean(path && (state?.path !== path || state?.loading)),
    error: state?.path === path ? state?.error : undefined,
    reload,
  }
}

export function LoadError({ error, onRetry }: { error: string; onRetry: () => void }) {
  return (
    <Notice tone="error">
      <p>{error}</p>
      <div className="inline-actions"><Button variant="secondary" onClick={onRetry}>Reintentar</Button></div>
    </Notice>
  )
}

export function Pagination({ info, busy, onPage }: {
  info: PaginationData
  busy: boolean
  onPage: (page: number) => void
}) {
  const pages = Math.ceil(info.total / info.pageSize)
  if (pages < 2) return null
  return (
    <nav className="search-pagination" aria-label="Páginas de resultados">
      <Button variant="secondary" disabled={busy || info.page <= 1} onClick={() => onPage(info.page - 1)}>Anterior</Button>
      <span>Página {info.page} de {pages}</span>
      <Button variant="secondary" disabled={busy || info.page >= pages} onClick={() => onPage(info.page + 1)}>Siguiente</Button>
    </nav>
  )
}
