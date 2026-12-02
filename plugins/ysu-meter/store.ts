import { createObservableSource, defineStore, type ObservableSource } from "@orahako/sdk"
import {
  fetchMeterData,
  fetchRoomMeterData,
  MeterError,
  type MeterData,
  type MeterHttp,
} from "./client"
import type { MeterRoom } from "./types"

const MAX_ROOM_HISTORY = 10

export interface MeterRoomHistoryItem {
  readonly account: string
  readonly roomFullName: string
  readonly roomverify: string
  readonly accountNum: string
  readonly updatedAt: number
}

export interface MeterRoomStoreState {
  readonly selectedAccount: string
  readonly selectedRoomverify: string
  readonly history: readonly MeterRoomHistoryItem[]
}

export const meterRoomStore = defineStore({
  init: (): MeterRoomStoreState => ({
    selectedAccount: "",
    selectedRoomverify: "",
    history: [],
  }),
  persist: {
    key: "meter-rooms",
    mode: "local",
    version: 1,
  },
  actions: {
    selectAccount(ctx, account: string, roomverify = "") {
      const trimmedAccount = account.trim()
      const trimmedRoom = roomverify.trim()
      ctx.set((prev) => {
        const prevRoom = (prev.selectedRoomverify ?? "").trim()
        if (prev.selectedAccount === trimmedAccount && prevRoom === trimmedRoom) {
          return prev
        }
        return {
          ...prev,
          selectedAccount: trimmedAccount,
          selectedRoomverify: trimmedRoom,
        }
      })
    },
    saveRoom(ctx, item: MeterRoomHistoryItem) {
      const trimmedAccount = item.account.trim()
      if (!trimmedAccount) return
      const trimmedRoomverify = item.roomverify.trim()
      const normalized: MeterRoomHistoryItem = {
        ...item,
        account: trimmedAccount,
        roomverify: trimmedRoomverify,
      }
      ctx.set((prev) => {
        const filtered = prev.history.filter((entry) => {
          if (entry.account !== trimmedAccount) return true
          if (!trimmedRoomverify || !entry.roomverify) return false
          return entry.roomverify !== trimmedRoomverify
        })
        return {
          selectedAccount: trimmedAccount,
          selectedRoomverify: trimmedRoomverify,
          history: [normalized, ...filtered].slice(0, MAX_ROOM_HISTORY),
        }
      })
    },
    removeRoom(ctx, account: string, roomverify?: string) {
      const trimmedAccount = account.trim()
      const trimmedRoom = roomverify?.trim() ?? ""
      ctx.set((prev) => {
        const nextHistory = prev.history.filter((entry) => {
          if (entry.account !== trimmedAccount) return true
          if (!trimmedRoom) return false
          return entry.roomverify !== trimmedRoom
        })
        const prevRoom = (prev.selectedRoomverify ?? "").trim()
        const removedCurrent =
          prev.selectedAccount === trimmedAccount && (!trimmedRoom || prevRoom === trimmedRoom)
        const fallback = nextHistory[0]
        return {
          selectedAccount: removedCurrent ? (fallback?.account ?? "") : prev.selectedAccount,
          selectedRoomverify: removedCurrent ? (fallback?.roomverify ?? "") : prevRoom,
          history: nextHistory,
        }
      })
    },
    clearHistory(ctx) {
      ctx.set({
        selectedAccount: "",
        selectedRoomverify: "",
        history: [],
      })
    },
  },
})

export type MeterRoomStoreInstance = ReturnType<typeof meterRoomStore.create>

export type MeterQueryFailure =
  | { readonly kind: "not_bound" }
  | { readonly kind: "failed"; readonly message: string }

export interface MeterQuerySnapshot {
  readonly account: string | null
  readonly data: MeterData | null
  readonly error: MeterQueryFailure | null
  readonly refreshError: MeterQueryFailure | null
  readonly refreshErrorSeq: number
  readonly isLoading: boolean
  readonly updatedAt: number | null
}

export interface SessionAccountSnapshot {
  readonly hasHydrated: boolean
  readonly username: string | null
}

const INITIAL_QUERY_SNAPSHOT: MeterQuerySnapshot = {
  account: null,
  data: null,
  error: null,
  refreshError: null,
  refreshErrorSeq: 0,
  isLoading: false,
  updatedAt: null,
}

function classifyMeterError(err: unknown): MeterQueryFailure {
  if (err instanceof MeterError && err.message === "NOT_BOUND") {
    return { kind: "not_bound" }
  }
  return {
    kind: "failed",
    message: err instanceof Error ? err.message : String(err),
  }
}

export interface MeterControllerOptions {
  readonly roomStore: MeterRoomStoreInstance
  readonly http: MeterHttp
  readonly getSessionAccount?: () => SessionAccountSnapshot
  readonly subscribeSession?: (listener: () => void) => () => void
  readonly now?: () => number
}

export interface MeterController {
  readonly query: ObservableSource<MeterQuerySnapshot>
  resolveEffectiveAccount(): string
  queryAccount(account: string, roomverify?: string): Promise<void>
  selectRoom(roomverify: string): Promise<void>
  refresh(): Promise<void>
  dispose(): void
}

export function createMeterController(options: MeterControllerOptions): MeterController {
  const { roomStore, http, getSessionAccount, subscribeSession, now = Date.now } = options
  const querySource = createObservableSource<MeterQuerySnapshot>(INITIAL_QUERY_SNAPSHOT)

  let disposed = false
  let requestSeq = 0
  let errorSeq = 0
  let activeAccount: string | null = null
  let activeRoomverify = ""

  const resolveEffectiveAccount = (): string => {
    const selected = roomStore.source.getSnapshot().selectedAccount.trim()
    if (selected) return selected
    const fallback = getSessionAccount?.().username?.trim() ?? ""
    return fallback
  }

  const resolvePreferredRoomverify = (account: string): string => {
    const snap = roomStore.source.getSnapshot()
    if (snap.selectedAccount.trim() !== account) return ""
    return (snap.selectedRoomverify ?? "").trim()
  }

  const runFetch = async (
    targetAccount: string,
    preferredRoomverify: string,
    retainExistingData: boolean,
    knownRoom?: { readonly room: MeterRoom; readonly rooms: readonly MeterRoom[] }
  ): Promise<void> => {
    const trimmed = targetAccount.trim()
    const trimmedRoom = preferredRoomverify.trim()
    if (disposed || !trimmed) {
      if (!trimmed && !disposed) {
        activeAccount = null
        activeRoomverify = ""
        requestSeq += 1
        querySource.set(INITIAL_QUERY_SNAPSHOT)
      }
      return
    }

    const seq = ++requestSeq
    activeAccount = trimmed
    activeRoomverify = trimmedRoom
    const previous = querySource.getSnapshot()
    const keepData = retainExistingData && previous.account === trimmed && previous.data !== null

    querySource.set({
      account: trimmed,
      data: keepData ? previous.data : null,
      error: null,
      refreshError: null,
      refreshErrorSeq: previous.refreshErrorSeq,
      isLoading: true,
      updatedAt: keepData ? previous.updatedAt : null,
    })

    try {
      const data = knownRoom
        ? await fetchRoomMeterData(trimmed, http, knownRoom.room, knownRoom.rooms)
        : await fetchMeterData(trimmed, http, trimmedRoom || undefined)
      if (disposed || seq !== requestSeq) return
      const timestamp = now()
      activeAccount = trimmed
      activeRoomverify = data.room.roomverify
      roomStore.actions.saveRoom({
        account: trimmed,
        roomFullName: data.overview?.roomFullName || data.room.roomFullName,
        roomverify: data.room.roomverify,
        accountNum: data.room.accountNum,
        updatedAt: timestamp,
      })
      querySource.set({
        account: trimmed,
        data,
        error: null,
        refreshError: null,
        refreshErrorSeq: errorSeq,
        isLoading: false,
        updatedAt: timestamp,
      })
    } catch (err) {
      if (disposed || seq !== requestSeq) return
      const failure = classifyMeterError(err)
      if (keepData) {
        errorSeq += 1
        querySource.set({
          account: trimmed,
          data: previous.data,
          error: null,
          refreshError: failure,
          refreshErrorSeq: errorSeq,
          isLoading: false,
          updatedAt: previous.updatedAt,
        })
      } else {
        querySource.set({
          account: trimmed,
          data: null,
          error: failure,
          refreshError: null,
          refreshErrorSeq: errorSeq,
          isLoading: false,
          updatedAt: null,
        })
      }
    }
  }

  const syncAutoAccount = (): void => {
    if (disposed) return
    if (!roomStore.hydrated.getSnapshot()) return
    const sessionSnap = getSessionAccount?.()
    if (
      !roomStore.source.getSnapshot().selectedAccount.trim() &&
      sessionSnap &&
      !sessionSnap.hasHydrated
    ) {
      return
    }
    const nextAccount = resolveEffectiveAccount()
    if (!nextAccount) {
      if (activeAccount !== null) {
        activeAccount = null
        activeRoomverify = ""
        requestSeq += 1
        querySource.set(INITIAL_QUERY_SNAPSHOT)
      }
      return
    }
    const nextRoom = resolvePreferredRoomverify(nextAccount)
    if (nextAccount !== activeAccount || (nextRoom && nextRoom !== activeRoomverify)) {
      void runFetch(nextAccount, nextRoom, nextAccount === activeAccount)
    }
  }

  const unsubStore = roomStore.source.subscribe(syncAutoAccount)
  const unsubHydrated = roomStore.hydrated.subscribe(syncAutoAccount)
  const unsubSession = subscribeSession ? subscribeSession(syncAutoAccount) : undefined
  syncAutoAccount()

  return {
    query: {
      getSnapshot: querySource.getSnapshot,
      subscribe: querySource.subscribe,
    },
    resolveEffectiveAccount,
    async queryAccount(account: string, roomverify?: string): Promise<void> {
      const trimmed = account.trim()
      if (!trimmed || disposed) return
      const nextRoom =
        roomverify !== undefined
          ? roomverify.trim()
          : trimmed === activeAccount
            ? activeRoomverify
            : ""
      activeAccount = trimmed
      activeRoomverify = nextRoom
      roomStore.actions.selectAccount(trimmed, nextRoom)
      await runFetch(trimmed, nextRoom, false)
    },
    async selectRoom(roomverify: string): Promise<void> {
      const targetAccount = resolveEffectiveAccount()
      const trimmedRoom = roomverify.trim()
      if (!targetAccount || !trimmedRoom || disposed) return
      const previous = querySource.getSnapshot()
      if (
        previous.account === targetAccount &&
        previous.data?.room.roomverify === trimmedRoom &&
        !previous.isLoading
      ) {
        return
      }
      activeAccount = targetAccount
      activeRoomverify = trimmedRoom
      roomStore.actions.selectAccount(targetAccount, trimmedRoom)
      const cachedRooms = previous.account === targetAccount ? previous.data?.rooms : undefined
      const targetRoom = cachedRooms?.find((room) => room.roomverify === trimmedRoom)
      await runFetch(
        targetAccount,
        trimmedRoom,
        true,
        targetRoom && cachedRooms ? { room: targetRoom, rooms: cachedRooms } : undefined
      )
    },
    async refresh(): Promise<void> {
      const target = resolveEffectiveAccount()
      if (!target || disposed) return
      const preferredRoom =
        querySource.getSnapshot().account === target
          ? (querySource.getSnapshot().data?.room.roomverify ?? resolvePreferredRoomverify(target))
          : resolvePreferredRoomverify(target)
      await runFetch(target, preferredRoom, true)
    },
    dispose(): void {
      if (disposed) return
      disposed = true
      requestSeq += 1
      unsubStore()
      unsubHydrated()
      unsubSession?.()
    },
  }
}
