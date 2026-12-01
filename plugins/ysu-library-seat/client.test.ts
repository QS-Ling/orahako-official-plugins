import crypto from "node:crypto"
import { describe, expect, it, vi } from "vitest"
import type { CookieJar, HttpRequest, HttpResponse } from "@orahako/sdk"
import { extractTokenRedirectUrl, LibrarySeatClient, type SeatTransport } from "./client"
import {
  classifyReservationPhase,
  computeStudyRoomFreeSlots,
  evaluateSeatState,
  evaluateStudyRoomSlot,
  formatShortDateTimeRange,
  getReservationActions,
  isActiveReservation,
  normalizeSeatDateTime,
  RESV_STATUS_FLAG,
} from "./types"

function jsonResponse(url: string, payload: unknown, status = 200): HttpResponse {
  return {
    status,
    url,
    headers: { "content-type": "application/json" },
    text: async () => JSON.stringify(payload),
    arrayBuffer: async () => new ArrayBuffer(0),
  }
}

function textResponse(
  url: string,
  body: string,
  status = 200,
  headers: Record<string, string> = {}
): HttpResponse {
  return {
    status,
    url,
    headers,
    text: async () => body,
    arrayBuffer: async () => new ArrayBuffer(0),
  }
}

function createStubJar(): CookieJar {
  return {
    getCookieString: async () => "",
    setCookie: async () => {},
    getCookies: async () => [],
    removeAllCookies: async () => {},
    serialize: async () => "{}",
  } as unknown as CookieJar
}

describe("ysu-library-seat protocol & domain helpers", () => {
  it("extracts literal double-slash /ic-web//auth/token URL from doAuth HTML", () => {
    const html = `<script>window.location.href = "http://seat.ysu.edu.cn/ic-web//auth/token?uuid=u-123&uniToken=t-456";</script>`
    expect(extractTokenRedirectUrl(html)).toBe(
      "https://seat.ysu.edu.cn/ic-web//auth/token?uuid=u-123&uniToken=t-456"
    )
  })

  it("completes CAS ticket SSO login and submits encrypted seat reservation", async () => {
    const { publicKey } = crypto.generateKeyPairSync("rsa", {
      modulusLength: 1024,
      publicKeyEncoding: { type: "spki", format: "der" },
      privateKeyEncoding: { type: "pkcs8", format: "pem" },
    })

    const requests: HttpRequest[] = []
    let loggedIn = false
    const fetchWithJar = vi.fn(async (_jar: CookieJar, req: HttpRequest): Promise<HttpResponse> => {
      requests.push(req)
      if (req.url.endsWith("/ic-web/auth/userInfo")) {
        if (!loggedIn) {
          return jsonResponse(req.url, { code: 300, message: "未登录" })
        }
        return jsonResponse(req.url, {
          code: 0,
          data: {
            uuid: "u-acc",
            accNo: 493031,
            logonName: "20260001",
            trueName: "张三",
            token: "seat-api-token",
          },
        })
      }
      if (req.url.includes("/ic-web/auth/address")) {
        return jsonResponse(req.url, {
          code: 0,
          data: "http://seat.ysu.edu.cn/authcenter/toLoginPage?redirectUrl=http%3A%2F%2Fseat.ysu.edu.cn%2Fic-web%2F%2Fauth%2Ftoken%3Fuuid%3Du1&typeCode=4&extInfo=u1",
        })
      }
      if (req.url.includes("/authcenter/toLoginPage")) {
        return textResponse(req.url, "", 302, {
          location:
            "https://cer.ysu.edu.cn/authserver/login?service=http%3A%2F%2Fseat.ysu.edu.cn%2Fauthcenter%2FdoAuth%2F0123456789abcdef",
        })
      }
      if (req.url.includes("/authcenter/doAuth/0123456789abcdef")) {
        return textResponse(
          req.url,
          `<script>location.href="http://seat.ysu.edu.cn/ic-web//auth/token?uuid=u1&uniToken=tok-xyz"</script>`,
          200
        )
      }
      if (req.url.includes("/ic-web//auth/token")) {
        loggedIn = true
        return textResponse(req.url, "", 302, {
          location: "https://seat.ysu.edu.cn/?casRedirect=%252FotherWebApp%252F4",
        })
      }
      if (req.url.endsWith("/ic-web/login/publicKey")) {
        return jsonResponse(req.url, {
          code: 0,
          data: { publicKey: publicKey.toString("base64"), nonceStr: "abcd" },
        })
      }
      if (req.url.endsWith("/ic-web/reserve/seat")) {
        const body = JSON.parse(String(req.body ?? "{}"))
        expect(body.resvDev).toEqual([0])
        expect(body.appAccNo).toBe(493031)
        expect(body.encryptVlaue).toBeTruthy()
        expect(body.resvDevEncrypts).toHaveLength(1)
        expect(req.headers?.token).toBe("seat-api-token")
        return jsonResponse(req.url, { code: 0, message: "预约成功", data: {} })
      }
      throw new Error(`Unexpected request: ${req.url}`)
    })

    const transport: SeatTransport = {
      createCookieJar: createStubJar,
      fetchWithJar,
    }
    const acquireServiceTicket = vi.fn(async (serviceUrl: string) => ({
      ticket: "ST-123-ciapserver2",
      redirectUrl: `${serviceUrl}?ticket=ST-123-ciapserver2`,
    }))

    const client = new LibrarySeatClient(transport, () => ({ acquireServiceTicket }))
    await client.reserveSeat({
      devId: 1081,
      beginTime: "2026-12-01 14:00:00",
      endTime: "2026-12-01 16:00:00",
    })

    expect(acquireServiceTicket).toHaveBeenCalledWith(
      "http://seat.ysu.edu.cn/authcenter/doAuth/0123456789abcdef"
    )
    expect(requests.some((r) => r.url.includes("/ic-web//auth/token?uuid=u1&uniToken=tok-xyz"))).toBe(
      true
    )
  })

  it("classifies resvStatus bitmasks and computes available actions", () => {
    const upcoming = {
      resvStatus: RESV_STATUS_FLAG.CREATED | RESV_STATUS_FLAG.NOT_STARTED | RESV_STATUS_FLAG.APPROVED,
      classKind: 8,
    }
    expect(classifyReservationPhase(upcoming.resvStatus)).toBe("notStarted")
    expect(isActiveReservation(upcoming)).toBe(true)
    expect(getReservationActions(upcoming)).toEqual({
      canCancel: true,
      canTempLeave: false,
      canExpand: false,
      canEndReserve: false,
      canEndAhead: false,
    })

    const checkedIn = {
      resvStatus:
        RESV_STATUS_FLAG.CREATED |
        RESV_STATUS_FLAG.STARTED |
        RESV_STATUS_FLAG.CHECKED_IN |
        RESV_STATUS_FLAG.APPROVED,
      classKind: 8,
    }
    expect(classifyReservationPhase(checkedIn.resvStatus)).toBe("checkedIn")
    expect(getReservationActions(checkedIn)).toEqual({
      canCancel: false,
      canTempLeave: true,
      canExpand: true,
      canEndReserve: true,
      canEndAhead: false,
    })

    const violated = {
      resvStatus: RESV_STATUS_FLAG.CREATED | RESV_STATUS_FLAG.VIOLATION | RESV_STATUS_FLAG.ENDED,
      classKind: 8,
    }
    expect(classifyReservationPhase(violated.resvStatus)).toBe("violation")
    expect(isActiveReservation(violated)).toBe(false)
  })

  it("evaluates seat visual availability against requested time window", () => {
    const baseSeat = {
      onlyView: false,
      openStart: "08:00",
      openEnd: "22:30",
      openTimes: [{ openStartTime: "08:00", openEndTime: "22:30" }],
      resvInfo: [
        {
          devId: 1081,
          resvId: 1,
          uuid: "u1",
          resvStatus: 1093,
          startTime: "2026-12-01 13:00:00",
          endTime: "2026-12-01 17:00:00",
        },
      ],
    }

    expect(evaluateSeatState(baseSeat, "09:00", "12:00")).toBe("free")
    expect(evaluateSeatState(baseSeat, "12:00", "15:00")).toBe("partial")
    expect(evaluateSeatState(baseSeat, "13:00", "17:00")).toBe("occupied")
    expect(evaluateSeatState(baseSeat, "07:00", "09:00")).toBe("unavailable")
    expect(evaluateSeatState({ ...baseSeat, onlyView: true }, "09:00", "12:00")).toBe("viewOnly")
  })

  it("evaluates study room slot conflicts, rule limits, and contiguous free slots", () => {
    const room = {
      openStart: "08:00",
      openEnd: "22:00",
      resvRule: {
        classKind: 1,
        minResvTime: 60,
        maxResvTime: 240,
        timeInterval: 10,
        earlyInTime: 15,
        cancelTime: 15,
      },
      resvInfo: [
        {
          devId: 715,
          resvId: 10,
          uuid: "r1",
          resvStatus: 1027,
          startTime: "2026-12-01 14:00:00",
          endTime: "2026-12-01 16:00:00",
        },
        {
          devId: 715,
          resvId: 11,
          uuid: "r2",
          resvStatus: 1027,
          startTime: "2026-12-01 19:00:00",
          endTime: "2026-12-01 21:30:00",
        },
      ],
    }
    const fakeNow = new Date("2026-12-01T11:25:00")

    expect(evaluateStudyRoomSlot(room, "2026-12-01", "12:00", "14:00", fakeNow).available).toBe(true)
    expect(evaluateStudyRoomSlot(room, "2026-12-01", "13:00", "15:00", fakeNow)).toMatchObject({
      available: false,
      reason: "conflict",
    })
    expect(evaluateStudyRoomSlot(room, "2026-12-01", "09:00", "11:00", fakeNow)).toMatchObject({
      available: false,
      reason: "past",
    })
    expect(evaluateStudyRoomSlot(room, "2026-12-01", "16:00", "16:30", fakeNow)).toMatchObject({
      available: false,
      reason: "tooShort",
    })
    expect(evaluateStudyRoomSlot(room, "2026-12-02", "08:00", "13:00", fakeNow)).toMatchObject({
      available: false,
      reason: "tooLong",
    })

    const freeToday = computeStudyRoomFreeSlots(room, "2026-12-01", fakeNow)
    expect(freeToday.map((s) => `${s.startLabel}-${s.endLabel}`)).toEqual([
      "11:30-14:00",
      "16:00-19:00",
    ])
  })

  it("normalizes millisecond timestamps and formatted strings safely for reservation display", () => {
    const startMs = new Date("2026-12-01T16:40:00").getTime()
    const endMs = new Date("2026-12-01T18:40:00").getTime()
    expect(normalizeSeatDateTime(startMs)).toBe("2026-12-01 16:40:00")
    expect(normalizeSeatDateTime(String(startMs))).toBe("2026-12-01 16:40:00")
    expect(formatShortDateTimeRange(startMs, endMs)).toBe("12-01 16:40–18:40")
    expect(formatShortDateTimeRange("2026-12-01 16:40:00", "2026-12-01 18:40:00")).toBe(
      "12-01 16:40–18:40"
    )
  })

  it("searches study room members via /ic-web/account/getMembers and flags disabled accounts", async () => {
    const fetchWithJar = vi.fn(async (_jar: CookieJar, req: HttpRequest): Promise<HttpResponse> => {
      if (req.url.endsWith("/ic-web/auth/userInfo")) {
        return jsonResponse(req.url, {
          code: 0,
          data: {
            uuid: "u-acc",
            accNo: 493031,
            logonName: "20260001",
            trueName: "张三",
            token: "seat-api-token",
          },
        })
      }
      if (req.url.includes("/ic-web/account/getMembers")) {
        expect(req.url).toContain("key=202600")
        expect(req.url).toContain("page=1&pageNum=10")
        return jsonResponse(req.url, {
          code: 0,
          data: [
            { accNo: 493032, logonName: "20260002", trueName: "李四", localstatus: 1, status: 1 },
            { accNo: 493033, logonName: "20260003", trueName: "王五", localstatus: 2, status: 1 },
          ],
        })
      }
      throw new Error(`Unexpected request: ${req.url}`)
    })

    const client = new LibrarySeatClient({ createCookieJar: createStubJar, fetchWithJar }, () => ({
      acquireServiceTicket: async () => ({ ticket: "ST", redirectUrl: "" }),
    }))

    const members = await client.searchMembers("202600")
    expect(members).toEqual([
      { accNo: 493032, logonName: "20260002", trueName: "李四", disabled: false },
      { accNo: 493033, logonName: "20260003", trueName: "王五", disabled: true },
    ])
  })
})
