import { describe, expect, it, vi } from "vitest"
import type { PluginStorageService } from "@orahako/sdk"
import type { ProviderRuntimeService, SessionService } from "@orahako/academic-sdk"
import { createLibrarySeatController } from "./controller"
import { RESV_STATUS_FLAG, type LibraryReservation } from "./types"

function formatLocalDateTime(date: Date): string {
  const pad = (n: number) => String(n).padStart(2, "0")
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())} ${pad(date.getHours())}:${pad(date.getMinutes())}:${pad(date.getSeconds())}`
}

function createMemoryStorage(initial: Record<string, string> = {}): {
  storage: PluginStorageService
  map: Map<string, string>
} {
  const map = new Map<string, string>(Object.entries(initial))
  const kv = {
    getItem: vi.fn(async (key: string) => map.get(key) ?? null),
    setItem: vi.fn(async (key: string, value: string) => {
      map.set(key, value)
    }),
    removeItem: vi.fn(async (key: string) => {
      map.delete(key)
    }),
  }
  return {
    storage: { local: kv, secure: kv },
    map,
  }
}

describe("createLibrarySeatController", () => {
  it("hydrates unexpired active reservations from storage.local.getItem and clears on logout", async () => {
    const futureBegin = formatLocalDateTime(new Date(Date.now() + 30 * 60_000))
    const futureEnd = formatLocalDateTime(new Date(Date.now() + 90 * 60_000))
    const cachedRecord: LibraryReservation = {
      uuid: "r-1",
      resvId: 101,
      appAccNo: 1001,
      resvStatus:
        RESV_STATUS_FLAG.CREATED | RESV_STATUS_FLAG.NOT_STARTED | RESV_STATUS_FLAG.APPROVED,
      classKind: 8,
      resvBeginTime: futureBegin,
      resvEndTime: futureEnd,
      resvDevInfoList: [
        { devId: 1, devName: "新书阅览-0307", labName: "一层", roomName: "新书阅览区" },
      ],
      resvMemberInfoList: [],
    }

    const identity = "ysu|20260001|secret|1"
    const { storage, map } = createMemoryStorage({
      "library-seat-overview-cache": JSON.stringify({
        identity,
        activeReservations: [cachedRecord],
        updatedAt: Date.now(),
      }),
    })

    let authenticated = true
    const sessionListeners = new Set<() => void>()
    const session = {
      getSnapshot: () => ({
        activeSchoolId: "ysu",
        username: authenticated ? "20260001" : null,
        credential: authenticated ? "secret" : null,
        isAuthenticated: authenticated,
      }),
      subscribe: (fn: () => void) => {
        sessionListeners.add(fn)
        return () => sessionListeners.delete(fn)
      },
      createCookieJar: vi.fn(),
      fetchWithJar: vi.fn(),
    } as unknown as SessionService

    const provider = {
      getSnapshot: () => ({ provider: null }),
      subscribe: () => () => {},
    } as unknown as ProviderRuntimeService

    const controller = createLibrarySeatController({ session, provider, storage })
    await Promise.resolve()
    await Promise.resolve()

    expect(storage.local.getItem).toHaveBeenCalledWith("library-seat-overview-cache")
    expect(controller.overview.getSnapshot().activeReservations).toHaveLength(1)
    expect(controller.overview.getSnapshot().activeReservations[0]?.resvId).toBe(101)

    authenticated = false
    for (const fn of sessionListeners) fn()
    await Promise.resolve()

    expect(storage.local.removeItem).toHaveBeenCalledWith("library-seat-overview-cache")
    expect(map.has("library-seat-overview-cache")).toBe(false)
    controller.dispose()
  })
})
