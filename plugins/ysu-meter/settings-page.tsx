import { useEffect, useRef, useState } from "react"
import { Check, RotateCcw, Search, Trash2 } from "lucide-react"
import {
  type DerivedComponentProps,
  type ObservableSource,
  type SlotComponent,
  type Translator,
} from "@orahako/sdk"
import {
  Button,
  Card,
  CardContent,
  cn,
  GroupedList,
  Input,
  SettingsSection,
} from "@orahako/ui-primitives"
import type { MeterDictionary } from "./dictionary"
import type {
  MeterQueryFailure,
  MeterQuerySnapshot,
  MeterRoomStoreInstance,
  SessionAccountSnapshot,
} from "./store"

export interface MeterSettingsPageInject {
  readonly hooks: {
    readonly session: ObservableSource<SessionAccountSnapshot>
    readonly meter: ObservableSource<MeterQuerySnapshot>
  }
  readonly queryAccount: (account: string, roomverify?: string) => Promise<void>
  readonly selectRoom: (roomverify: string) => Promise<void>
}

export type MeterSettingsPageProps = DerivedComponentProps<
  Record<string, never>,
  MeterDictionary,
  undefined,
  MeterRoomStoreInstance,
  MeterSettingsPageInject
>

function formatFailure(failure: MeterQueryFailure, t: Translator<MeterDictionary>): string {
  if (failure.kind === "not_bound") {
    return t("meter.notBound")
  }
  return t("meter.loadFailed", { message: failure.message })
}

export const MeterSettingsPage: SlotComponent<MeterSettingsPageProps> = (props) => {
  const { t, useStore, actions, queryAccount, selectRoom } = props
  const session = props.useSession()
  const meterState = props.useMeter()

  const selectedAccount = useStore((s) => s.selectedAccount)
  const selectedRoomverify = useStore((s) => s.selectedRoomverify ?? "")
  const history = useStore((s) => s.history)
  const sessionUsername = session.username?.trim() ?? ""
  const effectiveAccount = selectedAccount.trim() || sessionUsername
  const activeRoomverify =
    meterState.account === effectiveAccount
      ? (meterState.data?.room.roomverify ?? selectedRoomverify.trim())
      : selectedRoomverify.trim()

  const [draftAccount, setDraftAccount] = useState<string>(effectiveAccount)
  const prevEffectiveRef = useRef<string>(effectiveAccount)

  useEffect(() => {
    if (prevEffectiveRef.current !== effectiveAccount) {
      prevEffectiveRef.current = effectiveAccount
      setDraftAccount(effectiveAccount)
    }
  }, [effectiveAccount])

  const loading = meterState.isLoading
  const rooms = meterState.account === effectiveAccount ? (meterState.data?.rooms ?? []) : []
  const errorText = meterState.error ? formatFailure(meterState.error, t) : null
  const canRestoreSession = Boolean(sessionUsername && effectiveAccount !== sessionUsername)

  const handleSearch = (): void => {
    const trimmed = draftAccount.trim()
    if (!trimmed) return
    void queryAccount(trimmed)
  }

  return (
    <div className="mx-auto flex w-full max-w-2xl flex-col gap-5" data-meter-settings-page="">
      <SettingsSection title={t("meter.accountSectionTitle")}>
        <Card>
          <CardContent className="flex flex-col gap-3">
            <p className="text-xs text-muted-foreground">{t("meter.accountSectionDesc")}</p>
            <div className="flex items-center gap-2">
              <Input
                name="meter-account"
                value={draftAccount}
                onChange={(event) => setDraftAccount(event.target.value)}
                placeholder={t("meter.accountPlaceholder")}
                onKeyDown={(event) => {
                  if (event.key === "Enter") {
                    handleSearch()
                  }
                }}
              />
              <Button
                type="button"
                onClick={handleSearch}
                disabled={loading || draftAccount.trim().length === 0}
              >
                <Search data-icon="inline-start" className="size-4" />
                {t("meter.queryButton")}
              </Button>
            </div>
            {canRestoreSession ? (
              <div className="flex items-center">
                <Button
                  type="button"
                  variant="ghost"
                  size="sm"
                  className="-ml-2 h-8 text-xs text-muted-foreground"
                  disabled={loading}
                  onClick={() => {
                    setDraftAccount(sessionUsername)
                    void queryAccount(sessionUsername)
                  }}
                >
                  <RotateCcw data-icon="inline-start" className="size-3.5" />
                  {t("meter.restoreSessionAccount", { account: sessionUsername })}
                </Button>
              </div>
            ) : null}
            {errorText ? <p className="text-xs text-destructive">{errorText}</p> : null}
          </CardContent>
        </Card>
      </SettingsSection>

      {rooms.length > 0 ? (
        <SettingsSection title={t("meter.boundRoomsTitle")}>
          <GroupedList inset="edge">
            {rooms.map((room) => {
              const isSelected = room.roomverify === activeRoomverify
              return (
                <button
                  key={room.roomverify}
                  type="button"
                  disabled={loading}
                  onClick={() => void selectRoom(room.roomverify)}
                  className={cn(
                    "flex w-full items-center gap-3 px-4 py-3 text-left transition-colors hover:bg-muted/50",
                    loading && "opacity-60"
                  )}
                >
                  <div className="flex min-w-0 flex-1 flex-col gap-0.5">
                    <span className="truncate text-[15px] font-medium text-foreground">
                      {room.roomFullName || room.roomverify}
                    </span>
                    {room.accountNum ? (
                      <span className="text-xs text-muted-foreground tabular-nums">
                        {t("meter.accountNumLabel", { num: room.accountNum })}
                      </span>
                    ) : null}
                  </div>
                  {isSelected ? <Check className="size-4 shrink-0 text-primary" /> : null}
                </button>
              )
            })}
          </GroupedList>
        </SettingsSection>
      ) : null}

      {history.length > 0 ? (
        <SettingsSection title={t("meter.historyLabel")}>
          <GroupedList inset="edge">
            {history.map((item) => {
              const isActive =
                item.account === effectiveAccount &&
                (!activeRoomverify || !item.roomverify || item.roomverify === activeRoomverify)
              const displayLabel = item.roomFullName || item.account
              return (
                <div
                  key={`${item.account}::${item.roomverify}`}
                  className="flex items-center gap-2 px-4 py-2.5"
                >
                  <button
                    type="button"
                    disabled={loading}
                    onClick={() => {
                      setDraftAccount(item.account)
                      void queryAccount(item.account, item.roomverify)
                    }}
                    className="flex min-w-0 flex-1 items-center gap-3 py-0.5 text-left"
                  >
                    <div className="flex min-w-0 flex-1 flex-col gap-0.5">
                      <span className="truncate text-[15px] font-medium text-foreground">
                        {displayLabel}
                      </span>
                      <span className="text-xs text-muted-foreground tabular-nums">
                        {item.account}
                      </span>
                    </div>
                    {isActive ? <Check className="size-4 shrink-0 text-primary" /> : null}
                  </button>
                  <Button
                    type="button"
                    variant="ghost"
                    size="icon-sm"
                    aria-label={t("meter.removeHistory", { name: displayLabel })}
                    onClick={() => actions.removeRoom(item.account, item.roomverify)}
                    className="shrink-0 text-muted-foreground hover:text-destructive"
                  >
                    <Trash2 className="size-4" />
                  </Button>
                </div>
              )
            })}
          </GroupedList>
        </SettingsSection>
      ) : null}
    </div>
  )
}
