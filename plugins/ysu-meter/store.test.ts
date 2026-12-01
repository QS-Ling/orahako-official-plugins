import { describe, expect, it } from "vitest"
import { meterRoomStore } from "./store"

describe("meterRoomStore", () => {
  it("deduplicates history, caps at 10 items, and updates selectedAccount on removal", () => {
    const store = meterRoomStore.create()

    for (let i = 1; i <= 12; i += 1) {
      store.actions.saveRoom({
        account: `202600${String(i).padStart(2, "0")}`,
        roomFullName: `Room ${i}`,
        roomverify: `rv-${i}`,
        accountNum: String(i),
        updatedAt: i,
      })
    }

    expect(store.source.getSnapshot().history).toHaveLength(10)
    expect(store.source.getSnapshot().selectedAccount).toBe("20260012")
    expect(store.source.getSnapshot().history[0]?.account).toBe("20260012")

    store.actions.removeRoom("20260012")
    expect(store.source.getSnapshot().selectedAccount).toBe("20260011")
    expect(store.source.getSnapshot().history).toHaveLength(9)

    store.actions.clearHistory()
    expect(store.source.getSnapshot()).toEqual({ selectedAccount: "", history: [] })
    store.dispose()
  })
})
