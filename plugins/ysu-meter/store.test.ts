import { describe, expect, it, vi } from "vitest"
import {
  aes128EcbDecrypt,
  aes128EcbEncrypt,
  base64ToBytes,
  bytesToBase64,
  type HttpRequest,
  type HttpResponse,
} from "@orahako/sdk"
import { createMeterController, meterRoomStore } from "./store"

function deriveKey(ts: string, rs: string): Uint8Array {
  const part = Number(ts) % 2 === 1 ? ts.slice(0, 6) : ts.slice(-6)
  return new TextEncoder().encode(part + rs)
}

function encryptedResponse(envelope: unknown): HttpResponse {
  const ts = "1760000000001"
  const rs = "ABCDEFGHIJ"
  const payload = {
    randomStr: rs,
    timestamp: ts,
    encryptData: bytesToBase64(
      aes128EcbEncrypt(deriveKey(ts, rs), new TextEncoder().encode(JSON.stringify(envelope)))
    ),
  }
  return {
    status: 200,
    headers: {},
    url: "",
    text: async () => JSON.stringify(payload),
    arrayBuffer: async () => new ArrayBuffer(0),
  }
}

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
    expect(store.source.getSnapshot().selectedRoomverify).toBe("rv-12")
    expect(store.source.getSnapshot().history[0]?.account).toBe("20260012")

    store.actions.removeRoom("20260012")
    expect(store.source.getSnapshot().selectedAccount).toBe("20260011")
    expect(store.source.getSnapshot().selectedRoomverify).toBe("rv-11")
    expect(store.source.getSnapshot().history).toHaveLength(9)

    store.actions.clearHistory()
    expect(store.source.getSnapshot()).toEqual({
      selectedAccount: "",
      selectedRoomverify: "",
      history: [],
    })
    store.dispose()
  })

  it("keeps distinct rooms under the same account in history and removes by roomverify", () => {
    const store = meterRoomStore.create()

    store.actions.saveRoom({
      account: "202411100153",
      roomFullName: "三组团B座-135房间",
      roomverify: "104-13--68-135",
      accountNum: "1041368135",
      updatedAt: 1,
    })
    store.actions.saveRoom({
      account: "202411100153",
      roomFullName: "三组团B座-240房间",
      roomverify: "104-13--69-240",
      accountNum: "1041369240",
      updatedAt: 2,
    })

    expect(store.source.getSnapshot().history).toHaveLength(2)
    expect(store.source.getSnapshot().selectedRoomverify).toBe("104-13--69-240")

    store.actions.removeRoom("202411100153", "104-13--69-240")
    expect(store.source.getSnapshot().history).toHaveLength(1)
    expect(store.source.getSnapshot().selectedAccount).toBe("202411100153")
    expect(store.source.getSnapshot().selectedRoomverify).toBe("104-13--68-135")
    store.dispose()
  })

  it("controller switches rooms within the same account without re-querying getbindroom", async () => {
    const methods: string[] = []
    const send = vi.fn(async (req: HttpRequest) => {
      const form = new URLSearchParams(String(req.body))
      const method = form.get("method")!
      methods.push(method)
      const outer: Record<string, unknown> = JSON.parse(
        new TextDecoder().decode(
          aes128EcbDecrypt(
            deriveKey(form.get("timestamp")!, form.get("randomStr")!),
            base64ToBytes(form.get("encryptData")!)
          )
        )
      )
      const inner: Record<string, unknown> = JSON.parse(String(outer.param))

      if (method === "getbindroom") {
        return encryptedResponse({
          code_: 0,
          body: JSON.stringify({
            result: "0",
            existflag: "2",
            roomlist: [
              {
                account_num: "1041368135",
                roomfullname: "三组团B座-135房间",
                roomverify: "104-13--68-135",
              },
              {
                account_num: "1041369240",
                roomfullname: "三组团B座-240房间",
                roomverify: "104-13--69-240",
              },
            ],
          }),
        })
      }
      if (method === "h5_getstuindexpage") {
        return encryptedResponse({
          code_: 0,
          body: JSON.stringify({
            result: "0",
            roomfullname:
              inner.roomverify === "104-13--69-240" ? "三组团B座-240房间" : "三组团B座-135房间",
            roomnum: inner.roomverify === "104-13--69-240" ? "240" : "135",
            modlist: [
              {
                devicename: "电表",
                odd: inner.roomverify === "104-13--69-240" ? "17.65" : "91.28",
                todayuse: "0",
                price: "0.52",
                monthuselist: [],
                linestatus: [],
              },
            ],
          }),
        })
      }
      if (method === "gettimeusedetail") {
        return encryptedResponse({ code_: 0, body: JSON.stringify({ result: "0", dayuselist: [] }) })
      }
      return encryptedResponse({ code_: 0, body: JSON.stringify({ result: "0", list: [] }) })
    })

    const store = meterRoomStore.create()
    const controller = createMeterController({ roomStore: store, http: { send }, now: () => 1000 })

    await controller.queryAccount("202411100153")
    expect(controller.query.getSnapshot().data?.room.roomverify).toBe("104-13--68-135")
    expect(controller.query.getSnapshot().data?.rooms).toHaveLength(2)

    methods.length = 0
    await controller.selectRoom("104-13--69-240")
    expect(methods).not.toContain("getbindroom")
    expect(controller.query.getSnapshot().data?.room.roomverify).toBe("104-13--69-240")
    expect(controller.query.getSnapshot().data?.overview?.meters[0]?.remaining).toBe(17.65)
    expect(store.source.getSnapshot().selectedRoomverify).toBe("104-13--69-240")
    expect(store.source.getSnapshot().history).toHaveLength(2)

    controller.dispose()
    store.dispose()
  })
})
