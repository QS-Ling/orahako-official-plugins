import { describe, expect, it } from "vitest"
import type { PluginStorageService } from "@orahako/sdk"
import { librarySeatPreferencesStore } from "./store"

function createMemoryStorage(): PluginStorageService {
  const localMap = new Map<string, string>()
  const secureMap = new Map<string, string>()
  return {
    local: {
      getItem: async (k) => localMap.get(k) ?? null,
      setItem: async (k, v) => {
        localMap.set(k, v)
      },
      removeItem: async (k) => {
        localMap.delete(k)
      },
    },
    secure: {
      getItem: async (k) => secureMap.get(k) ?? null,
      setItem: async (k, v) => {
        secureMap.set(k, v)
      },
      removeItem: async (k) => {
        secureMap.delete(k)
      },
    },
  }
}

describe("ysu-library-seat preferences store", () => {
  it("instantiates via defineStore init/actions and updates preferences", () => {
    const store = librarySeatPreferencesStore.create(createMemoryStorage())
    try {
      expect(store.source.getSnapshot()).toEqual({
        preferredFloorId: null,
        preferredRoomId: null,
        seatViewMode: "map",
        onlyFree: false,
        onlyPower: false,
      })
      store.actions.setPreferredArea(2, 11)
      store.actions.setSeatViewMode("list")
      store.actions.setOnlyFree(true)
      store.actions.setOnlyPower(true)
      expect(store.source.getSnapshot()).toEqual({
        preferredFloorId: 2,
        preferredRoomId: 11,
        seatViewMode: "list",
        onlyFree: true,
        onlyPower: true,
      })
    } finally {
      store.dispose()
    }
  })
})
