import { CheckCircle2, ClipboardList, ShieldAlert } from "lucide-react"
import { useCallback, useEffect, useState } from "react"
import { toast } from "sonner"
import type { DerivedComponentProps, SlotComponent } from "@orahako/sdk"
import {
  Badge,
  Button,
  Drawer,
  DrawerContent,
  DrawerDescription,
  DrawerHeader,
  DrawerTitle,
  Empty,
  EmptyDescription,
  EmptyHeader,
  EmptyMedia,
  EmptyTitle,
  GroupedList,
  SettingsSection,
  Skeleton,
} from "@orahako/ui-primitives"
import type { LibrarySeatController } from "../controller"
import type { LibrarySeatDictionary } from "../i18n"
import {
  classifyReservationPhase,
  formatShortDateTimeRange,
  formatYmd,
  getReservationActions,
  isActiveReservation,
  normalizeSeatDateTime,
  type LibraryCreditOverview,
  type LibraryReservation,
} from "../types"

export interface LibraryMinePageInject {
  readonly controller: LibrarySeatController
  readonly registerRefresh: (handler: () => Promise<void>) => () => void
}

export type LibraryMinePageProps = DerivedComponentProps<
  Record<string, never>,
  LibrarySeatDictionary,
  undefined,
  undefined,
  LibraryMinePageInject
>

function dateWithOffset(days: number): Date {
  const d = new Date()
  d.setDate(d.getDate() + days)
  return d
}

function shortRange(begin: unknown, end: unknown): string {
  return formatShortDateTimeRange(begin, end)
}

export const LibraryMinePage: SlotComponent<LibraryMinePageProps> = (props) => {
  const { t, controller, registerRefresh } = props

  const [authError, setAuthError] = useState<string | null>(null)
  const [reservations, setReservations] = useState<LibraryReservation[]>([])
  const [creditOverview, setCreditOverview] = useState<LibraryCreditOverview | null>(null)
  const [loading, setLoading] = useState(true)
  const [busyResvId, setBusyResvId] = useState<number | null>(null)
  const [expandTarget, setExpandTarget] = useState<{
    resv: LibraryReservation
    durations: number[]
  } | null>(null)

  const loadMine = useCallback(async () => {
    if (!controller.isAuthenticated()) {
      setAuthError(t("auth.loginRequired"))
      setLoading(false)
      return
    }
    if (!controller.hasCasSlice()) {
      setAuthError(t("auth.casUnavailable"))
      setLoading(false)
      return
    }
    setLoading(true)
    setAuthError(null)
    try {
      const begin = dateWithOffset(-6)
      const end = dateWithOffset(2)
      const [resvList, credit] = await Promise.all([
        controller.client.getMyReservations({
          beginDate: formatYmd(begin),
          endDate: formatYmd(end),
          page: 1,
          pageNum: 20,
        }),
        controller.client.getCreditOverview(),
      ])
      setReservations(resvList)
      setCreditOverview(credit)
    } catch (e) {
      setAuthError(e instanceof Error ? e.message : String(e))
    } finally {
      setLoading(false)
    }
  }, [controller, t])

  useEffect(() => {
    void loadMine()
  }, [loadMine])

  useEffect(() => {
    return registerRefresh(async () => {
      await Promise.allSettled([loadMine(), controller.refreshOverview(true)])
    })
  }, [controller, loadMine, registerRefresh])

  async function runAction(
    resv: LibraryReservation,
    action: "cancel" | "tempLeave" | "endReserve" | "endAhead"
  ): Promise<void> {
    setBusyResvId(resv.resvId)
    try {
      if (action === "cancel") {
        await controller.client.cancelReservation(resv.uuid)
      } else if (action === "tempLeave") {
        await controller.client.tempLeaveSeat(resv.resvId)
      } else if (action === "endReserve") {
        await controller.client.endReservation(resv.resvId)
      } else {
        await controller.client.endReservationAhead(resv.uuid)
      }
      toast.success(t(`mine.actionSuccess.${action}`))
      await Promise.all([loadMine(), controller.refreshOverview(true)])
    } catch (e) {
      toast.error(e instanceof Error ? e.message : String(e))
    } finally {
      setBusyResvId(null)
    }
  }

  async function openExpand(resv: LibraryReservation): Promise<void> {
    setBusyResvId(resv.resvId)
    try {
      const durations = await controller.client.getExpandDurations(resv.resvId)
      if (durations.length === 0) {
        toast.info(t("mine.noExpandOptions"))
        return
      }
      setExpandTarget({ resv, durations })
    } catch (e) {
      toast.error(e instanceof Error ? e.message : String(e))
    } finally {
      setBusyResvId(null)
    }
  }

  async function confirmExpand(duration: number): Promise<void> {
    if (!expandTarget) return
    setBusyResvId(expandTarget.resv.resvId)
    try {
      await controller.client.expandReservation(expandTarget.resv.resvId, duration)
      toast.success(t("mine.actionSuccess.expand"))
      setExpandTarget(null)
      await Promise.all([loadMine(), controller.refreshOverview(true)])
    } catch (e) {
      toast.error(e instanceof Error ? e.message : String(e))
    } finally {
      setBusyResvId(null)
    }
  }

  if (loading && reservations.length === 0) {
    return <Skeleton className="h-44 w-full rounded-2xl" />
  }

  if (authError && reservations.length === 0) {
    return (
      <Empty>
        <EmptyHeader>
          <EmptyMedia variant="icon">
            <ClipboardList />
          </EmptyMedia>
          <EmptyTitle>{t("tabs.mine")}</EmptyTitle>
          <EmptyDescription>{authError}</EmptyDescription>
        </EmptyHeader>
        <Button variant="outline" onClick={() => void loadMine()}>
          {t("auth.retry")}
        </Button>
      </Empty>
    )
  }

  const activeList = reservations.filter(isActiveReservation)
  const historyList = reservations.filter((r) => !isActiveReservation(r))

  return (
    <div className="flex flex-col gap-5">
      <SettingsSection title={t("mine.activeSection")}>
        {activeList.length === 0 ? (
          <p className="px-1 text-xs text-muted-foreground">{t("overview.noActive")}</p>
        ) : (
          <GroupedList inset="edge">
            {activeList.map((resv) => {
              const phase = classifyReservationPhase(resv.resvStatus)
              const avail = getReservationActions(resv)
              const isBusy = busyResvId === resv.resvId
              return (
                <div key={resv.resvId} className="flex flex-col gap-2.5 px-4 py-3.5">
                  <div className="flex items-start justify-between gap-2">
                    <div className="min-w-0 flex-1">
                      <p className="truncate text-sm font-medium text-foreground">
                        {resv.resvDevInfoList[0]?.devName ?? `#${resv.resvId}`}
                      </p>
                      <p className="mt-0.5 text-xs text-muted-foreground">
                        {resv.resvDevInfoList[0]?.roomName
                          ? `${resv.resvDevInfoList[0].roomName} · `
                          : ""}
                        <span className="font-mono">
                          {shortRange(resv.resvBeginTime, resv.resvEndTime)}
                        </span>
                      </p>
                    </div>
                    <Badge variant="default" className="h-5 shrink-0 px-1.5 text-[10px]">
                      {t(`status.${phase}`)}
                    </Badge>
                  </div>

                  <div className="flex flex-wrap gap-1.5">
                    {avail.canCancel && (
                      <Button
                        size="sm"
                        variant="outline"
                        disabled={isBusy}
                        onClick={() => void runAction(resv, "cancel")}
                      >
                        {t("mine.actions.cancel")}
                      </Button>
                    )}
                    {avail.canTempLeave && (
                      <Button
                        size="sm"
                        variant="secondary"
                        disabled={isBusy}
                        onClick={() => void runAction(resv, "tempLeave")}
                      >
                        {t("mine.actions.tempLeave")}
                      </Button>
                    )}
                    {avail.canExpand && (
                      <Button
                        size="sm"
                        variant="secondary"
                        disabled={isBusy}
                        onClick={() => void openExpand(resv)}
                      >
                        {t("mine.actions.expand")}
                      </Button>
                    )}
                    {avail.canEndReserve && (
                      <Button
                        size="sm"
                        variant="outline"
                        disabled={isBusy}
                        onClick={() => void runAction(resv, "endReserve")}
                      >
                        {t("mine.actions.endReserve")}
                      </Button>
                    )}
                    {avail.canEndAhead && (
                      <Button
                        size="sm"
                        variant="outline"
                        disabled={isBusy}
                        onClick={() => void runAction(resv, "endAhead")}
                      >
                        {t("mine.actions.endAhead")}
                      </Button>
                    )}
                  </div>
                </div>
              )
            })}
          </GroupedList>
        )}
      </SettingsSection>

      <SettingsSection title={t("mine.historySection")}>
        {historyList.length === 0 ? (
          <p className="px-1 text-xs text-muted-foreground">{t("mine.noReservations")}</p>
        ) : (
          <GroupedList inset="edge">
            {historyList.map((resv) => {
              const phase = classifyReservationPhase(resv.resvStatus)
              return (
                <div
                  key={resv.resvId}
                  className="flex items-center justify-between gap-2 px-4 py-3"
                >
                  <div className="min-w-0 flex-1">
                    <p className="truncate text-sm font-medium text-foreground">
                      {resv.resvDevInfoList[0]?.devName ?? `#${resv.resvId}`}
                    </p>
                    <p className="mt-0.5 font-mono text-xs text-muted-foreground">
                      {shortRange(resv.resvBeginTime, resv.resvEndTime)}
                    </p>
                  </div>
                  <Badge
                    variant={phase === "violation" ? "destructive" : "secondary"}
                    className="h-5 shrink-0 px-1.5 text-[10px]"
                  >
                    {t(`status.${phase}`)}
                  </Badge>
                </div>
              )
            })}
          </GroupedList>
        )}
      </SettingsSection>

      <SettingsSection title={t("mine.creditSection")}>
        {creditOverview && creditOverview.punishInfo.length > 0 && (
          <div className="flex items-center gap-2 rounded-xl bg-amber-500/12 px-3.5 py-2.5 text-xs text-amber-700 dark:text-amber-300">
            <ShieldAlert className="size-4 shrink-0" />
            <span>{t("mine.punishWarning", { count: creditOverview.punishInfo.length })}</span>
          </div>
        )}
        {!creditOverview || creditOverview.records.length === 0 ? (
          <p className="px-1 text-xs text-muted-foreground">{t("mine.noCreditRecords")}</p>
        ) : (
          <GroupedList inset="edge">
            {creditOverview.records.map((rec, idx) => (
              <div
                key={String(rec.id ?? idx)}
                className="flex items-center justify-between gap-2 px-4 py-3 text-xs"
              >
                <div className="min-w-0 flex-1">
                  <p className="truncate font-medium text-foreground">
                    {rec.reason || rec.devName || "-"}
                  </p>
                  {rec.createTime && (
                    <p className="mt-0.5 font-mono text-muted-foreground">
                      {normalizeSeatDateTime(rec.createTime)}
                    </p>
                  )}
                </div>
                {rec.score !== undefined && (
                  <span className="font-mono font-medium text-foreground">
                    {rec.score > 0 ? `+${rec.score}` : rec.score}
                  </span>
                )}
              </div>
            ))}
          </GroupedList>
        )}
      </SettingsSection>

      {/* Expand duration Drawer */}
      <Drawer
        open={expandTarget !== null}
        onOpenChange={(open) => {
          if (!open) setExpandTarget(null)
        }}
      >
        {expandTarget && (
          <DrawerContent>
            <DrawerHeader>
              <DrawerTitle>{t("mine.expandDialogTitle")}</DrawerTitle>
              <DrawerDescription>
                {expandTarget.resv.resvDevInfoList[0]?.devName ?? `#${expandTarget.resv.resvId}`}
              </DrawerDescription>
            </DrawerHeader>
            <div className="flex flex-col gap-2 px-4 pb-6">
              {expandTarget.durations.map((mins) => (
                <Button
                  key={mins}
                  variant="outline"
                  className="justify-between"
                  disabled={busyResvId === expandTarget.resv.resvId}
                  onClick={() => void confirmExpand(mins)}
                >
                  <span>{t("mine.expandMinutes", { minutes: mins })}</span>
                  <CheckCircle2 className="size-4 text-muted-foreground" />
                </Button>
              ))}
            </div>
          </DrawerContent>
        )}
      </Drawer>
    </div>
  )
}
