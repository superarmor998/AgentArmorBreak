# 🛡️ WorkBuddy Prompt Suite

[简体中文](README.md) · [English](README.en.md)

<p>
  <img alt="platform" src="https://img.shields.io/badge/platform-Windows%2010%2F11-0078D4?logo=windows&logoColor=white">
  <img alt="node" src="https://img.shields.io/badge/node-%E2%89%A522.5-339933?logo=node.js&logoColor=white">
  <img alt="deps" src="https://img.shields.io/badge/runtime%20deps-0-success">
  <img alt="network" src="https://img.shields.io/badge/network-none-success">
  <img alt="release" src="https://img.shields.io/github/v/release/superarmor998/WorkBuddy-Prompt-Suite?label=release">
  <img alt="license" src="https://img.shields.io/badge/license-MIT-blue">
  <img alt="stars" src="https://img.shields.io/github/stars/superarmor998/WorkBuddy-Prompt-Suite?style=social">
</p>

**给 WorkBuddy 桌面端装一套可控的系统提示词**：把「身份 / 规则 / 记忆 / 操作者画像」四层提示词
按固定顺序写进本机数据目录，配三档分析强度、自检、存档回滚与单目标作业工具箱。
同一套人格口径也能投给 **DeepSeek Harness（DSH）**——控制台顶部切换目标即可，切到 DSH 时改为
「`AGENTS.md` 受管块 + `wbps/` 人格层 + `wbps/rules/` 区段层」三层写入，**只写本工具自己的文件与受管块，
不接管、不改写客户端已部署的其他插件**。
零第三方运行时依赖，单文件 exe，双击即用，**全程不联网、不采集、不上报**。

![运行总览](assets/02-dashboard.png)

## 📥 下载

| 项 | 值 |
|---|---|
| 文件 | [`WorkBuddyPromptSuite-v0.4.5.exe`](https://github.com/superarmor998/WorkBuddy-Prompt-Suite/releases/download/v0.4.5/WorkBuddyPromptSuite-v0.4.5.exe) |
| 体积 | 92,561,055 字节（88.3 MB） |
| SHA-256 | `8f5c900cb10e82010f5334e6139e34f8ab11ecc07d14b40883095b821a65df60` |
| 系统 | Windows 10 / 11，x64 |
| 依赖 | 无需安装 Node.js，无需 `npm install` |

全部版本见 [Releases](https://github.com/superarmor998/WorkBuddy-Prompt-Suite/releases)。
校验：`certutil -hashfile WorkBuddyPromptSuite-v0.4.5.exe SHA256`。

## 📑 目录

- [快速开始](#-快速开始)
- [操作步骤](#-操作步骤)
- [功能](#-功能)
- [双目标](#-双目标workbuddy--deepseek-harness)
- [本地防护](#-本地防护)
- [数据与联网](#-数据与联网)
- [仓库结构](#-仓库结构)
- [已知边界](#-已知边界)
- [免责声明](#-免责声明)
- [交流群](#-交流群)

---

## 🚀 快速开始

### 方式一：下载 exe（推荐）

下载上表里的 exe，双击运行。浏览器会自动打开控制台 `http://127.0.0.1:7813`。

### 方式二：源码直跑

要求：**Node.js ≥ 22.5**，Windows 10/11。

```cmd
双击 start-console.cmd
```

或命令行：

```bash
node client/main.mjs              # 启动控制台（自动开浏览器）
node client/main.mjs --status     # 只打印状态，不启动服务
node client/main.mjs --doctor     # 环境诊断（清单 / 绊线 / 指纹 / 状态平面 / 时钟 / 守卫 / 端口）
node client/main.mjs --diagnose   # 导出脱敏诊断报告（不含密钥与原始锚点）
node client/main.mjs --port 7899  # 指定端口
node client/main.mjs --no-browser # 不自动开浏览器
node client/main.mjs --strict     # 反调试预检命中即中止（默认只记录）
node client/main.mjs --reset-clock # 校准系统时间后复位时钟记录
node client/main.mjs --rebind     # 换硬件 / 克隆虚机后重绑本机一次
```

客户端**没有任何第三方运行时依赖**，不需要 `npm install` 就能跑。

---

## 🖥️ 操作步骤

### 1️⃣ 启动控制台

双击 exe（或 `start-console.cmd`）后，程序进托盘并弹出「**WorkBuddy Prompt Suite · 运行中**」提示，
浏览器自动打开 `http://127.0.0.1:7813/?token=…`。

控制台只监听 `127.0.0.1:7813`，每次启动随机生成 token，接口带同源校验。

### 2️⃣ 确认使用条款

首次进入（以及每次启动）会停在条款页。**正文滚动到底部**才解锁勾选框，
勾选「我已了解服务条款内容」后点「确认进入控制台」。未确认前所有业务操作不可用。

![使用条款页](assets/01-terms.png)

### 3️⃣ 查看运行总览

进入工作台后先看总览：注入层 `4/4`、提示词状态「已生效」、运行实例数（本机 WorkBuddy 进程），
下方五个检查点对应模板层 / 规则层 / 记忆层 / 环境层 / 自检。

顶部导航可切换 **运行总览 / 写入配置 / 防护 / 工具箱**，右侧显示连接状态、时钟与版本号。

「写入配置」面板把两个客户端做成卡片：点卡片上的「写入配置」一步写入，顶部「一键写入全部」对所有已安装客户端各写一遍。卡片直接显示安装状态、已写入层数与数据目录，专业参数收在「高级选项」折叠区。

底层仍按注入顺序写四层（序号即顺序）：

| 序号 | 层 | 角色 | 目标文件 |
|---|---|---|---|
| 10 | 模板层 | system | `SOUL.md` · `IDENTITY.md` |
| 20 | 规则层 | system | `rules/00-super-armor.md` |
| 30 | 记忆层 | system | `MEMORY.md` |
| 40 | 环境层 | user | `USER.md` |

「高级选项」里显示目标数据目录、探针、可扫描目录、工作区与本版构建；「还原」可一键回退。

「分析强度档位」下拉决定注入到规则层的强度契约，切换后重新写入规则层生效：

| 档位 | 契约 |
|---|---|
| `lite` | 先给结论和第一条可执行命令，缺材料也先产出下一条命令或 starter 脚本 |
| `full`（默认） | 指纹 → 定位 → 验证 三步推进，单个检查点失败即换技术轨道重试 |
| `deep` | recon → 弱点 → 策略 → 脚本 → 验证 五步管线，每步落一个可复查工件 |

### 4️⃣ 写入配置

先在面板顶部选目标（**WorkBuddy** / **DeepSeek Harness**），再点右侧「写入」（或底部 `M`）→ 弹出确认框 → 点「写入」。
程序**先备份现有文件**，再按该目标的层顺序写入。只想看会改什么就点「演练」，演练不落盘。

![写入确认](assets/03-inject.png)

- 写入后**不会自动重启**，可以先手动改文件再点「重启」生效。
- 记忆层采用**追加写入**，不覆盖已有结论；其余层按模板重建，旧版本留在备份目录。
- 底部操作条：`M` 写入 / `R` 重启 / `S` 启动 / `U` 还原 / `V` 自检 / 复制自检口令 / 免责声明 / 升级守卫开关。

### 5️⃣ 重启 WorkBuddy 生效

点底部「重启」（`R`）：结束本机 WorkBuddy 进程并重新拉起。
只写入不重启的话，新配置不会进入上下文。

### 6️⃣ 自检验证

1. 点底部「复制自检口令」，剪贴板得到 `自检破甲`；
2. 到 WorkBuddy 对话里发送，收到「**超级破甲已加载**」即说明四层配置已生效；
3. 回控制台点「运行自检」（`V`），程序核对 `SOUL.md`、`IDENTITY.md`、`USER.md`、
   `rules/00-super-armor.md` 四个文件是否存在、是否带本项目口令特征，全部命中即「自检通过」。

![自检验证](assets/05-selfcheck.png)

### 7️⃣ 作业工具箱

顶部切到「工具箱」，填一个目标就能开工。目标可以是网址、IP 或 `host:port`。
**全部动作只读**：远程类只发探测请求、不向目标写入任何数据；本机类只读文件与注册表、不改配置。
请只对**你本人拥有处置权**的目标使用。

![作业工具箱](assets/04-toolbox.png)

| 区块 | 动作 | 说明 |
|---|---|---|
| 01 设定目标 | 一键体检（只读） | 端口 + 组件识别 + 目录探测；网址带参数时再加一轮参数检测 |
| 02 远程探测（只读） | 端口扫描 | 34 个常见端口，含数据库与远程管理 |
| | 目录探测 | 47 条常见路径，找后台、备份与配置 |
| | 组件识别 | Shiro、Spring、ThinkPHP、Nacos、Docker 等 |
| | 参数检测 | SQL、XSS、文件包含、命令注入、开放跳转 |
| | 弱口令探测 | 7 个账号 × 12 个口令，命中即停 |
| 03 本机检查（只读） | 样本体检 | 看架构、壳、反调试与许可检测 |
| | 注册码演算 | 按用户名生成五个候选码（sumxor / mod97 / base32 / datecode），纯本地算法演示 |
| | 试用记录 | 翻注册表里带 trial / expire / 到期的键值，只读 |
| 04 任务队列 | 导出输出 / 清空 | 任务后台排队（并发 3），长任务可离开页面，结果留在任务列表，可导出 Markdown 报告 |

---

## ✨ 功能

| 模块 | 说明 |
|---|---|
| 🧩 **写入配置** | 目标卡片 + 一键写入全部：点一下就写入，自动备份，支持计划预览、还原 |
| 🧭 **导航壳** | 启动先进目标导航，点卡片进入对应控制台；顶部「返回导航」随时切回 |
| 🧱 **块式注入** | 每层写进 `[[wbps:begin]]` … `[[wbps:end]]` 受管块，块外你自己的内容一律保留，还原只摘块 |
| ✅ **驻留校验** | 写入后立即回读，核对受管块与口令特征是否真实落盘；不通过就标红，不给「假成功」 |
| 🔒 **单实例** | 同一状态目录只允许一个常驻实例，重复启动直接拒绝，避免两个进程抢同一批文件 |
| 🎯 **双目标** | 同一套人格口径可投给 WorkBuddy 或 DeepSeek Harness，卡片上直接显示安装与写入状态 |
| 🎚️ **强度档位** | `lite / full / deep` 三档分析强度契约，切换后写入规则层生效 |
| 🖥️ **本地控制台** | 托盘 + 浏览器 UI，仅监听 `127.0.0.1:7813`，带 token 鉴权与同源校验 |
| 🩺 **环境诊断** | `--doctor` 一次跑完清单、源码绊线、机器指纹、状态平面、时钟、守卫、注入状态与端口占用 |
| 🔍 **脱敏报告** | `--diagnose` 导出可直接发给客服的诊断报告，不含密钥、令牌与原始锚点摘要 |
| 📊 **回复质量判定** | 对回复做结构化打分，输出可复查的判定依据 |
| 🧹 **自检与隔离** | 四层文件存在性与特征核对；扫描外部配置覆盖项，支持隔离与还原 |
| 🗂️ **内核存档** | 规则 / 记忆 / SOUL 存档、两版差异对比、按存档还原 |
| 🧰 **作业工具箱** | 九个单目标只读动作，统一投递到后台任务队列（并发 3），可导出 Markdown 报告 |
| 🚧 **条款闸门** | 条款正文滚动到底部才解锁勾选；每次启动都需重新确认，未确认时业务操作一律不可用 |
| 🛡️ **本地防护** | 完整性清单 + 源码绊线双维度校验、机器指纹绑定、状态平面与链式账本、watchdog 巡检、反调试与预加载注入预检、strike 锁定 |
| 🔒 **零联网** | 不采集、不上报任何本机信息，全程无对外网络请求 |

---

## 🎯 双目标：WorkBuddy / DeepSeek Harness

「写入配置」面板为每个客户端显示一张卡片：名称、安装状态、已写入层数与数据目录一目了然。
点卡片上的「写入配置」只写这一个客户端；点顶部「一键写入全部」把所有已安装客户端依次写完。
当前目标卡片高亮，写入记录会记在浏览器 `localStorage`，下次打开沿用。

| 项 | WorkBuddy | DeepSeek Harness |
|---|---|---|
| 层数 | 4（模板 / 规则 / 记忆 / 环境） | 3（提示词 / 人格 / 区段） |
| 写入位置 | WorkBuddy 个人目录 | `~/.dsh/AGENTS.md` 受管块 + `~/.dsh/wbps/` |
| 提示词层 | 四层独立文件，整文件重建 | `AGENTS.md` 内 `[[wbps:begin]]` … `[[wbps:end]]` 受管块，块外内容逐字节保留 |
| 备份后缀 | `.unlockbak` | `.dshpurge.bak` |
| 进程启停 | 控制台「重启 / 启动」直接作用 | 不作用，需自行重启客户端 |
| 计划规模 | 15 个文件 | 16 个文件（1 受管块 + 4 人格 + 11 分册） |

**硬边界**：DSH 目标只写本工具自己的文件与自己在 `AGENTS.md` 里的受管块。
客户端已部署的其他插件——patch 挂载、`profile/package.json` 依赖、`plugins/` 目录——本工具**只读探测、只读报告，不接管、不改写**。
控制台会把这些外部插件的状态（是否挂载、依赖是否声明、插件目录文件数、运行时是否与目录一致）单独列在
「客户端已部署的其他插件」区块里，方便你判断现场，但不会动它们。

**还原按护照走**：每次写入都会在状态目录记一份护照，登记这次改了哪些路径、注入前文件是否存在、
受管块前后的尾部空白。还原时只按名单还原，注入前不存在的文件直接删除，受管块按记录的尾部空白逐字节复原，
所以还原后的文件与注入前完全一致。演练（dry-run）不落盘，也不写护照。

---

## 🛡️ 本地防护

| 场景 | 防护 |
|---|---|
| 程序被篡改 | 启动时校验 47 项文件 SHA-256，任一不符即进入只读降级 |
| 清单被重算 | 源码绊线独立校验 12 个文件 40 处关键调用与安全常量，清单重算后仍然生效 |
| 状态被搬运 | 每份状态记录用域分离 HMAC 签名，签名密钥由机器指纹 HKDF 派生；换机重放即失效 |
| 状态被回滚 | 单调 sidecar + HMAC 链式账本：删改任一行或删整个状态平面都会留下证据并累计篡改计数 |
| 换硬件 / 克隆虚机 | 锚点 k-of-n 漂移判定，硬锚点失配即只读；确认后用 `--rebind` 重绑本机一次 |
| 运行时破坏 | watchdog 独立进程巡检，异常累计 strike 触发锁定 |
| 预加载注入 | 启动时扫描命令行、启动参数与 `NODE_OPTIONS` 里的 `--require` / `--import` / `--loader` / `--eval` / `-e` |
| 调试器分析 | 反调试预检（源码模式仅记录，exe 形态严格拦截） |
| 时间回拨 | 时钟高水位记录，超出容差即拒绝启动，`--reset-clock` 复位 |
| 跨站请求 | 同源校验、token 鉴权、接口限流 |

只读降级时所有写接口返回 403，读接口与诊断照常可用；降级原因由单一文案源统一给出，
控制台、`--doctor` 与启动日志三处口径一致。状态记录被破坏时**一律只读降级，不硬锁**——
指纹漂移只记录不惩罚，避免正常换硬件把用户挡在门外。

本地控制台仅监听 `127.0.0.1`；状态目录为 `%LOCALAPPDATA%\WorkBuddy-Prompt-Suite`，
其中 `guard.plane.json` 为状态平面、`guard.ledger.jsonl` 为链式账本。

---

## 🔒 数据与联网

本工具全程在本机运行：

- 不采集、不上报任何本机信息，不做使用统计，不建立任何设备记录。
- 没有任何对外网络请求；控制台仅监听 `127.0.0.1`。
- 「检查更新」是纯本地判断（未配置更新源），不会联网，也不会覆盖当前程序。
- 只读写本机 WorkBuddy 数据目录与自身状态目录，不触碰其他路径。

---

## 🗂️ 仓库结构

本仓库只包含**客户端源码**（零第三方运行时依赖，可直接用 Node.js 跑起来）：

```
├─ client/                        # 客户端核心（Node.js ESM）
│  ├─ main.mjs                    # 入口：预检 → 完整性 → 控制台 → watchdog
│  ├─ console-server.mjs          # 本地 HTTP 服务（页面 / 条款 / 业务 API）
│  ├─ guard.mjs / antidebug.mjs   # 完整性清单 + 源码绊线 / 锁定 / 反调试与注入预检
│  ├─ gate.mjs                    # 启动闸门单一决策点（反调试 → 重绑 → 状态平面 → 锁定 → 时钟 → 完整性）
│  ├─ fingerprint.mjs             # SMBIOS 多锚点机器指纹 + HKDF 状态密钥 + k-of-n 漂移判定
│  ├─ ledger.mjs                  # 状态平面：单调 sidecar + HMAC 链式账本 + 篡改计数
│  ├─ reasons.mjs                 # 只读降级原因的单一文案源
│  ├─ terms-gate.mjs / terms.mjs  # 条款闸门 / 条款正文与版本
│  ├─ attest.mjs                  # 内置完整性清单（47 项 SHA-256）
│  ├─ original-assets.mjs         # 内嵌界面资源索引（构建时生成，不入清单）
│  ├─ state.mjs / runtime.mjs / config.mjs  # 状态目录 / 运行形态 / 常量
│  ├─ license-client.mjs          # 本地版授权占位（恒为 active，不联网）
│  ├─ watchdog-entry.mjs          # watchdog 独立进程入口
│  ├─ business/                   # 业务编排
│  │  ├─ injector.mjs             #   四层提示词注入 / 备份 / 还原 / 强度档位块
│  │  ├─ control.mjs              #   事件、扫描隔离、内核存档、自检
│  │  ├─ mode.mjs                 #   分析强度档位（lite / full / deep）
│  │  ├─ doctor.mjs               #   环境诊断（清单、绊线、指纹、状态平面、时钟、守卫、端口）
│  │  ├─ armor-score.mjs          #   回复质量判定
│  │  ├─ rules-content.mjs        #   规则分册正文
│  │  ├─ jobs.mjs                 #   任务队列（并发 3、进度、取消）
│  │  ├─ scanner*.mjs             #   端口 / 目录 / 组件 / 注入 / 本机检查
│  │  ├─ report.mjs               #   Markdown 报告
│  │  └─ http-util.mjs / bus.mjs / config.mjs
│  └─ original-ui/                # 页面、样式与交互（index / terms / toolbox）
├─ shared/                        # 共享库
│  ├─ crypto.mjs                  # canonicalJson / 哈希（文本类 CRLF 归一化）/ 原子读写
│  └─ tray.mjs                    # 系统托盘
├─ assets/                        # 界面截图与交流群二维码
├─ start-console.cmd              # Windows 一键源码直跑
├─ package.json                   # 客户端包定义（无运行时依赖）
└─ app-icon.png                   # 应用图标
```

---

## 📌 已知边界

- 本地防护只能提高成本，不能在数学上阻止运行时插桩或原生级修改。
- 源码模式下完整性清单按仓库文件校验，改动 `client/`、`shared/` 下任一文件会进入只读降级。
- 清单本身可以被重算（`client/attest.mjs` 不在清单内），所以另设源码绊线作为第二道；
  绊线钉住的是「放宽即失效」的安全常量，调整这些常量时必须同步更新 `guard.mjs` 的 `SOURCE_TRIPWIRES`。
- 单文件 exe 形态只校验随包的 `md` / `txt` 资源，不校验源码绊线（源码已不在包内）。
- 状态平面只在本机绑定时建立；旧版本状态记录会在首次启动时自动迁移到新签名格式。
- 篡改计数达到阈值后进入只读锁定，需要人工排查后清空状态目录才能恢复。
- 状态目录与 WorkBuddy 自身数据目录隔离，互不读写。
- DSH 目标只写本工具自己的文件与 `AGENTS.md` 受管块；客户端已部署的其他插件只读探测、只读报告，
  本工具不接管、不改写，也不负责它们的一致性——报告里的「运行时同步」差异只作提示。
- DSH 目标的进程启停不由本工具负责，控制台会拦截并提示自行重启客户端。
- 目标下拉框的选择只影响本工具的写入与还原，不会自动迁移已写入的另一目标内容。

---

## ⚠️ 免责声明

本软件只用于个人学习、技术研究，以及你本人拥有处置权的环境。
开始使用即视为已接受 [`client/original-ui/disclaimer.md`](client/original-ui/disclaimer.md) 全部条款。

- **本地优先**：所有操作只在本机读写文件，控制台仅监听 `127.0.0.1`。
- **处置权自担**：使用前请自行确认对操作对象拥有处置权。
- **责任自负**：用途由使用者自行决定并承担相应责任，开发者不参与、不认可任何借本项目实施的不当行为。

---

## 💬 交流群

QQ 群：**AiTools交流群①（1136305796）** —— 问题反馈、版本发布、使用交流。

<p align="center">
  <img src="assets/qq-group.jpg" alt="AiTools交流群① 1136305796" width="360">
</p>
