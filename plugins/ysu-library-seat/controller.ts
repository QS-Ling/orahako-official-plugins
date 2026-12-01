import {
  createObservableSource,
  type ObservableSource,
  type PluginStorageService,
} from "@orahako/sdk"
import type { ProviderRuntimeService, SessionService } from "@orahako/academic-sdk"
import { LibrarySeatClient, type CasTicketAcquirer } from "./client"
import {
  formatYmd,
  isActiveReservation,
  normalizeSeatDateTime,
  type LibraryOverviewSnapshot,
  type LibraryReservation,
} from "./types"

const OVERVIEW_TTL_MS = 2 * 60 * 1000
const OVERVIEW_CACHE_KEY = "library-seat-overview-cache"

interface CachedOverviewPayload {
  readonly identity: string
  readonly activeReservations: readonly LibraryReservation[]
  readonly updatedAt: number
}

function isReservationNotExpired(record: LibraryReservation, nowMs = Date.now()): boolean {
  if (!isActiveReservation(record)) return false
  const endStr = normalizeSeatDateTime(record.resvEndTime)
  if (!endStr) return true
  const endMs = Date.parse(endStr.replace(" ", "T"))
  return Number.isNaN(endMs) || endMs > nowMs
}

function getCasSliceFromProvider(providerService: ProviderRuntimeService): CasTicketAcquirer {
  const provider = providerService.getSnapshot().provider
  const slices = provider?.slices as Record<string, unknown> | undefined
  const cas = slices?.cas as CasTicketAcquirer | undefined
  if (!cas || typeof cas.acquireServiceTicket !== "function") {
    throw new Error("CAS_SLICE_UNAVAILABLE")
  }
  return cas
}

export interface LibrarySeatController {
  readonly client: LibrarySeatClient
  readonly overview: ObservableSource<LibraryOverviewSnapshot>
  isAuthenticated(): boolean
  hasCasSlice(): boolean
  refreshOverview(force?: boolean): Promise<void>
  dispose(): void
}

export function createLibrarySeatController(deps: {
  readonly session: SessionService
  readonly provider: ProviderRuntimeService
  readonly storage?: PluginStorageService
}): LibrarySeatController {
  const { session, provider, storage } = deps

  const client = new LibrarySeatClient(
    {
      createCookieJar: () => session.createCookieJar(),
      fetchWithJar: (jar, req) => session.fetchWithJar(jar, req),
    },
    () => getCasSliceFromProvider(provider)
  )

  const overview = createObservableSource<LibraryOverviewSnapshot>({
    status: "idle",
    summary: null,
    activeReservations: [],
    error: null,
    updatedAt: null,
  })

  let disposed = false
  let inflightOverview: Promise<void> | null = null
  let lastIdentity = sessionIdentity()

  function sessionIdentity(): string {
    const snap = session.getSnapshot()
    return `${snap.activeSchoolId ?? ""}|${snap.username ?? ""}|${snap.credential ?? ""}|${snap.isAuthenticated ? "1" : "0"}`
  }

  function isAuthenticated(): boolean {
    const snap = session.getSnapshot()
    return Boolean(snap.isAuthenticated && snap.username && snap.credential)
  }

  function hasCasSlice(): boolean {
    const active = provider.getSnapshot().provider
    const slices = active?.slices as Record<string, unknown> | undefined
    const cas = slices?.cas as CasTicketAcquirer | undefined
    return Boolean(cas && typeof cas.acquireServiceTicket === "function")
  }

  function persistCache(activeReservations: readonly LibraryReservation[], updatedAt: number): void {
    if (!storage) return
    const payload: CachedOverviewPayload = {
      identity: sessionIdentity(),
      activeReservations,
      updatedAt,
    }
    void Promise.resolve(
      storage.local.setItem(OVERVIEW_CACHE_KEY, JSON.stringify(payload))
    ).catch(() => {})
  }

  function clearCache(): void {
    if (!storage) return
    void Promise.resolve(storage.local.removeItem(OVERVIEW_CACHE_KEY)).catch(() => {})
  }

  // Hydrate cached active reservations immediately on cold start (no skeleton flash)
  if (storage && isAuthenticated()) {
    void Promise.resolve(storage.local.getItem(OVERVIEW_CACHE_KEY))
      .then((raw) => {
        if (disposed || typeof raw !== "string" || !raw) return
        const parsed = JSON.parse(raw) as Partial<CachedOverviewPayload>
        if (
          parsed.identity !== sessionIdentity() ||
          !Array.isArray(parsed.activeReservations)
        ) {
          return
        }
        const current = overview.getSnapshot()
        // Do not overwrite fresher live data if network already completed
        if (current.status === "ready") return
        const valid = parsed.activeReservations.filter((r) => isReservationNotExpired(r))
        if (valid.length > 0) {
          overview.set({
            ...current,
            activeReservations: valid,
          })
        }
      })
      .catch(() => {})
  }

  async function refreshOverview(force = false): Promise<void> {
    if (disposed) return
    if (!isAuthenticated()) {
      overview.set({
        status: "unauthenticated",
        summary: null,
        activeReservations: [],
        error: null,
        updatedAt: null,
      })
      return
    }
    if (!hasCasSlice()) {
      overview.set({
        status: "error",
        summary: null,
        activeReservations: [],
        error: "CAS_SLICE_UNAVAILABLE",
        updatedAt: null,
      })
      return
    }

    const current = overview.getSnapshot()
    if (
      !force &&
      current.status === "ready" &&
      current.updatedAt !== null &&
      Date.now() - current.updatedAt < OVERVIEW_TTL_MS
    ) {
      return
    }
    if (inflightOverview) {
      return inflightOverview
    }

    overview.set({
      ...current,
      status: "loading",
      error: null,
    })

    const task = (async () => {
      try {
        const now = new Date()
        const begin = new Date(now)
        begin.setDate(begin.getDate() - 1)
        const end = new Date(now)
        end.setDate(end.getDate() + 2)

        const [summary, reservations] = await Promise.all([
          client.getSeatSummary(),
          client.getMyReservations({
            beginDate: formatYmd(begin),
            endDate: formatYmd(end),
            page: 1,
            pageNum: 10,
          }),
        ])
        if (disposed) return
        const activeReservations = reservations.filter(isActiveReservation)
        const updatedAt = Date.now()
        overview.set({
          status: "ready",
          summary,
          activeReservations,
          error: null,
          updatedAt,
        })
        persistCache(activeReservations, updatedAt)
      } catch (e) {
        if (disposed) return
        const msg = e instanceof Error ? e.message : String(e)
        overview.set({
          ...overview.getSnapshot(),
          status: "error",
          error: msg,
        })
      }
    })()

    inflightOverview = task
    try {
      await task
    } finally {
      if (inflightOverview === task) {
        inflightOverview = null
      }
    }
  }

  const handleIdentityChange = (): void => {
    if (disposed) return
    const next = sessionIdentity()
    if (next === lastIdentity) return
    lastIdentity = next
    client.resetSession()
    clearCache()
    if (isAuthenticated()) {
      overview.set({
        status: "idle",
        summary: null,
        activeReservations: [],
        error: null,
        updatedAt: null,
      })
    } else {
      overview.set({
        status: "unauthenticated",
        summary: null,
        activeReservations: [],
        error: null,
        updatedAt: null,
      })
    }
  }

  const unsubSession = session.subscribe(handleIdentityChange)
  const unsubProvider = provider.subscribe(() => {
    if (disposed) return
    if (overview.getSnapshot().status === "error" && hasCasSlice() && isAuthenticated()) {
      void refreshOverview(true)
    }
  })

  return {
    client,
    overview,
    isAuthenticated,
    hasCasSlice,
    refreshOverview,
    dispose() {
      disposed = true
      unsubSession()
      unsubProvider()
      client.resetSession()
    },
  }
}
