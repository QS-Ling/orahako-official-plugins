import { AirVent } from "lucide-react"
import {
  createObservableSource,
  definePlugin,
  validatePluginManifest,
  type ObservableSource,
} from "@orahako/sdk"
import type { SessionService } from "@orahako/academic-sdk"
import type { MeterData, MeterHttp } from "./client"
import { meterDictionary, type MeterDictionary } from "./dictionary"
import manifest from "./manifest.json"
import {
  MeterHeaderActions,
  MeterPage,
  type MeterHeaderActionsInject,
  type MeterPageInject,
  type MeterPageProps,
} from "./page"
import {
  MeterSettingsPage,
  type MeterSettingsPageInject,
  type MeterSettingsPageProps,
} from "./settings-page"
import "./slots"
import {
  createMeterController,
  meterRoomStore,
  type MeterController,
  type MeterQueryFailure,
  type MeterQuerySnapshot,
  type MeterRoomHistoryItem,
  type MeterRoomStoreInstance,
  type MeterRoomStoreState,
  type SessionAccountSnapshot,
} from "./store"
import {
  type DayUse,
  type MeterDevice,
  type MeterOverview,
  type MeterRoom,
  type RechargeRecord,
} from "./types"

export const METER_PLUGIN_ID = "ysu.meter"

export type {
  DayUse,
  MeterController,
  MeterData,
  MeterDevice,
  MeterDictionary,
  MeterHttp,
  MeterHeaderActionsInject,
  MeterOverview,
  MeterPageInject,
  MeterPageProps,
  MeterQueryFailure,
  MeterQuerySnapshot,
  MeterRoom,
  MeterRoomHistoryItem,
  MeterRoomStoreInstance,
  MeterRoomStoreState,
  MeterSettingsPageInject,
  MeterSettingsPageProps,
  RechargeRecord,
  SessionAccountSnapshot,
}

const FALLBACK_SESSION_SNAPSHOT: SessionAccountSnapshot = {
  hasHydrated: true,
  username: null,
}

const STATIC_FALLBACK_SESSION_SOURCE: ObservableSource<SessionAccountSnapshot> =
  createObservableSource(FALLBACK_SESSION_SNAPSHOT)

export const meterPlugin = definePlugin({
  manifest: validatePluginManifest(manifest),
  inject: ["ui", "slots", "router", "i18n", "storage", "http"] as const,
  optionalInject: ["session"] as const,
  apply(ctx) {
    const { ui, slots, router, i18n, storage, http } = ctx
    i18n.register(meterDictionary)

    // Fixed for this plugin generation: a session replacement restarts the
    // plugin, so the controller and page injection never bind to a stale service.
    const session: SessionService | undefined = ctx.session
    const sessionSource: ObservableSource<SessionAccountSnapshot> =
      session?.state ?? STATIC_FALLBACK_SESSION_SOURCE

    const roomStore = meterRoomStore.create(storage)
    const controller = createMeterController({
      roomStore,
      http,
      getSessionAccount: () => session?.getSnapshot() ?? FALLBACK_SESSION_SNAPSHOT,
      subscribeSession: (listener) => (session ? session.subscribe(listener) : () => {}),
    })

    const openSettings = (): void => {
      router.push({ pluginId: METER_PLUGIN_ID, pageId: "settings" })
    }

    ui.registerPage(
      {
        id: "index",
        route: "meter",
        title: "空调电费",
        titleKey: "meter.title",
        requiresProvider: false,
        dictionary: meterDictionary,
        store: roomStore,
        pullRefresh: { onRefresh: () => controller.refresh() },
        inject: (): MeterPageInject => ({
          hooks: {
            storeHydrated: roomStore.hydrated,
            session: sessionSource,
            meter: controller.query,
          },
          openSettings,
          refresh: () => controller.refresh(),
        }),
      },
      MeterPage
    )

    ui.registerPage(
      {
        id: "settings",
        title: "房间与账号",
        titleKey: "meter.settingsTitle",
        parent: "index",
        requiresProvider: false,
        dictionary: meterDictionary,
        store: roomStore,
        inject: (): MeterSettingsPageInject => ({
          hooks: {
            session: sessionSource,
            meter: controller.query,
          },
          queryAccount: (account: string, roomverify?: string) =>
            controller.queryAccount(account, roomverify),
          selectRoom: (roomverify: string) => controller.selectRoom(roomverify),
        }),
      },
      MeterSettingsPage
    )

    slots.inject("shell.header.actions", () =>
      slots.register(
        {
          id: "meter-header-actions",
          slot: "shell.header.actions",
          dictionary: meterDictionary,
          inject: (): MeterHeaderActionsInject => ({
            hooks: {
              location: router.current,
            },
            pluginId: METER_PLUGIN_ID,
            openSettings,
          }),
        },
        MeterHeaderActions
      )
    )

    ui.registerNavigation({
      id: "meter",
      title: "空调电费",
      titleKey: "meter.nav",
      page: "index",
      icon: AirVent,
      group: "fees",
      order: 30,
    })

    ctx.effect(() => () => {
      controller.dispose()
      roomStore.dispose()
    })
  },
})

export default meterPlugin
