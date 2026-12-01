import "@orahako/academic-sdk"
import { Armchair, ClipboardList, DoorOpen } from "lucide-react"
import { definePlugin, validatePluginManifest } from "@orahako/sdk"
import { createLibrarySeatController } from "./controller"
import { librarySeatDictionary, type LibrarySeatDictionary } from "./i18n"
import manifest from "./manifest.json"
import {
  LibrarySeatHeaderAction,
  type LibrarySeatHeaderActionInject,
  type LibrarySeatHeaderActionProps,
} from "./navigation"
import { LibrarySeatsPage, type LibrarySeatsPageInject, type LibrarySeatsPageProps } from "./pages/index"
import { LibraryMinePage, type LibraryMinePageInject, type LibraryMinePageProps } from "./pages/mine"
import { LibraryRoomsPage, type LibraryRoomsPageInject, type LibraryRoomsPageProps } from "./pages/rooms"
import {
  librarySeatPreferencesStore,
  type LibrarySeatPreferencesStoreInstance,
} from "./store"
import {
  LIBRARY_SEAT_WIDGET_ID,
  LibrarySeatOverviewWidget,
  type LibrarySeatWidgetInject,
  type LibrarySeatWidgetProps,
} from "./widget"

export const LIBRARY_SEAT_PLUGIN_ID = "ysu.library-seat"

export type {
  LibraryMinePageInject,
  LibraryMinePageProps,
  LibraryRoomsPageInject,
  LibraryRoomsPageProps,
  LibrarySeatDictionary,
  LibrarySeatHeaderActionInject,
  LibrarySeatHeaderActionProps,
  LibrarySeatPreferencesStoreInstance,
  LibrarySeatsPageInject,
  LibrarySeatsPageProps,
  LibrarySeatWidgetInject,
  LibrarySeatWidgetProps,
}

type OverviewServiceWithRefresh = {
  registerWidget: NonNullable<import("@orahako/academic-sdk").OverviewService["registerWidget"]>
  onRefresh?: (handler: () => void | Promise<void>) => () => void
}

function createRefreshChannel() {
  let current: (() => Promise<void>) | null = null
  return {
    register(handler: () => Promise<void>): () => void {
      current = handler
      return () => {
        if (current === handler) current = null
      }
    },
    async trigger(): Promise<void> {
      await current?.()
    },
  }
}

export default definePlugin({
  manifest: validatePluginManifest(manifest),
  inject: ["ui", "slots", "router", "i18n", "storage", "provider", "session"] as const,
  optionalInject: ["overview"] as const,
  apply(ctx) {
    const { ui, slots, router, i18n, storage, provider, session } = ctx
    const overview = ctx.overview as OverviewServiceWithRefresh | undefined

    i18n.register(librarySeatDictionary)

    const prefsStore = librarySeatPreferencesStore.create(storage)
    const controller = createLibrarySeatController({ session, provider, storage })
    const seatsRefresh = createRefreshChannel()
    const roomsRefresh = createRefreshChannel()
    const mineRefresh = createRefreshChannel()

    ctx.effect(() => () => {
      controller.dispose()
      prefsStore.dispose()
    })

    // Page 1: Full-height interactive seat map (no pullRefresh to avoid map gesture conflicts)
    ui.registerPage(
      {
        id: "index",
        route: "library-seat",
        title: "图书馆座位",
        titleKey: "title",
        requiresProvider: true,
        dictionary: librarySeatDictionary,
        store: prefsStore,
        inject: (): LibrarySeatsPageInject => ({
          controller,
          registerRefresh: seatsRefresh.register,
        }),
      },
      LibrarySeatsPage
    )

    // Page 2: Study rooms
    ui.registerPage(
      {
        id: "rooms",
        title: "研讨间",
        titleKey: "tabs.rooms",
        requiresProvider: true,
        dictionary: librarySeatDictionary,
        pullRefresh: {
          onRefresh: () => roomsRefresh.trigger(),
        },
        inject: (): LibraryRoomsPageInject => ({
          controller,
          registerRefresh: roomsRefresh.register,
        }),
      },
      LibraryRoomsPage
    )

    // Page 3: My reservations & credit
    ui.registerPage(
      {
        id: "mine",
        title: "我的预约",
        titleKey: "tabs.mine",
        requiresProvider: true,
        dictionary: librarySeatDictionary,
        pullRefresh: {
          onRefresh: () => mineRefresh.trigger(),
        },
        inject: (): LibraryMinePageInject => ({
          controller,
          registerRefresh: mineRefresh.register,
        }),
      },
      LibraryMinePage
    )

    // Global entry in "extras" navigation group
    ui.registerNavigation({
      id: "library-seat",
      title: "图书馆座位",
      titleKey: "nav",
      page: "index",
      icon: Armchair,
      group: "extras",
      order: 40,
    })

    // Plugin-scoped bottom navigation bar (replaces top tabs, matching skbird)
    ui.registerNavigation({
      id: "seats",
      title: "座位预约",
      titleKey: "tabs.seats",
      page: "index",
      icon: Armchair,
      scope: "plugin",
      order: 0,
    })
    ui.registerNavigation({
      id: "rooms",
      title: "研讨间",
      titleKey: "tabs.rooms",
      page: "rooms",
      icon: DoorOpen,
      scope: "plugin",
      order: 10,
    })
    ui.registerNavigation({
      id: "mine",
      title: "我的预约",
      titleKey: "tabs.mine",
      page: "mine",
      icon: ClipboardList,
      scope: "plugin",
      order: 20,
    })

    // Unified top-right refresh action in shell header
    slots.inject("shell.header.actions", () =>
      slots.register(
        {
          id: "library-seat-header-actions",
          slot: "shell.header.actions",
          dictionary: librarySeatDictionary,
          inject: (): LibrarySeatHeaderActionInject => ({
            hooks: {
              location: router.current,
            },
            pluginId: LIBRARY_SEAT_PLUGIN_ID,
            triggerRefresh: async (pageId: string) => {
              if (pageId === "rooms") {
                await roomsRefresh.trigger()
              } else if (pageId === "mine") {
                await mineRefresh.trigger()
              } else {
                await seatsRefresh.trigger()
              }
            },
          }),
        },
        LibrarySeatHeaderAction
      )
    )

    // Full-width content-region overview status card (read-only status, no action buttons)
    overview?.registerWidget(
      {
        id: LIBRARY_SEAT_WIDGET_ID,
        title: "图书馆座位",
        titleKey: "widgetTitle",
        description: "当前图书馆座位预约状态与进度展示",
        descriptionKey: "widgetDesc",
        icon: Armchair,
        region: "content",
        defaultVisible: true,
        order: 35,
        dictionary: librarySeatDictionary,
        inject: (): LibrarySeatWidgetInject => ({
          hooks: {
            overview: controller.overview,
          },
          refresh: (force) => controller.refreshOverview(force),
          openMine: () => router.push({ pluginId: LIBRARY_SEAT_PLUGIN_ID, pageId: "mine" }),
          openSeats: () => router.push({ pluginId: LIBRARY_SEAT_PLUGIN_ID, pageId: "index" }),
        }),
      },
      LibrarySeatOverviewWidget
    )

    overview?.onRefresh?.(() => controller.refreshOverview(true))
  },
})
