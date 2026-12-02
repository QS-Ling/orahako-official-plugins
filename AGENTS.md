# AGENTS.md — Orahako Official Plugins

本仓库维护酸橙盒（Orahako）官方外部 API v1 插件源码、测试与打包脚本。

## 动手前必读

- **UI / 交互开发**：阅读主仓 [UI_GUIDELINES.md](../orahako/docs/UI_GUIDELINES.md)（若同级存在 `../orahako`）。
- **SDK 契约与打包规范**：阅读主仓 [packages/core/sdk/README.md](../orahako/packages/core/sdk/README.md) 或 `node_modules/@orahako/sdk/README.md`。

## 常用命令

```bash
pnpm run test                  # Vitest 单元测试
pnpm run build                 # 打包全部插件到 artifacts/
pnpm run build:plugin <name>   # 仅打包单个插件（如 skbird、ysu-library-seat）
```

## 插件开发硬约束（高频避坑）

1. **`manifest.json` 规范**：
   - 必须声明 `"apiVersion": 1`。
   - 原生能力必须带 `native.` 前缀（如 `"native.geolocation@1"`，禁止裸写 `"geolocation@1"`）。
   - 插件访问的外部域名必须在 `"hosts"` 中声明（用于安装确认与详情页展示）。
   - 准备发布新版本时，必须递增 `manifest.json` 的 `version`。
2. **`defineStore` 精确签名**：
   - 使用 `init: () => ({ ... })`、`persist: { key, mode: "local" | "secure" }` 与对象形态 `actions`；**不要**写成 `initialState`。
3. **`slots.inject` 回调无参数**：
   - 写法为 `ctx.slots.inject("slot.name", () => { ctx.slots.register(...) })`，不要假设回调会传入 `slotCtx`。
4. **UI 与壳层适配**（详见主仓 `docs/UI_GUIDELINES.md`）：
   - 常规表面走语义 Token，避免写死 `bg-white` / `text-black` 与“卡片套卡片”。
   - 优先使用 `ResponsiveSelect`、`ResponsiveModal`、`GroupedList`，页面级刷新通过 `ui.registerPage({ pullRefresh })` 声明，由宿主 Shell 按端形态统一呈现（移动端下拉 / 桌面端顶栏；手势冲突页可设 `gesture: false`）。
   - 全屏视图与底部浮层需使用 `--safe-area-inset-top` / `--safe-area-inset-bottom` / `--mobile-bottom-nav-height` 避让 Android 状态栏与底部导航栏。
   - 总览挂件默认只做状态速览与轻跳转；React Hooks 均须写在 early `return` 之前。
5. **触感克制**：
   - 仅在抽屉开合、列表触顶/触底、开关切换、长按/拖拽起手、关键确认/拒绝时触发 `useHaptics()`；普通切页与进详情默认不震。

## 提交与发布红线

- 只暂存自己改动的文件，不要把未完成的实验插件或无关改动混进提交。
- 提交前必须通过 `pnpm run test` 与受影响插件的 `pnpm run build:plugin <name>`。
- 禁止提交 `artifacts/` 打包产物。
- **批量打发布 tag 时，单次 `git push` 不得超过 3 个 tag**（GitHub Actions 限制：单次推送超过 3 个 tag 时不会触发任何 `on: push` workflow）；建议逐个推送，若已一次推送多个导致未触发，可用 `gh workflow run release-plugin.yml --ref <tag> -f tag=<tag>` 补触发。
