import { Bell, Bird, User } from "lucide-react"
import {
  createObservableSource,
  definePlugin,
  validatePluginManifest,
} from "@orahako/sdk"
import manifest from "./manifest.json"
import { SkbirdClient, type SkbirdConfig } from "./client"
import { fetchImageBlob } from "./http"
import { skbirdDictionary } from "./i18n"
import {
  createSkbirdFeedStateStore,
  type SkbirdFeedIdentity,
  type SkbirdFeedSnapshot,
} from "./feed-state"
import { createSkbirdUnreadSync } from "./unread"
import { skbirdConfigStore, type SkbirdConfigStoreInstance } from "./store"
import type { SkbirdMediaAccess } from "./components/skbird-image"
import {
  createSkbirdMessagesBadge,
  SkbirdHeaderAction,
  type SkbirdHeaderActionInject,
} from "./navigation"
import {
  SkbirdIndexPage,
  type SkbirdIndexInject,
  type SkbirdIndexPageProps,
} from "./pages/index"
import { SkbirdThreadPage, type SkbirdThreadInject } from "./pages/thread"
import { SkbirdMessagesPage, type SkbirdMessagesInject } from "./pages/messages"
import { SkbirdMePage, type SkbirdMeInject } from "./pages/me"
import { SkbirdSettingsPage, type SkbirdSettingsInject } from "./pages/settings"

export const SKBIRD_PLUGIN_ID = "orahako.skbird"

interface RefreshChannel {
  register(handler: () => Promise<void>): () => void
  trigger(): Promise<void>
}

function createRefreshChannel(): RefreshChannel {
  let current: (() => Promise<void>) | null = null
  return {
    register(handler) {
      current = handler
      return () => {
        if (current === handler) current = null
      }
    },
    async trigger() {
      await current?.()
    },
  }
}

export type {
  SkbirdConfigStoreInstance,
  SkbirdHeaderActionInject,
  SkbirdIndexInject,
  SkbirdIndexPageProps,
  SkbirdMediaAccess,
  SkbirdMeInject,
  SkbirdMessagesInject,
  SkbirdSettingsInject,
  SkbirdThreadInject,
}

export default definePlugin({
  manifest: validatePluginManifest(manifest),
  inject: ["ui", "slots", "router", "i18n", "http", "storage", "native"] as const,
  apply(ctx) {
    const { ui, slots, router, i18n, http, storage, native } = ctx
    i18n.register(skbirdDictionary)

    const configStore: SkbirdConfigStoreInstance = skbirdConfigStore.create(storage)
    const unread = createObservableSource(0)
    const feedState = createSkbirdFeedStateStore()
    const indexRefresh = createRefreshChannel()
    const threadRefresh = createRefreshChannel()
    const messagesRefresh = createRefreshChannel()
    const meRefresh = createRefreshChannel()

    const getClient = (): SkbirdClient | null => {
      const config = configStore.source.getSnapshot()
      return config.token ? new SkbirdClient(http, config) : null
    }

    const media: SkbirdMediaAccess = {
      fetchImage: (url) => fetchImageBlob(http, url),
      isNative: native.isNative,
      saveImage: (blob, fileName) => native.saveImage(blob, fileName),
    }

    const pageHref = (page: string, params?: Record<string, string>): string =>
      router.href({ pluginId: SKBIRD_PLUGIN_ID, pageId: page, params })
    const openPage = (page: string, params?: Record<string, string>): void => {
      router.push({ pluginId: SKBIRD_PLUGIN_ID, pageId: page, params })
    }

    const refreshUnread = createSkbirdUnreadSync({
      getConfig: () => configStore.source.getSnapshot(),
      request: (config) => new SkbirdClient(http, config).unreadNum(),
      publish: (count) => unread.set(count),
    })

    const syncUnread = (): void => {
      if (!configStore.hydrated.getSnapshot()) return
      if (!configStore.source.getSnapshot().token) {
        unread.set(0)
        return
      }
      void refreshUnread()
    }
    const unsubscribeConfig = configStore.source.subscribe(syncUnread)
    const unsubscribeHydrated = configStore.hydrated.subscribe(syncUnread)
    syncUnread()

    ui.registerPage(
      {
        id: "index",
        title: "森空鸟",
        titleKey: "skbird.title",
        requiresProvider: false,
        dictionary: skbirdDictionary,
        store: configStore,
        ...({ pullRefresh: { onRefresh: () => indexRefresh.trigger() } } as Record<string, unknown>),
        inject: (): SkbirdIndexInject => ({
          hooks: {
            hydrated: configStore.hydrated,
            unread,
          },
          getClient,
          media,
          pageHref,
          openPage,
          readFeedState: (identity: SkbirdFeedIdentity) => feedState.read(identity),
          writeFeedState: (identity: SkbirdFeedIdentity, snapshot: SkbirdFeedSnapshot) =>
            feedState.write(identity, snapshot),
          refreshUnread,
          registerRefresh: indexRefresh.register,
        }),
      },
      SkbirdIndexPage
    )
    ui.registerPage(
      {
        id: "thread",
        title: "帖子详情",
        titleKey: "skbird.threadTitle",
        parent: "index",
        requiresProvider: false,
        dictionary: skbirdDictionary,
        store: configStore,
        ...({ pullRefresh: { onRefresh: () => threadRefresh.trigger() } } as Record<string, unknown>),
        inject: (): SkbirdThreadInject => ({
          hooks: {
            hydrated: configStore.hydrated,
            location: router.current,
          },
          getClient,
          media,
          openSettings: () => openPage("settings"),
          readThreadSnapshot: (id) => {
            const { token, deviceId, alias } = configStore.source.getSnapshot()
            return feedState
              .read({ token, deviceId, alias })
              ?.threads.find((thread) => thread.threadId === id)
          },
          registerRefresh: threadRefresh.register,
        }),
      },
      SkbirdThreadPage
    )
    ui.registerPage(
      {
        id: "messages",
        title: "消息",
        titleKey: "skbird.messagesTitle",
        parent: "index",
        requiresProvider: false,
        dictionary: skbirdDictionary,
        store: configStore,
        ...({ pullRefresh: { onRefresh: () => messagesRefresh.trigger() } } as Record<
          string,
          unknown
        >),
        inject: (): SkbirdMessagesInject => ({
          hooks: {
            hydrated: configStore.hydrated,
          },
          getClient,
          media,
          setUnread: (count) => unread.set(count),
          openSettings: () => openPage("settings"),
          registerRefresh: messagesRefresh.register,
        }),
      },
      SkbirdMessagesPage
    )
    ui.registerPage(
      {
        id: "me",
        title: "我的",
        titleKey: "skbird.meTitle",
        parent: "index",
        requiresProvider: false,
        dictionary: skbirdDictionary,
        store: configStore,
        ...({ pullRefresh: { onRefresh: () => meRefresh.trigger() } } as Record<string, unknown>),
        inject: (): SkbirdMeInject => ({
          hooks: {
            hydrated: configStore.hydrated,
          },
          getClient,
          media,
          openSettings: () => openPage("settings"),
          registerRefresh: meRefresh.register,
        }),
      },
      SkbirdMePage
    )
    ui.registerPage(
      {
        id: "settings",
        title: "森空鸟设置",
        titleKey: "skbird.settingsTitle",
        parent: "index",
        requiresProvider: false,
        dictionary: skbirdDictionary,
        store: configStore,
        inject: (): SkbirdSettingsInject => ({
          hooks: {
            hydrated: configStore.hydrated,
          },
          createClient: (config: SkbirdConfig) => new SkbirdClient(http, config),
        }),
      },
      SkbirdSettingsPage
    )

    ui.registerNavigation({
      id: "skbird",
      title: "森空鸟",
      titleKey: "skbird.nav",
      page: "index",
      icon: Bird,
      group: "extras",
    })
    ui.registerNavigation({
      id: "home",
      title: "森空鸟",
      titleKey: "skbird.nav",
      page: "index",
      icon: Bird,
      scope: "plugin",
      order: 0,
    })
    ui.registerNavigation({
      id: "messages",
      title: "消息",
      titleKey: "skbird.messagesTitle",
      page: "messages",
      icon: Bell,
      badge: createSkbirdMessagesBadge(unread),
      scope: "plugin",
      order: 10,
    })
    ui.registerNavigation({
      id: "me",
      title: "我的",
      titleKey: "skbird.meTitle",
      page: "me",
      icon: User,
      scope: "plugin",
      order: 20,
    })

    slots.inject("shell.header.actions", () =>
      slots.register(
        {
          id: "skbird-header-actions",
          slot: "shell.header.actions",
          dictionary: skbirdDictionary,
          inject: (): SkbirdHeaderActionInject => ({
            hooks: {
              location: router.current,
            },
            pluginId: SKBIRD_PLUGIN_ID,
            openSettings: () => openPage("settings"),
          }),
        },
        SkbirdHeaderAction
      )
    )

    ctx.effect(() => () => {
      unsubscribeConfig()
      unsubscribeHydrated()
      configStore.dispose()
    })
  },
})
