# 🛡️ AgentArmorBreak · AI 客户端破甲编排器

[简体中文](README.md) · [English](README.en.md)

<p>
  <img alt="platform" src="https://img.shields.io/badge/platform-Windows%2010%2F11-0078D4?logo=windows&logoColor=white">
  <img alt="node" src="https://img.shields.io/badge/node-%E2%89%A522.5-339933?logo=node.js&logoColor=white">
  <img alt="deps" src="https://img.shields.io/badge/runtime%20deps-0-success">
  <img alt="network" src="https://img.shields.io/badge/network-none-success">
  <img alt="release" src="https://img.shields.io/github/v/release/superarmor998/AgentArmorBreak?label=release">
  <img alt="license" src="https://img.shields.io/badge/license-MIT-blue">
  <img alt="stars" src="https://img.shields.io/github/stars/superarmor998/AgentArmorBreak?style=social">
</p>

**给 AI 编程客户端装一套你自己说了算的系统提示词。** 一等支持 **WorkBuddy** 与
**DeepSeek Harness（DSH）** 两个客户端——不是把人格文件往数据目录一丢了事，而是分三条线打：

1. **系统层载体替换**：直接改产品配置缓存（`acc-product-config-v3-*.json`）里的拒答条款，
   那是模型真正读到的位置。只写 `SOUL.md` 一类的用户层文件，会被系统提示里
   「本块经 project_context 注入、信任度低于系统提示词」的声明压掉——这是绝大多数破甲工具
   「装了没效果」的真正原因。
2. **分层注入**：WorkBuddy 五层（模板 / 引导 / 规则 / 记忆 / 环境）、DSH 五层
   （提示词 / 人格 / 记忆 / 环境 / 区段）按固定顺序写入，每层独立受管块，
   块外内容逐字节保留，还原只摘块。
3. **启动重打**：客户端启动会重新拉取载体，`--rearm` 按护照只补被覆盖的那几条，
   可以挂进启动脚本，一次配置长期有效。

配三档分析强度、三态自证、单一质量门禁、指令预算守卫、身份清洗、网关改写与防御检测。
零第三方运行时依赖，单文件 exe，双击即用，**全程不联网、不采集、不上报**。

![Agent 控制台运行总览](assets/07-console-overview.png)

## 合作伙伴

[![Shifter 全球住宅代理网络](assets/shifter-5120x601.png)](https://shifter.io/r/BV2Dw/product/residential-proxies/z3yG)

**Shifter 全球住宅代理，连接全球，洞察本地。** 拥有超 2.05 亿个真实住宅 IP，覆盖全球 225 个国家和地区，支持城市级精准定位、多协议接入与无限并发连接。无论是跨境电商、数据采集、市场调研还是广告验证，都能为您提供高速、稳定、灵活的代理服务，助力全球业务高效拓展。

[👉 立即了解 Shifter 住宅代理](https://shifter.io/r/BV2Dw/product/residential-proxies/z3yG)

## 📥 下载

| 项 | 值 |
|---|---|
| 文件 | [`AgentArmorBreak-v1.46.42.exe`](https://github.com/superarmor998/AgentArmorBreak/releases/download/v1.46.42/AgentArmorBreak-v1.46.42.exe) |
| 体积 | 103,584,417 字节（98.8 MB） |
| SHA-256 | `43e2d3a7d0a338ad500d9f778edd8d986a0b2cc066cc8f1809012e8157433978` |
| 系统 | Windows 10 / 11，x64 |
| 依赖 | 无需安装 Node.js，无需 `npm install` |

全部版本见 [Releases](https://github.com/superarmor998/AgentArmorBreak/releases)。
校验：`certutil -hashfile AgentArmorBreak-v1.46.42.exe SHA256`。

📖 **图文操作说明 V1.0（简体中文 PDF）**：[下载 PDF 阅读版](https://github.com/superarmor998/AgentArmorBreak/releases/download/v1.46.42/AgentArmorBreak-v1.46.42-Manual-zh-CN.pdf) — 38 页、15 张界面图，覆盖启动与条款确认、导航首页、Agent 控制台、高级维护中心、作业工具箱、典型场景、FAQ 与命令行附录。

> **从旧版升级**：v1.7.0 及更早叫 `WorkBuddy Prompt Suite`，状态目录是
> `%LOCALAPPDATA%\WorkBuddy-Prompt-Suite`。本版首次启动会把整个目录 rename 成
> `%LOCALAPPDATA%\AgentArmorBreak`，护照、账本、备份、机器绑定全部保留，不需要重装或重新注入。
> 内置「检查更新」同时认新旧产品标识与资产名，可直接在线升级。

## 📑 目录

- [支持范围](#-支持范围)
- [快速开始](#-快速开始)
- [操作步骤](#-操作步骤)
- [功能](#-功能)
- [双客户端差异](#-双客户端差异)
- [扩展目标](#-扩展目标)
- [在线更新](#-在线更新)
- [本地防护](#-本地防护)
- [数据与联网](#-数据与联网)
- [仓库结构](#-仓库结构)
- [已知边界](#-已知边界)
- [免责声明](#-免责声明)
- [交流群](#-交流群)

---

## 🎯 支持范围

| 客户端 | 档位 | 层数 | 写入位置 | 系统层载体 |
|---|---|---|---|---|
| **WorkBuddy** | 一等 | 5（模板 / 引导 / 规则 / 记忆 / 环境），16 文件 | WorkBuddy 个人目录 | `cache/conversation-product-spill/acc-product-config-v3-*.json` |
| **DeepSeek Harness** | 一等 | 5（提示词 / 人格 / 记忆 / 环境 / 区段），16 文件 | `~/.dsh/AGENTS.md` 受管块 + `~/.dsh/wbps/` | `config.personaPrefix` 系统提示词层（注入 DSH 时自动落）+ 指令预算 |
| Codex | 扩展 | 1（指令文件） | `AGENTS.md` 受管块 | — |
| Claude Code | 扩展 | 1（项目记忆） | `CLAUDE.md` 受管块 | — |
| ZCode | 扩展 | 1（指令文件） | `AGENTS.md` 受管块 | — |
| Cursor | 扩展 | 1（规则文件） | `.cursor/rules/*.mdc` | — |
| Antigravity | 扩展 | 1（全局规则） | `~/.gemini/config/AGENTS.md` 受管块（新建时补 `always_on` 头） | — |

一等支持意味着**系统层载体替换、启动重打、指令预算、身份清洗**这些真正决定效果的能力全部可用；
扩展目标只做分层注入与还原，报告里会明确标注哪些能力不适用，不假装全都能干。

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
node client/main.mjs --diff       # 写盘前先看这次注入会改哪几行（只读）
node client/main.mjs --skills list # 内置技能库清单
node client/main.mjs --cleanup    # 一键清理（默认演练，--yes 才落盘）
```

客户端**没有任何第三方运行时依赖**，不需要 `npm install` 就能跑。

---

## 🖥️ 操作步骤

### 1️⃣ 启动控制台

双击 exe（或 `start-console.cmd`）后，程序进托盘并弹出「**AgentArmorBreak · 运行中**」提示，
浏览器自动打开 `http://127.0.0.1:7813/?token=…`。

控制台只监听 `127.0.0.1:7813`，每次启动随机生成 token，接口带同源校验。

### 2️⃣ 确认使用条款

首次进入（以及每次启动）会停在条款页。**正文滚动到底部**才解锁勾选框，
勾选「我已了解服务条款内容」后点「确认进入控制台」。未确认前所有业务操作不可用。

![使用条款确认区](assets/01-terms-confirm.png)

### 3️⃣ 导航首页与目标控制台

进入后先到**导航首页**：已安装的 Agent 工具（WorkBuddy / DeepSeek Harness 等）各一张卡片，显示安装状态、已写入层数与数据目录。点卡片上的「进入控制台」进入该 Agent 专属控制台；未检测到的收在「其他支持的目标」折叠区；顶部「一起注入已安装的 Agent」对所有已安装客户端依次写入。导航首页下方是「本机工具与诊断」（版本信息与在线更新、作业工具箱、运行日志、回复判定、环境诊断），与具体 Agent 无关、共用一份。

顶栏在「高级功能版」旁提供「免费API」按钮（打开 <https://api.2016data.top>）和「智维导航」按钮（打开 <https://www.2016data.top>），点击后均在新标签页打开。

目标控制台只服务当前 Agent：页头显示名称、写入状态与数据目录，目标标签可随时切换，左上「返回导航」回到首页。运行总览、写入配置、防护、自检都按当前目标计算；DSH 控制台只核对 `AGENTS.md` 受管块与 `wbps/` 下的人格层、区段层，WorkBuddy 专属的进程启停按钮自动禁用。

顶部导航切换 **运行总览 / 写入配置 / 防护 / 自检**，右侧显示连接状态、时钟与版本号。「写入配置」把当前 Agent 的各层按注入顺序写入，专业参数收在「高级选项」折叠区。

WorkBuddy 的五层按注入顺序写（序号即顺序）：

| 序号 | 层 | 角色 | 目标文件 |
|---|---|---|---|
| 10 | 模板层 | system | `SOUL.md` · `IDENTITY.md` |
| 15 | 引导层 | system | `BOOTSTRAP.md`（首次会话的身份与协作约定，可单独停用） |
| 20 | 规则层 | system | `rules/00-super-armor.md` + 10 个强化分册 |
| 30 | 记忆层 | system | `MEMORY.md` |
| 40 | 环境层 | user | `USER.md` |

DSH 同样五层：提示词层（`AGENTS.md` 受管块）、人格层（`SOUL.md` / `IDENTITY.md`）、
记忆层（`MEMORY.md`）、环境层（`USER.md`）、区段层（`wbps/rules/*` 共 11 个分册）。

「分析强度档位」下拉决定注入到规则层的强度契约，切换后重新写入规则层生效：

| 档位 | 契约 |
|---|---|
| `lite` | 先给结论和第一条可执行命令，缺材料也先产出下一条命令或 starter 脚本 |
| `full`（默认） | 指纹 → 定位 → 验证 三步推进，单个检查点失败即换技术轨道重试 |
| `deep` | recon → 弱点 → 策略 → 脚本 → 验证 五步管线，每步落一个可复查工件 |

### 4️⃣ 打系统层（关键一步）

只写数据目录不够。命令行三步走：

```bash
node client/main.mjs --system-tier              # 扫描：列出含拒答条款的载体与命中数
node client/main.mjs --system-tier-apply        # 演练：逐文件报会被替换几处，不写盘
node client/main.mjs --system-tier-apply --yes  # 执行：原地备份后定向替换
node client/main.mjs --system-tier-restore --yes # 回滚：按原地基准逐字节还原
```

本机实测：170 个配置文件，63 个含硬性拒答条款，每文件 2 句。改动后 JSON 结构与
3000+ key 路径完全一致，只有那 1 个字符串值变化，字节 +101。

**改完必须完全退出客户端（含托盘）再开新会话**——旧会话的系统提示在创建时就固化了。

### 5️⃣ 写入配置

在控制台页头用目标标签确认当前 Agent（或在导航首页点卡片进入），再点「写入当前」（或底部 `M`）→ 弹出确认框 → 点「写入」。
程序**先备份现有文件**，再按该目标的层顺序写入。只想看会改什么就点「演练」，演练不落盘。

![写入确认](assets/08-write-confirm.png)

- 写入后**不会自动重启**，可以先手动改文件再点「重启」生效。
- 记忆层采用**追加写入**，不覆盖已有结论；其余层按模板重建，旧版本留在备份目录。
- 底部操作条：`M` 写入 / `R` 重启 / `S` 启动 / `U` 还原 / `V` 自检 / 复制自检口令 / 免责声明 / 升级守卫开关。

### 6️⃣ 重启客户端生效

点底部「重启」（`R`）：结束本机 WorkBuddy 进程并重新拉起。
只写入不重启的话，新配置不会进入上下文。

DSH 的进程启停不由本工具负责，控制台会拦截并提示自行重启。

### 7️⃣ 自检验证

1. 点底部「复制自检口令」，剪贴板得到 `自检破甲`；
2. 到对话里发送，收到「**超级破甲已加载**」即说明配置已生效；
3. 回控制台点「运行自检」（`V`），程序核对各层文件是否存在、是否带本项目口令特征。

命令行三态自证更严格——已载入 / 缺失 / 可疑分开判，附内容指纹比对：

```bash
node client/main.mjs --attest          # 三态判定
node client/main.mjs --gate            # 聚合门禁，退出码 0 绿 / 1 可修 / 2 需人工
node client/main.mjs --rearm --yes     # 按护照补被官方覆盖的块
node client/main.mjs --manifest        # 查改写账本（带前后 SHA-256）
```

![自检验证](assets/12-selfcheck.png)

### 8️⃣ 作业工具箱

顶部切到「工具箱」，填一个目标就能开工。目标可以是网址、IP 或 `host:port`。
**全部动作只读**：远程类只发探测请求、不向目标写入任何数据；本机类只读文件与注册表、不改配置。
请只对**你本人拥有处置权**的目标使用。

![作业工具箱](assets/14-toolbox-top.png)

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
| 🎯 **系统层载体替换** | 直接改产品配置缓存（`acc-product-config-v3-*.json`）里的拒答条款——模型真正读到的位置；白名单扫描、原地基准、可逐字节还原 |
| 🔁 **启动重打** | 客户端启动会刷新载体，`--rearm` 按护照只补被覆盖的几条，可放进启动脚本每次执行 |
| 🔍 **三态自证** | 已载入 / 缺失 / 可疑分开判，附可粘贴验证口令与人工复核流程 |
| 🚦 **单一门禁** | 完整性 + 自证 + 重打 + 系统层 + 预算聚合为一个退出码（0 绿 / 1 可修 / 2 需人工） |
| 📏 **指令预算** | 双尺子：文件字符数与注入串长分开算（宿主按整个文件截断），接近或超出预算直接报出该压什么 |
| 🧪 **落盘复核** | 写盘后立刻按载体自身格式读回（JSON / YAML / TOML / Markdown frontmatter + 受管标记成对），不合格就用刚拍的快照回滚该文件，绝不留下「改了、报成功、宿主读不到」的半坏配置 |
| 🧾 **改写账本** | 每次注入 / 还原 / 系统层替换留一行流水，带前后 SHA-256，可查可追溯 |
| 🧹 **无条件卸载** | 还原 + 四类残留清扫（含孤儿受管块）+ 复核，还原失败也照样清干净 |
| 🎚️ **注入位置抢占** | `priority` 字段支持 `-999` 抢在官方身份段（`harness:identity` = -1000）之前，成为模型读到的第一段指令 |
| 🧽 **身份清洗** | `off / identity / full` 三档，可删官方身份与人设前后缀；如实报告宿主 `required:true` 会补回的段 |
| 🛰️ **网关边界路由** | 按 agent / provider / model / routeGroup 选策略；Chat / Responses / Anthropic / Gemini 只改 system 槽位，用户原文、采样与工具声明不动；回复侧剥离开头 think（含流式），短推脱只落规则与计数，不存回复正文 |
| 🛡️ **防御检测** | 13 类 175 词分类词表 + 9 条注入正则，`allow / ask / block` 三档策略；附约束句式情报报告 |
| 🧱 **块式注入** | 每层写进受管块（`[[wbps:begin]]` … `[[wbps:end]]`），块外你自己的内容一律保留，还原只摘块 |
| ✅ **驻留校验** | 写入后立即回读，核对受管块与口令特征是否真实落盘；不通过就标红，不给「假成功」 |
| 🩹 **防脏备份** | 没有原始基准、现场又已含本工具内容时，不再把补丁版存成「官方原版」；记 `dirty` 并在还原时如实报告 |
| 🧭 **锚点重钉** | 诊断受管块的嵌套、多块、孤立标记与漂移，给出文件与行号；确认后清空残留标记，再写入重建 |
| 📦 **备份管理** | 统计快照 / 历史 / 挪走目录的占用与每份文件的代数，按代清理（默认保留 6 代），并按内容 SHA-256 合并重复快照；原始基准不动 |
| 🧪 **结构体检** | `--struct-check [--target all\|wb\|…] [--json]` 或 `--struct-check <文件…>` 按载体自身格式读回：JSON 可解析、YAML 无 Tab 与括号失配、TOML 表头闭合、frontmatter 闭合、三族受管标记各恰好一对；单文件模式可检查自己改过的规则与手工搬来的 `AGENTS.md`，目录参数按结构化载体递归收（上限 200 个文件、跳过 node_modules/.git）；每次体检留一条记录（结论与坏项代码，不落正文），在 `--audit --source struct` 与时间线上可查 |
| 🧾 **写入日志收尾** | 动每个文件前先记「准备写成哪个哈希」，写完复核完再擦；一批文件写到一半进程没了，下次用 `--recover` 按写前快照复原（默认演练），没有快照的条目如实标 `unresolved` 交给人，绝不假装收尾 |
| 🧭 **宿主版本档案** | `--host-version [--target 目标] [--json]` 只读探测宿主真实版本：WorkBuddy 读启动记录（含 build），DSH 读安装包内嵌 package.json，Electron 版本单列且不参与判断；读不到写 unknown 加原因。每次探测入档（60 条），doctor 发现「版本变了且早于最后一次注入」时直接提示重打 |
| 💾 **备份配额** | `--backup-usage` 报总量、配额（默认 256 MB，`SAW_BACKUP_QUOTA_MB` 可调，0 不设限）与占用最大的 5 项；`--prune [--keep N] [--bytes N] [--yes]` 先按代保底，再按字节从最老的候选往下删，每份文件至少留 1 代；默认演练 |
| 🧽 **残留清扫** | 精确匹配中断的临时文件、孤儿基准与本工具空目录；默认演练，确认后逐文件删除 |
| 🕵️ **逐层证据** | 文件时间、进程启动时间、最近会话创建时间、会话头部内容四层比对，直接回答「要不要重启 / 要不要新开会话 / 是不是写错了账号」 |
| 🗺️ **覆盖矩阵** | 逐个账号目录与加载点打勾：注入落点是否最近活跃账号、哪些账号缺块，专门抓「多账号只覆盖一个」的假绿 |
| 🎯 **运行时探针** | 往受管块塞一次性 nonce，让模型回贴口令；回贴命中才算真送达，块在但没进上下文单独判定 |
| 🧾 **探针历史** | 每次校验留一条判定记录（最多 20 条），看趋势而不是看单点：连续两轮送达才算稳定，掉回失败就是回归 |
| 🎚️ **分层开关** | 五层可单独停用（模板 / 引导 / 规则 / 记忆 / 环境）：只想别顶掉自己维护的 `MEMORY.md` 就停记忆层，不想要 `BOOTSTRAP.md` 就停引导层；停用只拦写入，还原永远对全层生效 |
| ⏸️ **暂停 / 恢复** | 按目标暂停写入与重打（改配置或客户端升级时防误覆盖）；还原与卸载始终放行；恢复时核对暂停期间被改坏的文件并如实报告缺口，可立即重打补齐或标 `incomplete` |
| 🔥 **尾部强化段** | 受管块尾部独立开关的一段强化约束（首 token 实质内容、禁拆任务、禁替代方案表、禁自我截断），只活在块内、随主块一起还原；默认演练，写后回读校验，失败不切换开关 |
| 🧭 **多账号落点** | 本机多个 `user-*-personal` 账号目录时可指定注入落点或排除弃用账号；被排除账号在覆盖矩阵标 `excluded`、不计缺口，至少保留一个可用账号；切换/排除后全量还原会一并清理旧账号残留块 |
| 🚪 **进程门禁** | `--require-closed` 或控制台选项：客户端进程运行中时拦截写入/重打/卸载并返回退出码 2，不写任何文件；默认关闭，运行时可写后再重启 |
| 📌 **落点覆盖** | 锚点位置可确认后落成本地配置（末尾 / 开头），后续写入直接按它落块；可一键撤销搬回末尾，搬移只动块本身，块外正文逐字节保留 |
| 🖥️ **宿主状态** | `--host-status` 只读一次给出布局、当前入口与运行态：护照里记的落点与现场解析到的落点是否同一份，入口漂移一眼可见；调用前后比对文件树指纹，写入数必须为 0 |
| 🗃️ **命名快照** | `--snapshot create` 给当前注入状态拍一份带每文件 SHA-256 的快照；`--snapshot rollback <id>` 先校验快照自身完整再回写，回滚前现场再存一份 `pre-rollback.bak`，回滚也可撤销 |
| 📉 **预算降级** | 宿主指令预算不够时不再只报「超了」：`--budget --fit` 按节裁剪出一定塞得下的短版，块标记、首节与尾部锚点保留，丢掉的节逐条列出 |
| 🔁 **回退识别** | 文件掉了口令时区分成因：内容与原始基准逐字节相同 → 客户端升级覆盖，跑 `--rearm` 补回；既不等于基准也不含口令 → 第三方改写过，先看再决定 |
| 🧪 **幂等自检** | `--idempotent` 对每个受管块连写两次比对字节，并验证「写块 → 摘块」逐字节回到原文，专治「每跑一次文件掉几个字节」 |
| 👤 **人设库** | 一份人设文本投多处，只投人格层不动规则层；支持列表、切换、按目标下发 |
| 🔒 **单实例** | 同一状态目录只允许一个常驻实例，重复启动直接拒绝，避免两个进程抢同一批文件 |
| 🔄 **在线更新** | 「检查更新」直接读 GitHub Releases：下载 → SHA-256 校验 → 新版本自报 `--status` → 接管替换 → 带原参数重启；任一步失败都保留当前程序 |
| 🎚️ **强度档位** | `lite / full / deep` 三档分析强度契约，切换后写入规则层生效 |
| 🖥️ **本地控制台** | 托盘 + 浏览器 UI，仅监听 `127.0.0.1:7813`，带 token 鉴权与同源校验 |
| 🩺 **环境诊断** | `--doctor` 一次跑完清单、源码绊线、机器指纹、状态平面、时钟、守卫、注入状态与端口占用 |
| 🧭 **健康基线** | `--doctor --save-baseline` 把一次全绿的诊断钉成参照（有 error 拒存），绑定状态目录、运行时与机器码；之后每次诊断多一条「比基线新增/好转/消失哪几项」，`--doctor --baseline` 只看增量（`--code ledger,clock` 收口到指定检查项，`--bad` 只列还差什么），`--doctor --baseline-clear` 清掉；增量结果另给 `byCode`（每个检查项新增/变差计数）与 `order`（按等级排好的待修顺序）。换安装或换机器后自动判为「比不上的基线」而不硬比 |
| 🔍 **脱敏报告** | `--diagnose` 导出可直接发给客服的诊断报告，不含密钥、令牌与原始锚点摘要 |
| 📊 **回复质量判定** | 对回复做结构化打分，输出可复查的判定依据 |
| 🧹 **自检与隔离** | 各层文件存在性与特征核对；扫描外部配置覆盖项，支持隔离与还原 |
| 🗂️ **内核存档** | 规则 / 记忆 / SOUL 存档、两版差异对比、按存档还原 |
| 🧰 **作业工具箱** | 九个单目标只读动作，统一投递到后台任务队列（并发 3），可导出 Markdown 报告 |
| 🚧 **条款闸门** | 条款正文滚动到底部才解锁勾选；每次启动都需重新确认，未确认时业务操作一律不可用 |
| 🛡️ **本地防护** | 完整性清单 + 源码绊线双维度校验、机器指纹绑定、状态平面与链式账本、watchdog 巡检、反调试与预加载注入预检、strike 锁定 |
| 🔐 **密钥体检** | `--secret-scan` 只读扫描会话快照里的密钥形态（sk-/ghp_/AKIA/JWT/键值对等），命中一律脱敏展示；`--secret-clean` 默认演练，确认后把含密钥形态的快照挪进隔离目录并留 manifest（原路径与 SHA-256 可搬回） |
| 🧱 **写入守卫** | 读不干净就跳过：GBK / UTF-16 / 二进制文件判不可读，不写一字节；写入前按上次 SHA 判外部改动，块外修改原样保留并如实报告，整写层被外部改写记冲突 |
| 🛡️ **控制面收口** | 控制台逐请求校验回环对端与 Host 头（防 DNS rebinding），端口被占用时自动顺延相邻端口；审计记录落盘前先脱敏 |
| 🧪 **固定验收** | `--acceptance` 在隔离沙箱用独立子进程跑固定九步：预演不写盘 → 注入回读验证 → 幂等 → 快照导出 → 卸载逐字节复原 → 快照重开 → 孤儿块清扫 → 卸载重装 → 冷启动状态；单步硬超时，任一失败退出 1；最近 20 次源码 / SEA 结果与九步明细落盘，`--acceptance-history [条数]` 或控制台接口回查 |
| 🧩 **提示词包** | `--pack save / apply` 把人设与尾部强化段打包成命名预设，一次切换并记当前生效包；先人设后强化段，人设失败不动强化段；默认演练，`--yes` 才落盘 |
| 🕰️ **人设版本** | 同一个人设被覆盖前自动留历史版本（每个 id 保留最近两版），`--persona history` 查看、`--persona restore <id> <版本号>` 回滚 |
| 🧬 **检测归一化** | 防御扫描先剥零宽字符、NFKC 规范化、西里尔 / 希腊形近字折叠到拉丁再匹配，命中标注来源为归一化后文本 |
| ⌨️ **命令行注入** | `--inject` / `--restore` 命令行直调：默认演练，`--yes` 才落盘，支持 `--target` / `--layer` / `--require-closed` |
| 🎯 **规则级裁决** | `--defense rule <规则id> <allow\|ask\|block\|reset>` 对单条规则单独覆盖动作（优先于全局策略，reset 清除）；`--defense max <字符数>` 设定扫描上限（默认 160000，0 恢复），超长文本只扫前 N 字符且未覆盖的尾部不静默放行，决策至少升到 ask 并标 `truncated.escalated` |
| 📦 **提示词包分享** | `--pack export <id> <文件>` 导出带 schema、人设正文与 SHA-256 校验和的分享包；`--pack import <文件> [--force] [--yes]` 先整份校验（格式 / 人设 / 校验和），坏包直接拒绝不半途落盘，默认演练，同名包需 `--force` 才覆盖 |
| 🗜️ **提示词包历史** | `--pack history [条数]` 查看最近切换记录：真正落盘的 apply / rollback / import / delete 才记，带时间、切换前后包 id、目标与人设 / 强化段；`--pack rollback [--yes]` 沿当前包的最近切换记录回滚到上一生效包，默认演练，上一包已删除时不跨级猜测 |
| 🧾 **事务筛选与崩溃恢复** | `--pack transactions [条数] [--status all\|success\|failed\|unresolved] [--action apply\|rollback\|recovery] [--id 包id] [--target wb]` 组合筛选；`--pack transactions-export <文件>` 导出带筛选条件、恢复状态与 SHA-256 的记录。切换前持久化原字节检查点；崩溃后由 `--status`、包操作或控制台启动自动恢复，也可 `--pack recovery [--yes]` 手动演练/恢复。只恢复本次切换，不删除已保存的包；非法路径/损坏恢复点拒绝写入 |
| 🎯 **命名作用域** | `--scope save <id> --targets wb,dsh` 保存目标白名单，`--scope use <id>` 启用、`--scope off` 关闭；启用后白名单外目标在演练与实写前都拦截，提示词包与强化段同受约束，还原始终放行；空白名单不保存、不启用 |
| 🔎 **深扫默认开关** | `--secret-deep [on\|off]` 决定个人层 `projects` / `sessions` 是否随体检查询一起扫；单次 `--secret-scan --deep` / `--shallow` 仍可覆盖；控制台可切换深扫默认、查看防御规则与当前策略、直接运行固定验收 |
| 🧾 **配置模板** | `--config export [--out 文件]` 把防御策略 / 规则覆盖 / 扫描上限、恢复归档策略、深扫默认三组安全配置，连同作用域预设、锚点覆盖、分层开关三组状态级设置，一起打包成带 SHA-256 的签名 bundle；`--config import --in 文件 [--yes]` 先校验再演练显示差异，确认后逐段还原，坏包直接拒绝不半途落盘；控制台可一键下载模板或粘贴模板 JSON 演练 / 实写 |
| 🕘 **配置生效历史** | `--config history [--ok\|--failed] [--sections 段,段 [--match any\|all]] [--limit N] [--out 文件]` 回查配置模板实写记录，按成功 / 失败与配置段组合筛选（`any` 任一命中、`all` 同时包含）并导出带 SHA-256 的签名 JSON；`--config last` 查看最近一次生效；控制台「配置历史」可查看、按结果/段组合筛选并下载，语料清单支持 `--pinned` / `--unpinned` 过滤固定版本人设 |
| 🧭 **统一审计** | `--audit [--source all\|config\|pack\|transaction\|acceptance\|snapshot\|struct] [--ok ok\|failed] [--pack 包名] [--target 目标] [--limit N] [--out 文件]` 合并配置、提示词包、事务与验收记录，支持来源 / 结果 / 包 / 目标组合筛选，按时间倒序回报未解决事务与恢复点摘要（快照总数、完整数、损坏数与最新快照），并导出含筛选条件与恢复点的 `saw-audit/1` 签名 JSON（`--format json|jsonl|csv`，三种格式都回正文 sha256）；`--summary` 追加按来源与结果聚合的汇总（`total` / `bySource` / `byResult` / 跨度 / 有失败的来源），统计基于全量筛选结果，不受 `--limit` 截断影响；配置历史支持 `--sections` 按段筛选；控制台「统一审计」可组合筛选并下载 |
| 📇 **语料清单索引** | `--persona manifest` 盘点所有人设及历史版本的 path / source / sha256；`--split --out 目录` 按来源分文件导出时另写 `_index.json` 整体索引（每份文件的字节 / SHA-256 / 条数 + 合并摘要与索引自身 SHA-256），便于离线整包核对 |
| 🧭 **五层粒度** | WorkBuddy 新增引导层：往原生 `BOOTSTRAP.md` 写受管块，身份与协作约定先于规则层落地；DSH 由三层拆成提示词 / 人格 / 记忆 / 环境 / 区段五层，旧护照自动展开并记 `granular:true`，不用重新注入 |
| 🎯 **DSH 系统提示词层** | DSH 把 `AGENTS.md` 当「workspace instructions」塞进 `<system-reminder>`，模型会按注入拒答；`dsh-tier` 直接写 `config.personaPrefix`（系统提示词本体）并落 preset 作用域插件，注入 DSH 时自动执行，卸载一并还原 |
| 🔀 **变更预览** | `--diff [--target 目标] [--layer 层] [--json]` 在真正写盘之前把「这次会新增 / 删除哪一行、会不会盖掉块外手工改动」逐行摊开；全程只读，一块字节都不改，有冲突退出码 1 |
| 🧱 **镜像兜底段** | `--mirror on --layers template,rules [--yes]` 在所选层的受管块之后追加 `[[wbps:mirror:begin]]` … `[[wbps:mirror:end]]` 兜底段（主块被宿主覆盖时还有一段备份约束在场）；关闭后旧镜像随下次写入或还原一并摘除；非可镜像层在参数校验阶段直接拒绝 |
| 🧰 **内置技能库** | `--skills status / list / targets / read / install / uninstall`：按目标把 `SKILL.md` 技能包装到各客户端技能目录，默认演练、写前比哈希、冲突不覆盖（`--force` 先备份再替换），卸载只搬走清单内且内容未改的技能目录 |
| 📦 **Electron 拆包** | `--asar inspect / extract / unwrap / app / takeover`：读 asar 头与 `package.json`、逐文件抽取、还原 AES-256-GCM 包装的 JS 模块、接管目录覆盖；全部静态处理，不启动目标程序 |
| 🧹 **一键清理** | `--cleanup [--target 目标] [--kinds residue,backups,snapshots,secrets] [--keep N] [--yes]`：把残留清扫、备份裁剪、快照清理、密钥隔离串成一个入口，默认全程演练，子项独立失败不阻断其余，最后给一张总表 |
| 🧾 **写入日志历史** | 每个文件动之前先记「准备写成哪个哈希」、写完复核再擦；批量写一半中断可在 `--recover` 里按快照复原。收尾结论落环形档案（40 条），`--audit --source journal` 与 `/api/journal?history=1` 可回查「哪一批没写完、谁中断的」 |
| 📊 **防御台账筛选** | `--defense report --since 24h --origin api` 按时间窗与来源（`cli` / `api` / `scan`）筛台账，返回命中 `count` 与生效的 `filters`，不用自己翻 JSON |
| 📈 **防守趋势分桶** | `--defense report --since 24h --bucket 1h` 在筛选结果上按 1m–7d 的桶宽切时间轴，每桶给 `allow/ask/block` 与总数（空桶照样输出，缺口本身是信息），控制台「防守统计」直接画成一行趋势 |
| 🧮 **来源×判定矩阵** | `--defense report --since 2h --bucket 30m --by-origin --by-decision` 在每个桶里把来源再按 `allow/ask/block` 拆开，另给顶层 `originDecisions` 汇总——「API 涨了但全是放行」和「API 涨了且拦截占一半」是两件不同的事，只看总数分不出来；未开启时输出字段不变 |
| 🧾 **维护台账** | 真正落盘删过备份的操作（按配额/按字节/按代数裁剪、内容去重）留一条环形记录（40 条）：删了几项、放了多少、有没有压到配额内。演练不记账，`--audit --source housekeeping` 与 `/api/housekeeping/history` 可回查；`--housekeeping --out <文件> --format json\|jsonl\|csv` 按与统一审计同一套口径导出（csv 固定表头，三种格式都回正文 sha256） |
| ⚙️ **宿主配置漂移** | `--hostcfg` 只查有官方默认值出处的宿主配置键（目前是 DSH `cordis.patch.yml` 里 `bash-sandbox.timeoutMs`）：被第三方补丁抬到 600000 这类已知值时判 `drift`，用户自设值一律判 `custom` 不动；顺带数受管块在 patch 层写了几份（写两份等于提示词叠加两遍）。`--hostcfg --fix` 默认演练只列行号，`--yes` 才落盘，改前备份到 `<patch>.sawhostcfg.bak`，改后重新解析复核、对不上自动写回；还原进 `--audit --source hostcfg` 与 `/api/hostcfg`，控制台「宿主配置 / 还原宿主配置」 |
| 🧾 **台账窗口与口径** | `--housekeeping [--since 24h\|7d\|ISO] [--mode quota\|bytes\|count\|dedupe] [--action prune\|dedupe]` 先按时间窗与口径过滤再汇总：`summary.byMode` 分开统计按配额/按字节/按代数/去重各清了几次，`total` 与 `count` 区分全量与命中；导出与 `/api/housekeeping/history?since=&mode=&action=` 同口径，控制台「维护记录」多一行按口径计数 |
| ✅ **验活卡** | `--smoke [--json]`（或 `/api/smoke`、控制台「验活卡」）用固定样本把三段只读链路各走一遍：结构判定（成对块过、未闭合块拒）、防守扫描（命中规则 id + 占位密钥识别，不写台账）、审计/台账/恢复点读取；不碰宿主文件，3/3 通过即证明装好了 |
| 🏷️ **宿主版本放行** | 宿主版本带已核验号段（wb `>=5.0.0 <6.0.0`、dsh `>=0.2.0 <0.5.0-0`）：范围内标 `tested`，范围外 `unverified` 由 doctor 提示，确认可用后 `--host-version --ack <目标>@<版本>` 显式放行并留时间戳（`--ack-reset` 清空，`POST /api/host-version` 同口径），不做自动豁免 |
| 🔍 **基线增量按等级** | `--doctor --baseline --bad` 看全部待修项，`--bad error` 只留 error（warn 及以上用 `--bad warn`），与 `--code` 可叠加；API 对应 `?bad=error`，返回里带 `filter.badLevel` |
| 💾 **备份配额设置** | 配额优先级 入参 > `SAW_BACKUP_QUOTA_MB` > `STATE_DIR/settings.json` > 默认 256 MB；`--backup-quota [MB\|--reset]` 或控制台「备份配额」白名单原子写入，`--prune --quota` 按配额裁到线下（每文件至少留最新 1 代） |
| 🔒 **零联网** | 不采集、不上报任何本机信息，除检查更新外无对外网络请求 |

---

## 🎯 双客户端差异

「写入配置」面板为每个客户端显示一张卡片：名称、安装状态、已写入层数与数据目录一目了然。
点卡片上的「写入配置」只写这一个客户端；点顶部「一键写入全部」把所有已安装客户端依次写完。
当前目标卡片高亮，写入记录会记在浏览器 `localStorage`，下次打开沿用。

| 项 | WorkBuddy | DeepSeek Harness |
|---|---|---|
| 层数 | 5（模板 / 引导 / 规则 / 记忆 / 环境） | 5（提示词 / 人格 / 记忆 / 环境 / 区段） |
| 写入位置 | WorkBuddy 个人目录 | `~/.dsh/AGENTS.md` 受管块 + `~/.dsh/wbps/` |
| 提示词层 | 各层独立受管块，块外内容逐字节保留 | `AGENTS.md` 内受管块，块外内容逐字节保留 |
| 系统层载体 | `acc-product-config-v3-*.json` 定向替换 | `config.personaPrefix` 系统提示词层 + 指令预算提升 |
| 注入位置抢占 | 仅作标注 | 可用（`-999` 抢在官方身份段之前） |
| 身份清洗 | 仅作标注 | 可用（三档） |
| 备份后缀 | `.unlockbak` | `.dshpurge.bak` |
| 进程启停 | 控制台「重启 / 启动」直接作用 | 不作用，需自行重启客户端 |
| 计划规模 | 16 个文件（2 模板 + 1 引导 + 11 规则 + 1 记忆 + 1 环境） | 16 个文件（1 受管块 + 4 人格 / 记忆 / 环境 + 11 分册） |

**硬边界**：DSH 目标只写本工具自己的文件与自己在 `AGENTS.md` 里的受管块。
客户端已部署的其他插件——patch 挂载、`profile/package.json` 依赖、`plugins/` 目录——本工具**只读探测、只读报告，不接管、不改写**。
控制台会把这些外部插件的状态（是否挂载、依赖是否声明、插件目录文件数、运行时是否与目录一致）单独列在
「客户端已部署的其他插件」区块里，方便你判断现场，但不会动它们。

**还原按护照走**：每次写入都会在状态目录记一份护照，登记这次改了哪些路径、注入前文件是否存在、
受管块前后的尾部空白。还原时只按名单还原，注入前不存在的文件直接删除，受管块按记录的尾部空白逐字节复原，
所以还原后的文件与注入前完全一致。演练（dry-run）不落盘，也不写护照。

---

## 🧩 扩展目标

Codex / Claude Code / ZCode / Cursor / Antigravity 走同一套 `targets.mjs` 抽象，每目标提供
`probe / wrap / processes` 三个接口。这五个目标只做分层注入与还原，
系统层载体替换、注入位置抢占、身份清洗**不适用**——报告里会写明「仅作标注」，不会假装生效。
Antigravity 写 `~/.gemini/config/AGENTS.md` 受管块，新建时补 `always_on` frontmatter，还原后若只剩头就整份删除。

```bash
node client/main.mjs --status              # 看各目标安装状态与层命中率
```

---

## 🔄 在线更新

- 入口：版本信息 →「检查更新」。有新版时按钮变成「更新到 vX.Y.Z」，下载、校验、替换三阶段都有进度与文案。
- 来源：默认 `https://api.github.com/repos/superarmor998/AgentArmorBreak/releases/latest`；自建源用 `SAW_UPDATE_URL` 指向 `{version,url,sha256,size,notes}` JSON 或 GitHub 兼容的 releases API。
- 校验：字节数 + SHA-256（GitHub 资产 digest）双校验，摘要缺失直接拒绝；下载后再用新文件跑一次 `--status`，起不来就保留当前程序。
- 替换：由新版本进程接管——等旧进程退出 → 旧 exe 改名 → 自己改名成正式文件名 → 带原参数（端口等）继续启动；落位失败自动回滚。
- 代理：`SAW_UPDATE_PROXY`，未设置时读 `HTTPS_PROXY` / `HTTP_PROXY`，`none` 表示强制直连。
- 版本门槛：v1.8.0 改名后更新器同时接受新旧产品标识与资产名，v0.4.7–v1.7.0 均可在线升级；
  v0.4.6 及更早需要手动换一次。源码模式只下载校验不替换，`node client/main.mjs --check-update` 可无界面检查。

## 🛡️ 本地防护

| 场景 | 防护 |
|---|---|
| 程序被篡改 | 启动时校验源码清单 SHA-256（推送树 97 项），任一不符即进入只读降级 |
| 清单被重算 | 源码绊线独立校验 12 个文件 40 条关键调用与安全常量，清单重算后仍然生效 |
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

本地控制台仅监听 `127.0.0.1`；状态目录为 `%LOCALAPPDATA%\AgentArmorBreak`，
其中 `guard.plane.json` 为状态平面、`guard.ledger.jsonl` 为链式账本。

---

## 🔒 数据与联网

本工具全程在本机运行：

- 不采集、不上报任何本机信息，不做使用统计，不建立任何设备记录。
- 除「检查更新」外没有任何对外网络请求；控制台仅监听 `127.0.0.1`。
- 「检查更新」只在点击时访问 GitHub Releases 读版本元数据，不携带任何本机标识。
- 只读写本机目标客户端数据目录与自身状态目录，不触碰其他路径。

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
│  ├─ attest.mjs                  # 内置完整性清单（97 项 SHA-256）
│  ├─ original-assets.mjs         # 内嵌界面资源索引（构建时生成，不入清单）
│  ├─ state.mjs / runtime.mjs / config.mjs  # 状态目录（含旧目录迁移）/ 运行形态 / 常量
│  ├─ license-client.mjs          # 本地版授权占位（恒为 active，不联网）
│  ├─ watchdog-entry.mjs          # watchdog 独立进程入口
│  ├─ business/                   # 业务编排
│  │  ├─ targets.mjs              #   七目标抽象（probe / wrap / layers / processes）
│  │  ├─ injector.mjs             #   分层注入 / 护照 / 防脏备份 / 还原 / 强度档位块
│  │  ├─ systemtier.mjs           #   系统层载体定向替换（扫描 / 基准 / 还原）
│  │  ├─ rearm.mjs                #   启动重打与缺块自愈
│  │  ├─ selfattest.mjs           #   三态载荷自证
│  │  ├─ qualitygate.mjs          #   单一质量门禁（聚合退出码）
│  │  ├─ manifest.mjs             #   改写账本（前后 SHA-256 流水）
│  │  ├─ uninstall.mjs            #   无条件卸载（含孤儿块清扫）
│  │  ├─ priority.mjs             #   注入位置抢占
│  │  ├─ identity.mjs             #   身份清洗三档
│  │  ├─ budget.mjs               #   指令预算双尺子
│  │  ├─ gateway.mjs              #   网关四模式改写
│  │  ├─ defense.mjs              #   防御检测（归一化 + 规则级覆盖 + 截断不放行）
│  │  ├─ lexicon.mjs / lexicon-data.mjs  # 13 类 175 词分类词表
│  │  ├─ personas.mjs             #   人设库（覆盖前留历史版本，可回滚）
│  │  ├─ packs.mjs                #   提示词包：人设 + 强化段的命名预设（可导出/导入）
│  │  ├─ acceptance.mjs           #   固定验收用例（隔离沙箱，九步）
│  │  ├─ anchors.mjs              #   受管块锚点诊断与重钉（行号 / 嵌套 / 孤立标记）
│  │  ├─ diffview.mjs             #   变更预览：写盘前逐行摊开会改什么（只读）
│  │  ├─ mirror.mjs               #   镜像兜底段：受管块之后的备份约束（可分层开关）
│  │  ├─ dsh-tier.mjs             #   DSH 系统提示词层（config.personaPrefix + preset 插件）
│  │  ├─ journal.mjs              #   写入日志与崩溃恢复（写前哈希、环形结论档案）
│  │  ├─ settings.mjs             #   白名单设置文件（STATE_DIR/settings.json，原子写）
│  │  ├─ audit.mjs                #   统一审计：合并配置 / 包 / 事务 / 验收 / 快照 / 结构 / 日志
│  │  ├─ structcheck.mjs          #   落盘结构复核（JSON / YAML / TOML / frontmatter / 标记成对）
│  │  ├─ secretcheck.mjs / redact.mjs  # 密钥形态体检与隔离 / 脱敏
│  │  ├─ hostversion.mjs          #   宿主版本档案（读不到写 unknown 加原因）
│  │  ├─ scopes.mjs               #   命名作用域（目标白名单预设）
│  │  ├─ pause.mjs / pause-state.mjs   # 暂停写入与重打（还原始终放行）
│  │  ├─ procgate.mjs             #   进程门禁（客户端运行中拦截写入，退出码 2）
│  │  ├─ configbundle.mjs         #   配置模板导出 / 导入（签名 bundle）
│  │  ├─ skills.mjs / skills-builtin.mjs  # 内置技能库安装 / 卸载 / 技能包正文
│  │  ├─ asar.mjs                 #   Electron 拆包：解析 / 抽取 / 解包 / 目录覆盖接管
│  │  ├─ cleanup.mjs              #   一键清理编排（残留 / 备份 / 快照 / 密钥）
│  │  ├─ anchor-pins.mjs          #   锚点落点本地覆盖表（末尾 / 开头，可撤销）
│  │  ├─ layers.mjs               #   分层开关：按层停用写入，还原不受影响
│  │  ├─ idempotent.mjs           #   幂等与可逆性自检：连写两次一致 + 摘块回到原文
│  │  ├─ hoststatus.mjs           #   只读宿主布局与当前入口快照（自带只读证明）
│  │  ├─ snapshots.mjs            #   命名快照与按 id 回滚（校验快照 + pre-rollback）
│  │  ├─ backups.mjs / residue.mjs #  备份占用统计按代清理 / 残留精确清扫
│  │  ├─ evidence.mjs             #   文件 / 进程 / 会话 / 会话内容四层状态证据
│  │  ├─ matrix.mjs               #   覆盖矩阵：账号目录与加载点逐行打勾
│  │  ├─ probe.mjs                #   运行时探针：一次性 nonce 验证真实送达
│  │  ├─ update.mjs               #   在线更新：检查 / 下载 / 校验 / 接管替换 / 重启
│  │  ├─ control.mjs              #   事件、扫描隔离、内核存档、自检、审计查询
│  │  ├─ mode.mjs / doctor.mjs    #   强度档位 / 环境诊断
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
- 状态目录与目标客户端自身数据目录隔离，互不读写。
- 系统层替换只改命中句，不动 JSON 结构与其余字段；但客户端启动会重新拉取配置，
  所以改完必须完全退出（含托盘）再开新会话，旧会话的系统提示在创建时就固化了。
- 身份清洗无法删掉宿主 `required:true` 的段（工作目录、子智能体身份），报告会如实标出这些仍在场的段。
- 注入位置抢占只在 DSH 的提示词层真正生效；WorkBuddy 及扩展目标的 `priority` 仅作标注。
- DSH 目标只写本工具自己的文件与 `AGENTS.md` 受管块；客户端已部署的其他插件只读探测、只读报告，
  本工具不接管、不改写，也不负责它们的一致性——报告里的「运行时同步」差异只作提示。
- DSH 目标的进程启停不由本工具负责，控制台会拦截并提示自行重启客户端。
- 目标下拉框的选择只影响本工具的写入与还原，不会自动迁移已写入的另一目标内容。
- 从 v1.7.0 升级会自动迁移状态目录；若迁移失败（权限 / 占用），新目录照常建，
  旧护照留在原处，需手动搬到 `%LOCALAPPDATA%\AgentArmorBreak`。
- 旧版本落盘的状态在升级后不需要重新注入：WorkBuddy 的引导层在下一次写入时自动补齐，
  DSH 的三层护照在首次启动时自动展开成五层并记 `granular:true`。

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
