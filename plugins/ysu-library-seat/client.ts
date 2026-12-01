/**
 * Protocol client for YSU Library Shared Space (`https://seat.ysu.edu.cn`).
 *
 * Uses the active provider's `cas` slice to acquire a one-time CAS service
 * ticket (`ST-...`) without accessing the underlying `CASTGC` cookie directly.
 */
import type { CookieJar, HttpRequest, HttpResponse } from "@orahako/sdk"
import { encryptSeatPayload } from "./crypto"
import {
  normalizeSeatDateTime,
  type LibraryCreditOverview,
  type LibraryCreditRecord,
  type LibraryPunishItem,
  type LibraryReservation,
  type LibrarySeatSummary,
  type ReservationDevInfo,
  type ReservationMemberInfo,
  type SeatDevice,
  type SeatMemberOption,
  type SeatMenuFloor,
  type SeatOpenScopeItem,
  type SeatUserInfo,
  type StudyRoomDevice,
  type StudyRoomKind,
  type StudyRoomLab,
} from "./types"

const SEAT_ORIGIN = "https://seat.ysu.edu.cn"
const API_PREFIX = `${SEAT_ORIGIN}/ic-web`
const FINAL_ADDRESS = "https://seat.ysu.edu.cn?casRedirect=%252FotherWebApp%252F4"
const ERR_PAGE_URL = "https://seat.ysu.edu.cn/#/error"
const DEFAULT_NEED_STATUS = 8582 // 2|4|128|256|8192

export interface CasTicketAcquirer {
  acquireServiceTicket(serviceUrl: string): Promise<{
    readonly ticket: string
    readonly redirectUrl: string
  }>
}

export interface SeatTransport {
  createCookieJar(): CookieJar
  fetchWithJar(jar: CookieJar, request: HttpRequest): Promise<HttpResponse>
}

export class SeatApiError extends Error {
  constructor(
    readonly code: number,
    message: string
  ) {
    super(message)
    this.name = "SeatApiError"
  }
}

interface SeatEnvelope<T = unknown> {
  readonly code?: number
  readonly message?: string
  readonly data?: T
}

function upgradeToHttps(url: string): string {
  if (url.startsWith("http://seat.ysu.edu.cn")) {
    return `https://${url.slice("http://".length)}`
  }
  return url
}

function headerValue(headers: Readonly<Record<string, string | string[]>>, name: string): string | undefined {
  const lower = name.toLowerCase()
  for (const [k, v] of Object.entries(headers)) {
    if (k.toLowerCase() === lower) {
      return Array.isArray(v) ? v[0] : v
    }
  }
  return undefined
}

/**
 * Extracts the `/ic-web//auth/token?uuid=...&uniToken=...` URL from the HTML
 * page returned by `seat.ysu.edu.cn/authcenter/doAuth/<32hex>?ticket=ST-...`.
 */
export function extractTokenRedirectUrl(html: string): string | null {
  // Match absolute or relative token URL (preserving literal double slash).
  const absoluteMatch =
    /https?:\/\/seat\.ysu\.edu\.cn\/ic-web\/{1,2}auth\/token\?[^"'`\s<>]+/i.exec(html)
  if (absoluteMatch) {
    return upgradeToHttps(absoluteMatch[0].replace(/&amp;/g, "&"))
  }

  const relativeMatch = /\/ic-web\/{1,2}auth\/token\?[^"'`\s<>]+/i.exec(html)
  if (relativeMatch) {
    return `${SEAT_ORIGIN}${relativeMatch[0].replace(/&amp;/g, "&")}`
  }

  // Fallback: extract uuid & uniToken from inline script variables or form inputs.
  const uuidMatch = /uuid["'\s:=]+([A-Za-z0-9-]{8,})/i.exec(html)
  const uniTokenMatch = /uniToken["'\s:=]+([A-Za-z0-9._-]{8,})/i.exec(html)
  if (uuidMatch?.[1] && uniTokenMatch?.[1]) {
    return `${SEAT_ORIGIN}/ic-web//auth/token?uuid=${encodeURIComponent(uuidMatch[1])}&uniToken=${encodeURIComponent(uniTokenMatch[1])}`
  }

  return null
}

function asArray<T>(value: unknown): T[] {
  return Array.isArray(value) ? (value as T[]) : []
}

function asRecord(value: unknown): Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : {}
}

function bytesToBase64(bytes: Uint8Array): string {
  let bin = ""
  const chunkSize = 0x8000
  for (let i = 0; i < bytes.length; i += chunkSize) {
    bin += String.fromCharCode(...bytes.subarray(i, i + chunkSize))
  }
  return btoa(bin)
}

export class LibrarySeatClient {
  private jar: CookieJar
  private userInfo: SeatUserInfo | null = null
  private inflightLogin: Promise<SeatUserInfo> | null = null
  private sessionGeneration = 0
  private readonly roomMapCache = new Map<number, string | null>()

  constructor(
    private readonly transport: SeatTransport,
    private readonly getCasAcquirer: () => CasTicketAcquirer
  ) {
    this.jar = transport.createCookieJar()
  }

  resetSession(): void {
    this.sessionGeneration += 1
    this.jar = this.transport.createCookieJar()
    this.userInfo = null
    this.inflightLogin = null
  }

  getCachedUser(): SeatUserInfo | null {
    return this.userInfo
  }

  private async fetchRaw(request: HttpRequest): Promise<HttpResponse> {
    return this.transport.fetchWithJar(this.jar, {
      timeoutMs: 20_000,
      ...request,
    })
  }

  private async parseEnvelope<T>(resp: HttpResponse): Promise<SeatEnvelope<T>> {
    const text = await resp.text()
    try {
      return JSON.parse(text) as SeatEnvelope<T>
    } catch {
      throw new SeatApiError(resp.status || -1, `Invalid JSON response (HTTP ${resp.status})`)
    }
  }

  /**
   * Ensures an authenticated `seat.ysu.edu.cn` session (`ic-cookie` + `token`)
   * via CAS service ticket exchange (`seat-cas-sso.md` §3).
   */
  async ensureSession(forceRefresh = false): Promise<SeatUserInfo> {
    if (!forceRefresh && this.userInfo) {
      return this.userInfo
    }
    if (this.inflightLogin) {
      return this.inflightLogin
    }

    const generation = this.sessionGeneration
    const loginPromise = (async (): Promise<SeatUserInfo> => {
      // 1. Check if existing jar cookies are already valid
      if (!forceRefresh) {
        const probeResp = await this.fetchRaw({
          method: "GET",
          url: `${API_PREFIX}/auth/userInfo`,
          redirect: "follow",
          headers: { lan: "1" },
        })
        const probe = await this.parseEnvelope<SeatUserInfo>(probeResp)
        if (probe.code === 0 && probe.data && probe.data.accNo) {
          if (this.sessionGeneration === generation) {
            this.userInfo = probe.data
          }
          return probe.data
        }
      }

      // 2. Request authcenter/toLoginPage URL
      const addressParams = new URLSearchParams({
        finalAddress: FINAL_ADDRESS,
        errPageUrl: ERR_PAGE_URL,
        manager: "false",
        consoleType: "16",
        typeCode: "4",
      })
      const addrResp = await this.fetchRaw({
        method: "GET",
        url: `${API_PREFIX}/auth/address?${addressParams.toString()}`,
        redirect: "follow",
        headers: { lan: "1" },
      })
      const addrEnv = await this.parseEnvelope<string>(addrResp)
      if (addrEnv.code !== 0 || typeof addrEnv.data !== "string" || !addrEnv.data) {
        throw new SeatApiError(addrEnv.code ?? -1, addrEnv.message || "Failed to get CAS auth URL")
      }

      // 3. Hit authcenter/toLoginPage (manual redirect) to receive UNI_AUTH_JSESSIONID & CAS service URL
      const toLoginUrl = upgradeToHttps(addrEnv.data)
      const toLoginResp = await this.fetchRaw({
        method: "GET",
        url: toLoginUrl,
        redirect: "manual",
      })
      const casLocation = headerValue(toLoginResp.headers, "location")
      if (!casLocation) {
        throw new SeatApiError(toLoginResp.status, "toLoginPage did not redirect to CAS")
      }
      const casUrl = new URL(casLocation, toLoginUrl)
      const serviceUrl = casUrl.searchParams.get("service")
      if (!serviceUrl) {
        throw new SeatApiError(toLoginResp.status, "CAS redirect missing service parameter")
      }

      // 4. Exchange one-time CAS service ticket via ysu-provider's CasSlice
      const casAcquirer = this.getCasAcquirer()
      const { redirectUrl } = await casAcquirer.acquireServiceTicket(serviceUrl)

      // 5. Deliver ticket to seat.ysu.edu.cn/authcenter/doAuth/<32hex>?ticket=ST-...
      const doAuthUrl = upgradeToHttps(redirectUrl)
      const doAuthResp = await this.fetchRaw({
        method: "GET",
        url: doAuthUrl,
        redirect: "follow",
      })
      const doAuthHtml = await doAuthResp.text()
      const tokenUrl = extractTokenRedirectUrl(doAuthHtml)
      if (!tokenUrl) {
        throw new SeatApiError(doAuthResp.status, "Failed to extract uniToken redirect from doAuth")
      }

      // 6. Hit /ic-web//auth/token?uuid=...&uniToken=... to establish ic-cookie
      await this.fetchRaw({
        method: "GET",
        url: tokenUrl,
        redirect: "manual",
      })

      // 7. Fetch userInfo to verify login & retrieve API token + accNo
      const infoResp = await this.fetchRaw({
        method: "GET",
        url: `${API_PREFIX}/auth/userInfo`,
        redirect: "follow",
        headers: { lan: "1" },
      })
      const infoEnv = await this.parseEnvelope<SeatUserInfo>(infoResp)
      if (infoEnv.code !== 0 || !infoEnv.data || !infoEnv.data.accNo) {
        throw new SeatApiError(infoEnv.code ?? 300, infoEnv.message || "Library SSO login failed")
      }

      if (this.sessionGeneration === generation) {
        this.userInfo = infoEnv.data
      }
      return infoEnv.data
    })()

    this.inflightLogin = loginPromise
    try {
      return await loginPromise
    } finally {
      if (this.inflightLogin === loginPromise) {
        this.inflightLogin = null
      }
    }
  }

  private async apiRequest<T>(
    method: "GET" | "POST",
    path: string,
    body?: unknown
  ): Promise<T> {
    for (let attempt = 0; attempt < 2; attempt += 1) {
      const user = await this.ensureSession(attempt > 0)
      const headers: Record<string, string> = {
        lan: "1",
        ...(user.token ? { token: user.token } : {}),
        ...(body !== undefined ? { "Content-Type": "application/json;charset=UTF-8" } : {}),
      }
      const resp = await this.fetchRaw({
        method,
        url: `${API_PREFIX}${path}`,
        redirect: "follow",
        headers,
        ...(body !== undefined ? { body: JSON.stringify(body) } : {}),
      })
      const env = await this.parseEnvelope<T>(resp)
      if (env.code === 300 && attempt === 0) {
        this.userInfo = null
        continue
      }
      if (env.code !== 0) {
        throw new SeatApiError(env.code ?? -1, env.message || `API error (${env.code})`)
      }
      return env.data as T
    }
    throw new SeatApiError(300, "Session expired")
  }

  async getSeatSummary(): Promise<LibrarySeatSummary> {
    const data = asRecord(await this.apiRequest<unknown>("GET", "/seatDevice/resvStatus"))
    return {
      available: Number(data.available ?? 0),
      used: Number(data.used ?? 0),
    }
  }

  async getPublicConfig(): Promise<Record<string, string>> {
    const raw = await this.apiRequest<unknown>("GET", "/sysConfig/public")
    const result: Record<string, string> = {}
    if (Array.isArray(raw)) {
      for (const item of raw) {
        const rec = asRecord(item)
        if (typeof rec.sysKey === "string") {
          result[rec.sysKey] = String(rec.sysValue ?? "")
        }
      }
    } else {
      const rec = asRecord(raw)
      for (const [k, v] of Object.entries(rec)) {
        result[k] = String(v ?? "")
      }
    }
    return result
  }

  async getSeatMenu(): Promise<SeatMenuFloor[]> {
    return asArray<SeatMenuFloor>(await this.apiRequest<unknown>("GET", "/seatMenu"))
  }

  async getSeatOpenScope(roomId: number): Promise<SeatOpenScopeItem[]> {
    return asArray<SeatOpenScopeItem>(
      await this.apiRequest<unknown>("GET", `/seatRoom/openScope?roomId=${roomId}`)
    )
  }

  async getSeats(roomId: number, compactYmd: string): Promise<SeatDevice[]> {
    return asArray<SeatDevice>(
      await this.apiRequest<unknown>(
        "GET",
        `/reserve?roomIds=${roomId}&resvDates=${encodeURIComponent(compactYmd)}&sysKind=8`
      )
    )
  }

  /**
   * Fetches the official floor-plan background image for `roomId` via
   * `GET /ic-web/sysInfo?sysType=2&sysValue=<roomId>&sysKind=16` and loads the
   * image bytes through the authenticated transport as a cached data URL.
   */
  async getRoomMapDataUrl(roomId: number): Promise<string | null> {
    if (this.roomMapCache.has(roomId)) {
      return this.roomMapCache.get(roomId) ?? null
    }
    try {
      const info = asRecord(
        await this.apiRequest<unknown>("GET", `/sysInfo?sysType=2&sysValue=${roomId}&sysKind=16`)
      )
      const content = typeof info.content === "string" ? info.content.trim() : ""
      if (!content) {
        this.roomMapCache.set(roomId, null)
        return null
      }
      const imageUrl = content.startsWith("http://") || content.startsWith("https://")
        ? upgradeToHttps(content)
        : `${API_PREFIX}/${content.replace(/^\/+/, "")}`
      const user = await this.ensureSession()
      const resp = await this.fetchRaw({
        method: "GET",
        url: imageUrl,
        redirect: "follow",
        responseType: "arraybuffer",
        headers: {
          lan: "1",
          ...(user.token ? { token: user.token } : {}),
        },
      })
      if (resp.status < 200 || resp.status >= 300) {
        return null
      }
      const buf = await resp.arrayBuffer()
      if (!buf || buf.byteLength === 0) return null
      const contentType =
        headerValue(resp.headers, "content-type")?.split(";")[0]?.trim() || "image/png"
      const dataUrl = `data:${contentType};base64,${bytesToBase64(new Uint8Array(buf))}`
      this.roomMapCache.set(roomId, dataUrl)
      return dataUrl
    } catch {
      return null
    }
  }

  async getDeviceTips(params: {
    readonly devId: number
    readonly classKind: number
    readonly resvRuleId?: number
    readonly chooseBeginTime: string
  }): Promise<string | null> {
    const qs = new URLSearchParams({
      devId: String(params.devId),
      classKind: String(params.classKind),
      ...(params.resvRuleId !== undefined ? { resvRuleId: String(params.resvRuleId) } : {}),
      chooseBeginTime: params.chooseBeginTime,
      isConsole: "false",
    })
    const data = await this.apiRequest<unknown>("GET", `/device/tips?${qs.toString()}`)
    return typeof data === "string" && data.trim() ? data.trim() : null
  }

  async getPublicKey(): Promise<{ readonly publicKey: string; readonly nonceStr: string }> {
    const data = asRecord(await this.apiRequest<unknown>("GET", "/login/publicKey"))
    const publicKey = typeof data.publicKey === "string" ? data.publicKey : ""
    if (!publicKey) {
      throw new SeatApiError(-1, "Missing RSA publicKey from server")
    }
    return {
      publicKey,
      nonceStr: typeof data.nonceStr === "string" ? data.nonceStr : "",
    }
  }

  async reserveSeat(input: {
    readonly devId: number
    readonly beginTime: string
    readonly endTime: string
    readonly memo?: string
    readonly captcha?: string
  }): Promise<void> {
    const user = await this.ensureSession()
    const { publicKey } = await this.getPublicKey()
    const { encryptVlaue, resvDevEncrypts } = await encryptSeatPayload(input.devId, publicKey)

    await this.apiRequest<unknown>("POST", "/reserve/seat", {
      sysKind: 8,
      appAccNo: user.accNo,
      memberKind: 1,
      resvMember: [user.accNo],
      resvBeginTime: input.beginTime,
      resvEndTime: input.endTime,
      testName: "",
      captcha: input.captcha ?? "",
      resvProperty: 0,
      resvDev: [0],
      encryptVlaue,
      resvDevEncrypts,
      memo: input.memo ?? "",
    })
  }

  async getRoomMenu(): Promise<StudyRoomKind[]> {
    return asArray<StudyRoomKind>(await this.apiRequest<unknown>("GET", "/roomMenu"))
  }

  async getRoomLabs(kindId: number): Promise<StudyRoomLab[]> {
    return asArray<StudyRoomLab>(
      await this.apiRequest<unknown>("GET", `/lab/devKindLabs?classKind=1&kindIds=${kindId}`)
    )
  }

  async searchMembers(key: string): Promise<SeatMemberOption[]> {
    const trimmed = key.trim()
    if (!trimmed) return []
    const qs = new URLSearchParams({
      key: trimmed,
      page: "1",
      pageNum: "10",
    })
    const raw = asArray<unknown>(
      await this.apiRequest<unknown>("GET", `/account/getMembers?${qs.toString()}`)
    )
    return raw
      .map((item): SeatMemberOption | null => {
        const rec = asRecord(item)
        const accNo = Number(rec.accNo ?? 0)
        if (!accNo) return null
        return {
          accNo,
          logonName: String(rec.logonName ?? accNo),
          ...(typeof rec.trueName === "string" && rec.trueName.trim()
            ? { trueName: rec.trueName.trim() }
            : {}),
          disabled: Number(rec.localstatus) === 2 || Number(rec.status) === 2,
        }
      })
      .filter((m): m is SeatMemberOption => m !== null)
  }

  async getStudyRooms(params: {
    readonly kindId: number
    readonly compactYmd: string
    readonly labId?: number
  }): Promise<StudyRoomDevice[]> {
    const qs = new URLSearchParams({
      sysKind: "1",
      resvDates: params.compactYmd,
      page: "1",
      pageSize: "30",
      kindIds: String(params.kindId),
      labId: params.labId !== undefined ? String(params.labId) : "",
    })
    return asArray<StudyRoomDevice>(await this.apiRequest<unknown>("GET", `/reserve?${qs.toString()}`))
  }

  async reserveStudyRoom(input: {
    readonly devId: number
    readonly beginTime: string
    readonly endTime: string
    readonly topic: string
    readonly members?: readonly number[]
    readonly memo?: string
    readonly captcha?: string
  }): Promise<void> {
    const user = await this.ensureSession()
    const resvMember =
      input.members && input.members.length > 0 ? [...input.members] : [user.accNo]
    await this.apiRequest<unknown>("POST", "/reserve", {
      sysKind: 1,
      appAccNo: user.accNo,
      memberKind: resvMember.length > 1 ? 2 : 1,
      resvBeginTime: input.beginTime,
      resvEndTime: input.endTime,
      testName: input.topic,
      resvKind: 2,
      resvProperty: 0,
      appUrl: "",
      resvMember,
      resvDev: [input.devId],
      memo: input.memo ?? "",
      captcha: input.captcha ?? "",
      addServices: [],
    })
  }

  async getMyReservations(params: {
    readonly beginDate: string
    readonly endDate: string
    readonly needStatus?: number
    readonly page?: number
    readonly pageNum?: number
  }): Promise<LibraryReservation[]> {
    const qs = new URLSearchParams({
      beginDate: params.beginDate,
      endDate: params.endDate,
      needStatus: String(params.needStatus ?? DEFAULT_NEED_STATUS),
      page: String(params.page ?? 1),
      pageNum: String(params.pageNum ?? 20),
      orderKey: "gmt_create",
      orderModel: "desc",
    })
    const rawList = asArray<unknown>(
      await this.apiRequest<unknown>("GET", `/reserve/resvInfo?${qs.toString()}`)
    )
    return rawList.map((item): LibraryReservation => {
      const rec = asRecord(item)
      const latestCheckIn = normalizeSeatDateTime(rec.latestCheckInTime)
      const tempLeaveEnd = normalizeSeatDateTime(rec.tempLeaveEndTime)
      return {
        uuid: String(rec.uuid ?? ""),
        resvId: Number(rec.resvId ?? 0),
        resvStatus: Number(rec.resvStatus ?? 0),
        classKind: Number(rec.classKind ?? 8),
        appAccNo: Number(rec.appAccNo ?? 0),
        resvBeginTime: normalizeSeatDateTime(rec.resvBeginTime),
        resvEndTime: normalizeSeatDateTime(rec.resvEndTime),
        testName: rec.testName != null ? String(rec.testName) : null,
        resvDevInfoList: asArray<ReservationDevInfo>(rec.resvDevInfoList),
        resvMemberInfoList: asArray<ReservationMemberInfo>(rec.resvMemberInfoList),
        latestCheckInTime: latestCheckIn || null,
        tempLeaveEndTime: tempLeaveEnd || null,
        endEarly: Boolean(rec.endEarly),
      }
    })
  }

  async cancelReservation(uuid: string): Promise<void> {
    await this.apiRequest<unknown>("POST", "/reserve/delete", { uuid })
  }

  async endReservation(resvId: number): Promise<void> {
    await this.apiRequest<unknown>("POST", "/reserve/endReserve", { resvId })
  }

  async endReservationAhead(uuid: string): Promise<void> {
    await this.apiRequest<unknown>("POST", "/reserve/endAhaed", { uuid })
  }

  async tempLeaveSeat(resvId: number): Promise<string | null> {
    const data = await this.apiRequest<unknown>("POST", "/seatOperation/tempLeave", { resvId })
    return data !== null && data !== undefined ? String(data) : null
  }

  async getExpandDurations(resvId: number): Promise<number[]> {
    const raw = await this.apiRequest<unknown>(
      "GET",
      `/reserve/time/expand/duration?resvId=${resvId}`
    )
    return asArray<unknown>(raw)
      .map((item) => Number(item))
      .filter((n) => Number.isFinite(n) && n > 0)
  }

  async expandReservation(resvId: number, duration: number): Promise<void> {
    await this.apiRequest<unknown>("POST", "/reserve/time/expand", { resvId, duration })
  }

  async getCreditOverview(): Promise<LibraryCreditOverview> {
    const [recordsRes, punishRes, surplusRes] = await Promise.allSettled([
      this.apiRequest<unknown>("GET", "/creditRec/getOwn?page=1&pageNum=15"),
      this.apiRequest<unknown>("GET", "/reserve/punishInfo"),
      this.apiRequest<unknown>("GET", "/creditPunishRec/surPlus"),
    ])

    const records =
      recordsRes.status === "fulfilled" ? asArray<LibraryCreditRecord>(recordsRes.value) : []
    const punishInfo =
      punishRes.status === "fulfilled" ? asArray<LibraryPunishItem>(punishRes.value) : []
    const surplus: Record<string, number> = {}
    if (surplusRes.status === "fulfilled") {
      for (const [k, v] of Object.entries(asRecord(surplusRes.value))) {
        const num = Number(v)
        if (Number.isFinite(num)) surplus[k] = num
      }
    }
    return { records, punishInfo, surplus }
  }
}
