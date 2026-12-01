/**
 * Data models and pure domain helpers for YSU Library Shared Space (`seat.ysu.edu.cn`).
 */

export interface SeatUserInfo {
  readonly uuid: string
  readonly accNo: number
  readonly logonName: string
  readonly trueName: string
  readonly className?: string
  readonly deptName?: string
  readonly token: string
}

export interface SeatMemberOption {
  readonly accNo: number
  readonly logonName: string
  readonly trueName?: string
  readonly disabled: boolean
}

export interface SeatMenuRoom {
  readonly id: number
  readonly name: string
  readonly totalCount: number
  readonly remainCount: number
  readonly spanDay?: boolean
  readonly property?: number
  readonly onlyUsedByDept?: boolean
}

export interface SeatMenuFloor {
  readonly id: number
  readonly name: string
  readonly totalCount: number
  readonly remainCount: number
  readonly spanDay?: boolean
  readonly children: readonly SeatMenuRoom[]
}

export interface SeatOpenScopeItem {
  readonly dayOfWeek: number
  readonly firstTime?: readonly [string, string]
}

export interface SeatResvBrief {
  readonly devId: number
  readonly resvId: number
  readonly uuid: string
  readonly resvStatus: number
  readonly startTime: string
  readonly endTime: string
  readonly title?: string | null
  readonly trueName?: string | null
  readonly logonName?: string | null
}

export interface SeatResvRule {
  readonly ruleId?: number
  readonly classKind: number
  readonly minResvTime: number
  readonly maxResvTime: number
  readonly timeInterval: number
  readonly earlyInTime: number
  readonly cancelTime: number
  readonly resvEndNewTime?: number
  readonly limit?: number
  readonly devType?: number
}

export interface SeatDevice {
  readonly devId: number
  readonly devSn: number
  readonly devName: string
  readonly coordinate: string
  readonly devStatus: number
  readonly devProp: number
  readonly kindId: number
  readonly kindName: string
  readonly roomId: number
  readonly roomName: string
  readonly labId: number
  readonly labName: string
  readonly openStart: string
  readonly openEnd: string
  readonly openState: number
  readonly onlyView: boolean
  readonly openTimes: readonly {
    readonly openStartTime: string
    readonly openEndTime: string
    readonly openLimit?: number
  }[]
  readonly resvInfo: readonly SeatResvBrief[]
  readonly resvRule?: SeatResvRule
  readonly pointSize?: Readonly<Record<string, number>>
}

export interface StudyRoomKind {
  readonly kindId: number
  readonly kindName: string
  readonly kindClass?: number
  readonly kindProp?: number
}

export interface StudyRoomLab {
  readonly labId: number
  readonly labName: string
}

export interface StudyRoomDevice {
  readonly devId: number
  readonly devName: string
  readonly roomSn?: string
  readonly minUser: number
  readonly maxUser: number
  readonly labId: number
  readonly labName: string
  readonly kindId: number
  readonly kindName: string
  readonly openStart: string
  readonly openEnd: string
  readonly openState: number
  readonly spanDay?: boolean
  readonly resvInfo: readonly SeatResvBrief[]
  readonly resvRule?: SeatResvRule
  readonly pointSize?: Readonly<Record<string, number>>
}

export interface ReservationDevInfo {
  readonly devId: number
  readonly devName: string
  readonly roomId?: number
  readonly roomName?: string
  readonly labId?: number
  readonly labName?: string
  readonly kindId?: number
  readonly kindName?: string
}

export interface ReservationMemberInfo {
  readonly accNo: number
  readonly trueName?: string
  readonly logonName?: string
  readonly kind?: number
}

export interface LibraryReservation {
  readonly uuid: string
  readonly resvId: number
  readonly resvStatus: number
  readonly classKind: number
  readonly appAccNo: number
  readonly resvBeginTime: string
  readonly resvEndTime: string
  readonly testName?: string | null
  readonly resvDevInfoList: readonly ReservationDevInfo[]
  readonly resvMemberInfoList: readonly ReservationMemberInfo[]
  readonly latestCheckInTime?: string | null
  readonly tempLeaveEndTime?: string | null
  readonly endEarly?: boolean
}

export interface LibrarySeatSummary {
  readonly available: number
  readonly used: number
}

export interface LibraryCreditRecord {
  readonly id?: string | number
  readonly reason?: string
  readonly score?: number
  readonly createTime?: string
  readonly devName?: string
  readonly roomName?: string
}

export interface LibraryPunishItem {
  readonly id?: string | number
  readonly title?: string
  readonly reason?: string
  readonly beginTime?: string
  readonly endTime?: string
}

export interface LibraryCreditOverview {
  readonly records: readonly LibraryCreditRecord[]
  readonly punishInfo: readonly LibraryPunishItem[]
  readonly surplus: Readonly<Record<string, number>>
}

export interface LibraryOverviewSnapshot {
  readonly status: "idle" | "loading" | "ready" | "unauthenticated" | "error"
  readonly summary: LibrarySeatSummary | null
  readonly activeReservations: readonly LibraryReservation[]
  readonly error: string | null
  readonly updatedAt: number | null
}

/** Bitmask flags for `resvStatus` (verified in `seat-business.md` §3.7). */
export const RESV_STATUS_FLAG = {
  CREATED: 1,
  NOT_STARTED: 2,
  STARTED: 4,
  UNPAID: 8,
  VIOLATION: 16,
  PAID: 32,
  CHECKED_IN: 64,
  ENDED: 128,
  PENDING_REVIEW: 256,
  REJECTED: 512,
  APPROVED: 1024,
  TEMP_LEAVE: 2048,
  OCCUPIED_MARK: 4096,
  PENDING_AGREE: 8192,
} as const

export type ReservationPhase =
  | "pendingReview"
  | "rejected"
  | "pendingAgree"
  | "violation"
  | "ended"
  | "tempLeave"
  | "checkedIn"
  | "started"
  | "notStarted"

export function classifyReservationPhase(resvStatus: number): ReservationPhase {
  if (resvStatus & RESV_STATUS_FLAG.VIOLATION) return "violation"
  if (resvStatus & RESV_STATUS_FLAG.REJECTED) return "rejected"
  if (resvStatus & RESV_STATUS_FLAG.ENDED) return "ended"
  if (resvStatus & RESV_STATUS_FLAG.PENDING_REVIEW) return "pendingReview"
  if (resvStatus & RESV_STATUS_FLAG.PENDING_AGREE) return "pendingAgree"
  if (resvStatus & RESV_STATUS_FLAG.TEMP_LEAVE) return "tempLeave"
  if (resvStatus & RESV_STATUS_FLAG.CHECKED_IN) return "checkedIn"
  if (resvStatus & RESV_STATUS_FLAG.STARTED) return "started"
  return "notStarted"
}

export function isActiveReservation(resv: Pick<LibraryReservation, "resvStatus">): boolean {
  const s = resv.resvStatus
  if (s & (RESV_STATUS_FLAG.ENDED | RESV_STATUS_FLAG.VIOLATION | RESV_STATUS_FLAG.REJECTED)) {
    return false
  }
  return Boolean(
    s &
      (RESV_STATUS_FLAG.NOT_STARTED |
        RESV_STATUS_FLAG.STARTED |
        RESV_STATUS_FLAG.CHECKED_IN |
        RESV_STATUS_FLAG.TEMP_LEAVE |
        RESV_STATUS_FLAG.PENDING_REVIEW |
        RESV_STATUS_FLAG.PENDING_AGREE)
  )
}

export interface ReservationActionsAvailability {
  readonly canCancel: boolean
  readonly canTempLeave: boolean
  readonly canExpand: boolean
  readonly canEndReserve: boolean
  readonly canEndAhead: boolean
}

export function getReservationActions(
  resv: Pick<LibraryReservation, "resvStatus" | "classKind">
): ReservationActionsAvailability {
  const s = resv.resvStatus
  const endedOrBroken = Boolean(
    s & (RESV_STATUS_FLAG.ENDED | RESV_STATUS_FLAG.VIOLATION | RESV_STATUS_FLAG.REJECTED)
  )
  if (endedOrBroken) {
    return {
      canCancel: false,
      canTempLeave: false,
      canExpand: false,
      canEndReserve: false,
      canEndAhead: false,
    }
  }
  const started = Boolean(s & RESV_STATUS_FLAG.STARTED)
  const checkedIn = Boolean(s & RESV_STATUS_FLAG.CHECKED_IN)
  const tempLeave = Boolean(s & RESV_STATUS_FLAG.TEMP_LEAVE)
  const notStarted = Boolean(s & RESV_STATUS_FLAG.NOT_STARTED)
  const isSeat = resv.classKind === 8

  return {
    canCancel: notStarted && !started && !checkedIn,
    canTempLeave: isSeat && checkedIn && !tempLeave,
    canExpand: checkedIn && !tempLeave,
    canEndReserve: checkedIn || started,
    canEndAhead: Boolean(s & RESV_STATUS_FLAG.PENDING_REVIEW),
  }
}

export type SeatVisualState = "free" | "partial" | "occupied" | "unavailable" | "viewOnly"

function toMinutes(timeStr: string): number {
  const parts = timeStr.trim().split(":")
  const hours = Number(parts[0] ?? 0)
  const minutes = Number(parts[1] ?? 0)
  if (!Number.isFinite(hours) || !Number.isFinite(minutes)) return 0
  return hours * 60 + minutes
}

function extractTimeMinutes(dateTimeStr: string): number {
  const match = /\b(\d{2}):(\d{2})/.exec(dateTimeStr)
  if (!match) return 0
  return Number(match[1]) * 60 + Number(match[2])
}

/**
 * Evaluates a seat's visual availability against a desired `[startHHmm, endHHmm]` window.
 */
export function evaluateSeatState(
  seat: Pick<SeatDevice, "onlyView" | "openStart" | "openEnd" | "openTimes" | "resvInfo">,
  startHHmm: string,
  endHHmm: string
): SeatVisualState {
  if (seat.onlyView) return "viewOnly"
  const reqStart = toMinutes(startHHmm)
  const reqEnd = toMinutes(endHHmm)
  if (reqEnd <= reqStart) return "unavailable"

  const openStart = seat.openTimes[0]?.openStartTime ?? seat.openStart
  const openEnd = seat.openTimes[0]?.openEndTime ?? seat.openEnd
  if (openStart && openEnd) {
    const oStart = toMinutes(openStart)
    const oEnd = toMinutes(openEnd)
    if (reqStart < oStart || reqEnd > oEnd) {
      return "unavailable"
    }
  }

  let coveredMinutes = 0
  for (const resv of seat.resvInfo) {
    if (
      resv.resvStatus &
      (RESV_STATUS_FLAG.ENDED | RESV_STATUS_FLAG.VIOLATION | RESV_STATUS_FLAG.REJECTED)
    ) {
      continue
    }
    const rStart = extractTimeMinutes(resv.startTime)
    const rEnd = extractTimeMinutes(resv.endTime)
    const overlap = Math.min(reqEnd, rEnd) - Math.max(reqStart, rStart)
    if (overlap > 0) {
      coveredMinutes += overlap
    }
  }

  if (coveredMinutes === 0) return "free"
  if (coveredMinutes >= reqEnd - reqStart) return "occupied"
  return "partial"
}

export function parseCoordinate(coordinate: string): { left: number; top: number } | null {
  const parts = coordinate.split(",")
  if (parts.length !== 2) return null
  const left = Number(parts[0])
  const top = Number(parts[1])
  if (!Number.isFinite(left) || !Number.isFinite(top)) return null
  return {
    left: Math.max(0, Math.min(100, left)),
    top: Math.max(0, Math.min(100, top)),
  }
}

export function seatHasPowerOutlet(devProp: number): boolean {
  return (devProp & 64) !== 0
}

export function shortSeatLabel(devName: string): string {
  const parts = devName.split(/[-_\s]+/).filter(Boolean)
  if (parts.length > 1) return parts[parts.length - 1]!
  const digits = /\d{2,5}$/.exec(devName)
  return digits ? digits[0] : devName
}

export function formatYmd(date: Date): string {
  const y = date.getFullYear()
  const m = String(date.getMonth() + 1).padStart(2, "0")
  const d = String(date.getDate()).padStart(2, "0")
  return `${y}-${m}-${d}`
}

/**
 * Normalizes a backend datetime value (millisecond/second timestamp or string)
 * into `"YYYY-MM-DD HH:mm:ss"` in local wall-clock time.
 */
export function normalizeSeatDateTime(value: unknown): string {
  if (value === null || value === undefined || value === "") return ""
  if (typeof value === "number" && Number.isFinite(value)) {
    const ms = value < 1e12 ? value * 1000 : value
    const d = new Date(ms)
    if (Number.isNaN(d.getTime())) return ""
    const hh = String(d.getHours()).padStart(2, "0")
    const mm = String(d.getMinutes()).padStart(2, "0")
    const ss = String(d.getSeconds()).padStart(2, "0")
    return `${formatYmd(d)} ${hh}:${mm}:${ss}`
  }
  const str = String(value).trim()
  if (/^\d{10,13}$/.test(str)) {
    return normalizeSeatDateTime(Number(str))
  }
  return str
}

export function formatShortDateTimeRange(begin: unknown, end: unknown): string {
  const bStr = normalizeSeatDateTime(begin)
  const eStr = normalizeSeatDateTime(end)
  const datePart = bStr.length >= 10 ? bStr.slice(5, 10) : ""
  const bTime = /\d{2}:\d{2}/.exec(bStr)?.[0] ?? bStr
  const eTime = /\d{2}:\d{2}/.exec(eStr)?.[0] ?? eStr
  return datePart ? `${datePart} ${bTime}–${eTime}` : `${bTime}–${eTime}`
}

export function formatShortTimeRange(begin: unknown, end: unknown): string {
  const bStr = normalizeSeatDateTime(begin)
  const eStr = normalizeSeatDateTime(end)
  const bTime = /\d{2}:\d{2}/.exec(bStr)?.[0] ?? bStr
  const eTime = /\d{2}:\d{2}/.exec(eStr)?.[0] ?? eStr
  return `${bTime} - ${eTime}`
}

export function formatCompactYmd(date: Date): string {
  return formatYmd(date).replace(/-/g, "")
}

export function roundUpToInterval(date: Date, intervalMinutes = 10): string {
  const total = date.getHours() * 60 + date.getMinutes()
  const rounded = Math.ceil(total / intervalMinutes) * intervalMinutes
  const clamped = Math.min(rounded, 22 * 60 + 30)
  const h = String(Math.floor(clamped / 60)).padStart(2, "0")
  const m = String(clamped % 60).padStart(2, "0")
  return `${h}:${m}`
}

export function addMinutesToHHmm(hhmm: string, deltaMinutes: number, maxHHmm = "22:30"): string {
  const target = Math.min(toMinutes(hhmm) + deltaMinutes, toMinutes(maxHHmm))
  const h = String(Math.floor(target / 60)).padStart(2, "0")
  const m = String(target % 60).padStart(2, "0")
  return `${h}:${m}`
}

export function minutesToHHmm(totalMinutes: number): string {
  const clamped = Math.max(0, Math.min(24 * 60, Math.round(totalMinutes)))
  const h = String(Math.floor(clamped / 60)).padStart(2, "0")
  const m = String(clamped % 60).padStart(2, "0")
  return `${h}:${m}`
}

export type StudyRoomAvailabilityReason =
  | "ok"
  | "conflict"
  | "past"
  | "outsideOpen"
  | "tooShort"
  | "tooLong"
  | "invalidRange"

export interface StudyRoomAvailability {
  readonly available: boolean
  readonly reason: StudyRoomAvailabilityReason
  readonly minMinutes: number
  readonly maxMinutes: number
}

export interface TimeSegment {
  readonly startMin: number
  readonly endMin: number
  readonly startLabel: string
  readonly endLabel: string
}

/**
 * Evaluates whether `[startHHmm, endHHmm]` on `dateYmd` can be booked for `room`,
 * checking open hours, past time (for today), rule min/max duration, and overlaps.
 */
export function evaluateStudyRoomSlot(
  room: Pick<StudyRoomDevice, "openStart" | "openEnd" | "resvInfo" | "resvRule">,
  dateYmd: string,
  startHHmm: string,
  endHHmm: string,
  now: Date = new Date()
): StudyRoomAvailability {
  const minMinutes = room.resvRule?.minResvTime ?? 60
  const maxMinutes = room.resvRule?.maxResvTime ?? 240
  const reqStart = toMinutes(startHHmm)
  const reqEnd = toMinutes(endHHmm)

  if (reqEnd <= reqStart) {
    return { available: false, reason: "invalidRange", minMinutes, maxMinutes }
  }
  const duration = reqEnd - reqStart
  if (duration < minMinutes) {
    return { available: false, reason: "tooShort", minMinutes, maxMinutes }
  }
  if (duration > maxMinutes) {
    return { available: false, reason: "tooLong", minMinutes, maxMinutes }
  }

  const openStart = toMinutes(room.openStart || "08:00")
  const openEnd = toMinutes(room.openEnd || "22:00")
  if (reqStart < openStart || reqEnd > openEnd) {
    return { available: false, reason: "outsideOpen", minMinutes, maxMinutes }
  }

  const todayYmd = formatYmd(now)
  if (dateYmd < todayYmd) {
    return { available: false, reason: "past", minMinutes, maxMinutes }
  }
  if (dateYmd === todayYmd) {
    const nowMin = now.getHours() * 60 + now.getMinutes()
    if (reqEnd <= nowMin || reqStart < nowMin - 5) {
      return { available: false, reason: "past", minMinutes, maxMinutes }
    }
  }

  for (const resv of room.resvInfo) {
    if (
      resv.resvStatus &
      (RESV_STATUS_FLAG.ENDED | RESV_STATUS_FLAG.VIOLATION | RESV_STATUS_FLAG.REJECTED)
    ) {
      continue
    }
    const rStart = extractTimeMinutes(resv.startTime)
    const rEnd = extractTimeMinutes(resv.endTime)
    if (Math.min(reqEnd, rEnd) > Math.max(reqStart, rStart)) {
      return { available: false, reason: "conflict", minMinutes, maxMinutes }
    }
  }

  return { available: true, reason: "ok", minMinutes, maxMinutes }
}

/**
 * Extracts active occupied time segments (in minutes from midnight) for a study room.
 */
export function getStudyRoomOccupiedSegments(
  room: Pick<StudyRoomDevice, "resvInfo">
): TimeSegment[] {
  const raw: { startMin: number; endMin: number }[] = []
  for (const resv of room.resvInfo) {
    if (
      resv.resvStatus &
      (RESV_STATUS_FLAG.ENDED | RESV_STATUS_FLAG.VIOLATION | RESV_STATUS_FLAG.REJECTED)
    ) {
      continue
    }
    const startMin = extractTimeMinutes(resv.startTime)
    const endMin = extractTimeMinutes(resv.endTime)
    if (endMin > startMin) {
      raw.push({ startMin, endMin })
    }
  }
  raw.sort((a, b) => a.startMin - b.startMin)
  const merged: TimeSegment[] = []
  for (const seg of raw) {
    const prev = merged[merged.length - 1]
    if (prev && seg.startMin <= prev.endMin) {
      const endMin = Math.max(prev.endMin, seg.endMin)
      merged[merged.length - 1] = {
        startMin: prev.startMin,
        endMin,
        startLabel: minutesToHHmm(prev.startMin),
        endLabel: minutesToHHmm(endMin),
      }
    } else {
      merged.push({
        startMin: seg.startMin,
        endMin: seg.endMin,
        startLabel: minutesToHHmm(seg.startMin),
        endLabel: minutesToHHmm(seg.endMin),
      })
    }
  }
  return merged
}

/**
 * Computes contiguous bookable free slots (>= `minResvTime`) for a study room on `dateYmd`.
 */
export function computeStudyRoomFreeSlots(
  room: Pick<StudyRoomDevice, "openStart" | "openEnd" | "resvInfo" | "resvRule">,
  dateYmd: string,
  now: Date = new Date()
): TimeSegment[] {
  const minMinutes = room.resvRule?.minResvTime ?? 60
  const openStart = toMinutes(room.openStart || "08:00")
  const openEnd = toMinutes(room.openEnd || "22:00")
  const todayYmd = formatYmd(now)

  let effectiveStart = openStart
  if (dateYmd < todayYmd) return []
  if (dateYmd === todayYmd) {
    const roundedNow = Math.ceil((now.getHours() * 60 + now.getMinutes()) / 10) * 10
    effectiveStart = Math.max(openStart, roundedNow)
  }
  if (effectiveStart >= openEnd) return []

  const occupied = getStudyRoomOccupiedSegments(room)
  const free: TimeSegment[] = []
  let cursor = effectiveStart

  for (const occ of occupied) {
    if (occ.endMin <= cursor) continue
    if (occ.startMin >= openEnd) break
    if (occ.startMin - cursor >= minMinutes) {
      free.push({
        startMin: cursor,
        endMin: occ.startMin,
        startLabel: minutesToHHmm(cursor),
        endLabel: minutesToHHmm(occ.startMin),
      })
    }
    cursor = Math.max(cursor, occ.endMin)
  }

  if (openEnd - cursor >= minMinutes) {
    free.push({
      startMin: cursor,
      endMin: openEnd,
      startLabel: minutesToHHmm(cursor),
      endLabel: minutesToHHmm(openEnd),
    })
  }

  return free
}
