import { defineStore, type StoreActionContext, type StoreInstance } from "@orahako/sdk"

export type SeatViewMode = "map" | "list"

export const LIBRARY_SEAT_PREFS_STORAGE_KEY = "library-seat-preferences"

export interface LibrarySeatPreferencesState {
  readonly preferredFloorId: number | null
  readonly preferredRoomId: number | null
  readonly seatViewMode: SeatViewMode
  readonly onlyFree: boolean
  readonly onlyPower: boolean
}

export type LibrarySeatPreferencesStoreInstance = StoreInstance<
  LibrarySeatPreferencesState,
  {
    setPreferredArea(
      ctx: StoreActionContext<LibrarySeatPreferencesState>,
      floorId: number | null,
      roomId: number | null
    ): void
    setSeatViewMode(
      ctx: StoreActionContext<LibrarySeatPreferencesState>,
      mode: SeatViewMode
    ): void
    setOnlyFree(ctx: StoreActionContext<LibrarySeatPreferencesState>, onlyFree: boolean): void
    setOnlyPower(ctx: StoreActionContext<LibrarySeatPreferencesState>, onlyPower: boolean): void
  }
>

export const librarySeatPreferencesStore = defineStore({
  init: (): LibrarySeatPreferencesState => ({
    preferredFloorId: null,
    preferredRoomId: null,
    seatViewMode: "map",
    onlyFree: false,
    onlyPower: false,
  }),
  persist: { key: LIBRARY_SEAT_PREFS_STORAGE_KEY, mode: "local" },
  actions: {
    setPreferredArea({ get, set }, floorId: number | null, roomId: number | null) {
      set({ ...get(), preferredFloorId: floorId, preferredRoomId: roomId })
    },
    setSeatViewMode({ get, set }, seatViewMode: SeatViewMode) {
      set({ ...get(), seatViewMode })
    },
    setOnlyFree({ get, set }, onlyFree: boolean) {
      set({ ...get(), onlyFree })
    },
    setOnlyPower({ get, set }, onlyPower: boolean) {
      set({ ...get(), onlyPower })
    },
  },
})
