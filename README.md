# Cuepin

一款面向 macOS 和 Windows 的本地优先桌面笔记应用，融合 Notes、Stickies 和 Teleprompter。

> **Write it. Pin it. Say it.** 记下来，钉在桌面，自然地说出来。

当前处于预发布开发阶段。正式发布前仍需确认 Bundle ID、最低系统版本以及商标和名称可用性。

## 功能概览

### Notes

- 类似 macOS Notes 的三栏布局
- 文件夹与笔记的创建、重命名、移动、删除和恢复
- 最近删除与永久删除
- Tiptap 富文本编辑、自动保存和本地持久化
- 置顶、搜索、排序和中间栏右键菜单
- 简体中文、繁体中文、日语和英语界面
- 浅色、深色及跟随系统外观

### Stickies

- 将单篇 Note 打开为独立桌面便签
- 将整个文件夹打开为 Sticky Group
- 便签置顶、拖动、调整尺寸及折叠为仅标题模式
- 每篇 Note 独立保存 Sticky 颜色
- Notes 列表和编辑器顶部显示、设置 Sticky 颜色
- Sticky Group 支持排序、全部折叠和收起为 Header
- Notes、Sticky 与 Sticky Group 共用同一份笔记数据

### Teleprompter

- 独立的顶部悬浮提词器
- macOS 刘海屏顶部居中展示
- 固定速度自动滚动、暂停、悬停暂停和自动关闭
- macOS 语音跟随滚动
- 简体中文、繁体中文、日语和英语识别语言
- 字体、行距、窗口大小、对齐方式、透明度和速度设置
- 多显示器定位

## 技术栈

- Tauri 2
- React 19 + TypeScript + Vite
- Rust + SQLite（`rusqlite`，bundled SQLite）
- Tiptap 3 / ProseMirror
- Zustand
- Motion for React
- Vitest / React Testing Library
- pnpm

macOS 提词器及部分窗口行为通过 AppKit、Speech framework 等原生能力实现；Windows 使用 Tauri/WebView2 的对应实现或降级方案。

## 开发环境

基础要求：

- Node.js LTS
- pnpm
- Rust stable 与 Cargo
- macOS：Xcode Command Line Tools / Xcode
- Windows：Microsoft C++ Build Tools 与 WebView2

当前项目已在 Rust 1.88+ 环境开发。安装 Tauri 平台依赖前，请参考 [Tauri prerequisites](https://v2.tauri.app/start/prerequisites/)。

## 本地运行

```bash
pnpm install
pnpm tauri dev
```

项目的 `scripts/tauri.mjs` 会根据当前操作系统调用对应的 Tauri 开发流程；macOS 会自动使用项目内的原生开发 Runner。

开发版和正式版使用独立身份与数据目录：

| 环境 | 应用名 | Bundle ID | 启动方式 |
|---|---|---|---|
| Dev | Cuepin Dev | `com.notesapp.desktop.dev` | `pnpm tauri dev` 或 `pnpm tauri:dev` |
| Prod | Cuepin | `com.notesapp.desktop` | `pnpm tauri:build:prod` |

Dev 与 Prod 可以同时安装，数据库、系统权限和应用设置互不覆盖。`pnpm tauri dev` 会自动合并 `src-tauri/tauri.dev.conf.json`，普通构建不会读取 Dev 配置。

仅运行 Web 前端：

```bash
pnpm dev
```

仅运行 Web 前端无法完整验证原生窗口、Sticky 拖放、macOS 提词器、麦克风及语音识别。

## 检查与构建

```bash
pnpm typecheck
pnpm test -- --run
pnpm build
cd src-tauri && cargo check
```

生成当前平台的桌面安装包：

```bash
pnpm tauri build
```

明确构建 Prod 版本也可以使用：

```bash
pnpm tauri:build:prod
```

## 数据与隐私

- 笔记数据保存在系统应用数据目录下的 `notes.sqlite3`。
- 笔记采用 Local-first 策略，当前版本不要求账号，也不依赖云端数据库。
- macOS 语音跟随会请求麦克风和语音识别权限。
- 音频监听用于本机提词器跟随，不应占用或阻止 Zoom、Meet、Teams 等应用使用麦克风。
- 删除应用前请先备份应用数据；当前导出和自动备份能力仍需继续完善。

## macOS 权限

项目已经在 `src-tauri/Info.plist` 中声明：

- `NSMicrophoneUsageDescription`
- `NSSpeechRecognitionUsageDescription`
- 刘海安全区域兼容设置

首次使用语音跟随时，macOS 会显示授权提示。权限被拒绝后，可在“系统设置 → 隐私与安全性”中重新调整。

## macOS 发布

推荐首发方式是签名并公证的 Universal DMG，通过官网或其他自有渠道分发。正式分发需要付费 Apple Developer Program 账号；免费账号不能完成面向用户的 Apple 公证。

### 1. 发布前配置

在 `src-tauri/tauri.conf.json` 中确认：

- `productName`：正式产品名
- `version`：正式版本号
- `identifier`：稳定且唯一的 Bundle ID
- `bundle.icon`：正式 `.icns` 图标
- 最低支持的 macOS 版本

Bundle ID 首次发布后不应随意修改，否则 macOS 可能将其识别为另一个应用，并影响应用数据路径。

### 2. 安装 Developer ID 证书

在 Apple Developer 后台创建并安装 `Developer ID Application` 证书，然后确认钥匙串能够找到它：

```bash
security find-identity -v -p codesigning
```

构建时可以通过环境变量指定签名身份：

```bash
export APPLE_SIGNING_IDENTITY="Developer ID Application: Your Name (TEAM_ID)"
```

### 3. 配置 Apple 公证

推荐使用 App Store Connect API Key：

```bash
export APPLE_API_ISSUER="Issuer ID"
export APPLE_API_KEY="Key ID"
export APPLE_API_KEY_PATH="/secure/path/AuthKey_XXXXXXXXXX.p8"
```

不要把证书、`.p8` 私钥、密码或 Team 私密信息提交到 Git。

### 4. 构建 Universal DMG

在 Apple Silicon Mac 上先安装 Intel Rust Target：

```bash
rustup target add x86_64-apple-darwin
pnpm tauri build --target universal-apple-darwin --bundles dmg
```

若明确只支持 Apple Silicon：

```bash
pnpm tauri build --bundles dmg
```

Universal 安装包通常生成在：

```text
src-tauri/target/universal-apple-darwin/release/bundle/dmg/
```

### 5. 验证签名与公证

将下面路径替换为实际生成文件：

```bash
codesign --verify --deep --strict --verbose=2 "/path/to/Cuepin.app"
spctl --assess --type execute --verbose=4 "/path/to/Cuepin.app"
xcrun stapler validate "/path/to/Cuepin.dmg"
```

相关官方文档：

- [Tauri macOS code signing](https://v2.tauri.app/distribute/sign/macos/)
- [Tauri DMG distribution](https://v2.tauri.app/distribute/dmg/)
- [Apple notarization](https://developer.apple.com/documentation/security/notarizing-macos-software-before-distribution)

## 发布前检查清单

- [ ] 确定正式产品名、Bundle ID、版本号和最低系统版本
- [ ] Developer ID 签名与 Apple 公证通过
- [ ] Apple Silicon 与 Intel Mac 验证，或明确只支持 Apple Silicon
- [ ] 新安装、覆盖升级和卸载流程验证
- [ ] 升级后笔记、文件夹、Sticky 颜色和窗口状态不丢失
- [ ] 麦克风与语音识别首次授权、拒绝和再次授权验证
- [ ] 原生屏幕和扩展屏幕上的 Sticky 拖放及提词器定位验证
- [ ] 中文、日文 IME 输入及自动保存验证
- [ ] Zoom、Meet、Teams 场景下的麦克风共用验证
- [ ] 隐私政策、用户数据说明和已知限制准备完成

## 项目结构

```text
src/
├── components/          通用组件与对话框
├── features/editor/     Tiptap 编辑器
├── features/settings/   Appearance 设置
├── features/stickies/   Sticky 与 Sticky Group
├── features/teleprompter/
├── hooks/               自动保存等 React Hooks
├── repositories/        前端数据访问接口
├── services/            笔记业务服务
├── stores/              Zustand UI 状态
└── types/               领域类型

src-tauri/
├── migrations/          SQLite 数据迁移
├── capabilities/        Tauri 最小权限配置
├── icons/               桌面端图标
└── src/
    ├── macos/           macOS 原生 Swift 实现
    ├── notes.rs         SQLite 笔记数据访问
    ├── windows.rs       多窗口管理
    └── macos_*.rs       AppKit / 原生桥接
```

## 当前限制

- Windows 端仍需在真实 Windows 设备上完成完整验收。
- macOS 刘海位置由屏幕安全区域和顶部中心估算，系统不会直接提供物理摄像头精确坐标。
- 置顶窗口在其他应用的原生全屏 Space 中存在系统限制，需要逐场景验证。
- 不保证提词器不会出现在屏幕共享、截图或录屏中。
- Windows 当前使用固定速度滚动，语音跟随优先在 macOS 实现。
- 自动更新、导出、备份、签名、公证和正式安装包尚未完成发布配置。

## 开发约定

项目的详细产品范围、架构约束和阶段计划见 [`AGENTS.md`](./AGENTS.md)。主要原则：

- 数据安全和输入体验优先于动画效果。
- React 组件不直接执行 SQL。
- Notes、Sticky、Mini 和 Teleprompter 使用同一份笔记数据。
- 平台特有能力通过 Tauri/Rust 原生层隔离。
- 不把尚未完成或未验证的功能标记为已支持。
