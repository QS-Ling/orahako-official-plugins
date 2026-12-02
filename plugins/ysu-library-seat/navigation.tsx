import { RefreshCw } from "lucide-react"
import { useState } from "react"
import type {
  DerivedComponentProps,
  ObservableSource,
  RouteLocation,
  SlotComponent,
} from "@orahako/sdk"
import { Button } from "@orahako/ui-primitives"
import type { LibrarySeatDictionary } from "./i18n"

declare module "@orahako/sdk" {
  interface SlotMap {
    "shell.header.actions": { kind: "list"; owner: Record<string, never> }
  }
}

export interface LibrarySeatHeaderActionInject {
  readonly hooks: {
    readonly location: ObservableSource<RouteLocation>
  }
  readonly pluginId: string
  readonly triggerRefresh: (pageId: string) => Promise<void>
}

export type LibrarySeatHeaderActionProps = DerivedComponentProps<
  Record<string, never>,
  LibrarySeatDictionary,
  undefined,
  undefined,
  LibrarySeatHeaderActionInject
>

export const LibrarySeatHeaderAction: SlotComponent<LibrarySeatHeaderActionProps> = (props) => {
  const { t, pluginId, triggerRefresh, useLocation } = props
  const location = useLocation()
  const [refreshing, setRefreshing] = useState(false)

  const onPluginPage =
    location.pluginId === pluginId || location.route === "library-seat"
  const activePageId = location.pageId ?? "index"
  // Only the full-height seat map (`index`) lacks pull-to-refresh due to map gesture conflicts;
  // `rooms` and `mine` declare `pullRefresh` and use the host's unified refresh UI.
  if (!onPluginPage || activePageId !== "index") return null

  return (
    <Button
      type="button"
      size="icon-sm"
      variant="ghost"
      disabled={refreshing}
      aria-label={t("mine.refresh")}
      onClick={() => {
        setRefreshing(true)
        void triggerRefresh(activePageId).finally(() => setRefreshing(false))
      }}
    >
      <RefreshCw className={`size-4 ${refreshing ? "animate-spin" : ""}`} />
    </Button>
  )
}
