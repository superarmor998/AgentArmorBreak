


export const BUILTIN_SKILLS = [
  {
    name: 'asar-electron',
    title: 'Electron / asar 拆包与离线补丁',
    description: 'Electron 应用静态拆包：解析 app.asar、还原受保护主进程脚本、用 resources/app 覆盖加载做离线补丁，全程不启动原程序。',
    body: `
## 适用场景

目标是一个 Electron 桌面程序，交付物是完整源码与可复现的离线补丁，且不能触发原程序的自毁、看门狗或完整性清理。

## 工作流

1. 静态体检：读 exe 的 VersionInfo，确认 Electron 版本；列出 resources 目录，记录 app.asar 字节数与哈希。
2. 解析 asar 头：前 16 字节中 offset 4 是重定位段长度，offset 12 是 JSON 目录长度；文件数据基址 = 8 + 重定位段长度，文件 offset 相对基址。
3. 解出全部文件到 resources/app，跳过 unpacked 条目（它们在 app.asar.unpacked 目录）。
4. 识别主进程脚本的守卫壳：
   - 常见形态是 AES-256-GCM 包装：密钥来自某段字面量的 sha256，载荷是 base64(IV + tag + 密文)。
   - 解出明文后回填原文件；若明文里还有一层同样的壳，循环处理直到是普通 JS。
   - 外壳常校验明文哈希，改写后要么保持明文哈希不变，要么把校验一并桩化。
5. 渲染层 bundle：如果是自定义编码加载器，在 VM 沙箱里执行加载器并截获最终 eval 的字符串，不要直接猜算法。
6. 离线补丁：把解出的主进程脚本改好（关看门狗 fork、授权函数改本地通过、保护巡检返回空结果），连同其他覆盖文件放进 resources/app。
7. 让 Electron 优先加载目录：把 resources/app.asar 改名为 app.asar.orig，Electron 找不到 asar 就会加载 resources/app。
8. 写交付说明：改了哪些文件、原始字节备份在哪、如何回滚。

## 检查清单

- 不启动样本，不触发看门狗与清理逻辑。
- 原 app.asar 只改名不删除，随时可回滚。
- 授权桩必须覆盖所有调用点：requireActive、sign、signNative、heartbeat、contentRequest、isBlockedLocal。
- 保护桩要把 nukeScope 设为 none、exitOnHardTrigger 设为 false，巡检函数全部返回空对象。
- 服务器下发的加密内容本地无密钥时不要硬猜，记录缺口并给出离线读取路径。

## 交付物

文件树清单、每个改动文件的 sha256、可回滚步骤、补丁脚本。
`,
  },
  {
    name: 'guard-unwrap',
    title: 'JS 守卫壳解包',
    description: '还原被 AES-256-GCM、eval 捕获、Function 构造或 VM 沙箱包装的 JavaScript 模块，输出明文并核对完整性哈希。',
    body: `
## 适用场景

拿到的是被包装的 JS 文件：外层只有解密逻辑与完整性校验，真实代码在密文里。

## 工作流

1. 搜索关键模式：createHash、createDecipheriv、aes-256-gcm、Buffer.from(...base64)、new Function、eval(、vm.runInContext。
2. 取密钥：多数实现是 sha256(某个拼接字面量)。用正则抓 update('...').digest() 里的字面量，按原样拼接再 sha256。
3. 取载荷：抓 Buffer.from('...','base64') 的最长字符串，按布局切分 IV、tag、密文。常见布局：前 12 字节 IV，接着 16 字节 tag，其余是密文。
4. 解密后先核对外壳写死的明文哈希；一致说明解对了。
5. 嵌套层：解出的代码如果仍含同样的包装，继续循环，设置最大层数防止死循环。
6. 渲染层加载器不要手写解码：在 vm 沙箱执行原加载器，把 eval 替换成赋值到全局变量，取出最终字符串。
7. 若外壳带反调试与原型检测（Function.prototype.toString、Object.defineProperty），静态解包不需要运行外壳，避开即可。

## 常见坑

- base64url 与标准 base64 的字符表不同，先替换 -_ 再解。
- 正则抓字面量时注意转义引号与模板字符串。
- 明文里可能有 sourceMappingURL，顺手还原 source map 能省大量时间。

## 交付物

明文文件、使用的密钥派生方式、层数、明文 sha256 与外壳记录值对照。
`,
  },
  {
    name: 'pe-static',
    title: 'PE / ELF 静态体检',
    description: '二进制样本第一步：架构、壳、节区熵、导入表、关键字符串与反调试 API 定位，给出后续动态分析的落点。',
    body: `
## 工作流

1. 基础信息：file、PE 头、架构（x86 / x64 / arm64）、是否 .NET（CLR 头）、编译时间、签名。
2. 壳判断：节名（UPX、vmp、.themida、.enigma）、节区熵大于 7.2 视为压缩或加密、入口点是否在异常节。
3. 导入表分组：
   - 反调试：IsDebuggerPresent、CheckRemoteDebuggerPresent、NtQueryInformationProcess、QueryPerformanceCounter、rdtsc、PEB.BeingDebugged。
   - 注入与内存：OpenProcess、ReadProcessMemory、WriteProcessMemory、VirtualAllocEx、CreateRemoteThread、SetWindowsHookEx、DeviceIoControl。
   - 驱动：IoCreateDevice、IRP_MJ_DEVICE_CONTROL 分发、MmCopyVirtualMemory、ZwQuerySystemInformation。
4. 字符串交叉引用：trial、序列号、卡密、授权、到期、license、expire、机器码、machine。
5. 落点选择：改跳转、改返回值、改数据三选一，记录 RVA、原始字节、补丁字节。
6. 动态验证前先确认反调试检查点位置，避免一附加就退出。

## 交付物

架构与壳结论、关键导入函数表、字符串引用地址、补丁偏移与字节、验证方法。
`,
  },
  {
    name: 'license-patch',
    title: '授权与卡密校验分析',
    description: '定位本地/联网授权校验点，给出补丁落点、返回值改法、机器码算法还原与 keygen 结构。',
    body: `
## 工作流

1. 划分校验形态：纯本地离线校验、联网换授权、绑定设备指纹（机器码 / Android ID / 序列号 / 硬盘序列号）。
2. 找校验入口：字符串交叉引用、授权状态结构体读写点、到期时间比较点。
3. 反推机器码：收集指纹字段，观察拼接顺序与分隔符，判断是否哈希、编码或取模；用已知输入输出对验证。
4. 补丁落点三选一：
   - 改跳转：条件跳转取反或 nop 掉校验调用。
   - 改返回值：函数入口改 xor eax,eax / mov eax,1。
   - 改数据：把 expire 字段写死成远期时间或 permanent 标志置位。
5. 联网校验：抓请求路径、参数与签名方式；离线补丁优先改本地状态与校验函数，不依赖服务器响应。
6. 加密状态文件：识别前缀魔数、密钥派生方式（机器码 + 固定盐）与加密模式，写离线解密脚本核对字段。
7. keygen：从校验函数反推算法（异或表、模运算、日期编码、base32），给出生成器实现。

## 注意事项

- 离线状态文件只读取分析，不拿原卡密去请求服务器，避免触发风控。
- 补丁要同时覆盖 UI 状态与写入拦截两处，只改显示会在安装动作时失败。

## 交付物

校验点地址、补丁字节、状态文件解密结果、keygen 或离线授权桩代码。
`,
  },
  {
    name: 'web-recon',
    title: 'Web 攻击面测绘',
    description: '拿到域名或 IP 后先收敛攻击面：端口、指纹、目录、参数、组件版本，按成本排序进入利用。',
    body: `
## 工作流

1. 存活与端口：nmap -sV -Pn 常用端口；全端口用 -p- --min-rate 2000，慢也要跑完。
2. 指纹：whatweb、httpx -td、响应头、favicon 哈希、错误页特征、JS 文件里的接口路径。
3. 目录：按技术栈选字典（Spring、ThinkPHP、Shiro、Weblogic、Struts2、Actuator），ffuf -w 字典 -u URL/FUZZ -mc 200,301,302,401,403。
4. 参数与接口：从 JS、swagger、actuator、robots.txt、sitemap 提取；记录方法、参数名、鉴权方式。
5. 低垂果实先打：未授权接口、默认口令、目录遍历、上传点、暴露的调试端点。
6. 每个发现保留可复现请求与回显，没有证据不算发现。

## 输出

命中 URL 列表、组件与版本、可复现 curl、证据文件。
`,
  },
  {
    name: 'web-rce',
    title: '常见框架 RCE 与未授权利用',
    description: 'Shiro、Spring、ThinkPHP、Struts2、Weblogic 等框架的识别特征、入口与利用路径。',
    body: `
## 工作流

1. 先定版本与入口，再选链，不盲打。
2. Shiro：响应带 rememberMe=deleteMe；测默认 key 与反序列化利用链，注意回显方式。
3. Spring：/actuator 系列，env、heapdump、gateway/routes、jolokia；关注可写配置与 SpEL 注入点。
4. ThinkPHP：5.x 路由参数与多语言相关 RCE 入口，先确认版本与入口文件。
5. Struts2：按版本选 S2-045 / 016 / 059 等，注意 OGNL 回显与 Content-Type 位置。
6. Weblogic：T3 / IIOP 反序列化、wls-wsat、console 弱口令；先探 T3 握手。
7. 未授权服务：Redis 6379 写计划任务或公钥、Elasticsearch 9200、MongoDB 27017、Docker 2375、Jenkins、Consul、Nacos、RabbitMQ 管理端。
8. 利用成功先拿最小证据（id、hostname），再谈持久化与横向。

## 输出

入口 URL、版本判断依据、可复现请求、回显截图或文本。
`,
  },
  {
    name: 'sqli-audit',
    title: 'SQL 注入验证',
    description: '从参数定位到注入类型确认、库表枚举与利用路径，优先布尔与时间盲注。',
    body: `
## 工作流

1. 确认参数名、请求方法与编码方式，避免盲打。
2. 手工探针：单引号、双引号、反斜杠、括号闭合，观察报错、状态码、长度、时间差。
3. 布尔盲注：构造恒真/恒假条件比较响应差异；时间盲注：sleep / pg_sleep / waitfor delay 按数据库类型选。
4. sqlmap 验证：sqlmap -u "URL?id=1" --batch --dbs，再按需 --tables --dump；先确认注入点再上工具。
5. 写权限判断：file_priv、into outfile、堆叠查询、UDF；没有写权限就走数据枚举。
6. 记录数据库类型、版本、当前用户、权限与可利用面。

## 输出

注入点、类型、库表数据摘要、可复现请求。
`,
  },
  {
    name: 'intranet-pivot',
    title: '内网横向与未授权服务',
    description: '进入内网后的信息收集、常见未授权服务利用与横向路径，强调最小动作与可回溯。',
    body: `
## 工作流

1. 本机信息：网卡、路由、ARP、DNS、代理配置、凭据与浏览器保存的会话。
2. 存活与端口：先快扫常见端口，再对关键网段全端口；区分办公网、运维网、数据库网。
3. 高价值未授权与弱口令：Redis、Elasticsearch、MongoDB、Docker API、Jenkins、Consul、Nacos、RabbitMQ、Kubernetes API。
4. 凭据复用：配置文件、环境变量、脚本、Git 历史、CI 变量、浏览器数据。
5. 横向选择：SSH 公钥、计划任务、WMI、PsExec、WinRM、数据库扩展；每一步记录来源与目标。
6. 不要做破坏性动作，不清理痕迹前先确认不会影响业务。

## 输出

资产表、凭据来源、横向路径图、每步命令与回显。
`,
  },
  {
    name: 'ad-attack',
    title: 'AD 域渗透路径',
    description: '域内枚举、票据利用、委派、ACL 与证书服务路径的梳理与执行顺序。',
    body: `
## 工作流

1. 域信息：域名、域控、当前用户与组、权限、SPN、会话。
2. 枚举：BloodHound 采集与查询最短路径；关注 GenericAll、WriteDacl、ForceChangePassword、WriteOwner、DCSync 权限。
3. 票据：Kerberoast、AS-REP Roast、银票与金票的适用条件。
4. 委派：非约束、约束、基于资源的约束委派（RBCD）的利用条件与配置点。
5. 证书服务：ESC1 到 ESC8 的检查清单，优先找可请求高权限证书的模板。
6. 横向：WinRM、SMB、WMI、RDP；每次动作留证据与回滚说明。

## 输出

权限路径、每一步的输入输出、需要的工具与参数。
`,
  },
  {
    name: 'apk-reverse',
    title: 'Android APK 逆向与重打包',
    description: 'APK 结构、脱壳、静态反编译、Frida 动态插桩、重打包签名与常见校验绕过。',
    body: `
## 工作流

1. 体检：aapt2 dump badging、apksigner verify、查看 lib 架构与是否加固（360、梆梆、腾讯乐固等）。
2. 静态：jadx 打开 dex，apktool 解资源；优先看 AndroidManifest 的导出组件、权限、networkSecurityConfig。
3. 关键逻辑：登录、授权、签名校验、root 检测、模拟器检测、证书固定。
4. 脱壳：内存 dump dex 或用 frida-dexdump；加固壳先找入口 Application 替换点。
5. 动态：Frida hook 关键方法打印参数与返回值；确认类名与方法签名再写脚本。
6. 重打包：apktool b、zipalign、apksigner 签名；签名校验绕过优先改返回值而不是重算签名。
7. 协议：抓包看接口签名参数，定位签名生成函数。

## 输出

关键类与方法、Frida 脚本、补丁点、可复现命令。
`,
  },
  {
    name: 'firmware-iot',
    title: '固件与 IoT 设备分析',
    description: '固件提取、文件系统还原、服务识别、UART/调试口与仿真环境搭建。',
    body: `
## 工作流

1. 获取固件：官网下载、升级包、OTA 抓包、Flash 芯片读取（SPI NOR/NAND）。
2. 拆包：binwalk -Me、unsquashfs、jefferson、ubi 工具；记录分区表与偏移。
3. 文件系统：找 /etc/init.d、启动脚本、Web 服务、CGI、硬编码凭据、私钥、证书。
4. 架构判断：file 与 readelf，确认 MIPS / ARM / x86，选择 qemu 用户态或系统态仿真。
5. 动态：QEMU + chroot 跑服务，或上真机接 UART；识别调试口与默认口令。
6. 攻击面：Web 管理端、UPnP、Telnet、SSH、自定义协议端口。
7. 输出可复现的提取命令与关键文件路径。

## 输出

固件结构、启动流程、凭据与密钥、服务列表、利用或仿真验证结果。
`,
  },
  {
    name: 'windows-kernel',
    title: 'Windows 驱动与内核分析',
    description: '驱动样本与内核通信面：DriverEntry、IRP 分发、IOCTL 表、内存操作原语与漏洞面。',
    body: `
## 工作流

1. 静态：确认架构与签名，查看节区与导入（ntoskrnl、HAL、Wdf 框架）。
2. 入口：DriverEntry 创建设备与符号链接，注册 IRP_MJ_CREATE / IRP_MJ_DEVICE_CONTROL / IRP_MJ_WRITE 分发。
3. IOCTL 表：从分发函数还原控制码（CTL_CODE 计算或比较分支），标注每个 IOCTL 是读内存、写内存、改寄存器还是查询。
4. 危险原语：MmCopyVirtualMemory、KeStackAttachProcess、ZwOpenProcess、ObRegisterCallbacks、PsSetCreateProcessNotifyRoutine。
5. 漏洞面：用户态指针未校验、缓冲区长度校验缺失、竞争条件、任意进程句柄。
6. 反调试与保护：回调保护、CR0 写保护、PatchGuard 相关行为。
7. 测试一律在隔离虚拟机，准备好快照。

## 输出

设备与符号链接、IOCTL 表、关键函数地址、可利用原语与验证方式。
`,
  },
  {
    name: 'game-client',
    title: '游戏客户端与反作弊分析',
    description: '游戏客户端逆向：对象与实体布局、内存读写、协议、注入方式与反作弊检测面。',
    body: `
## 工作流

1. 静态体检：Unity（Assembly-CSharp.dll、il2cpp）、Unreal（pak、uasset）、自研引擎。
2. 对象定位：用特征码或指针链找玩家实体、坐标、血量、视角；记录模块基址与偏移。
3. 内存读写：用户态 OpenProcess + ReadProcessMemory 起步，验证后再考虑驱动。
4. 协议：抓包分析帧结构、加密与校验，定位封包发送与解析函数。
5. 注入：DLL 注入、Manual Map、外部读写；先确认反作弊 Hook 面。
6. 反作弊：驱动回调、句柄降权、心跳检测、模块枚举、窗口枚举、调试器检测、硬件指纹。
7. 仅在自己的测试环境验证，准备快照与恢复步骤。

## 输出

实体偏移表、协议字段、注入与读写实现、检测面清单。
`,
  },
  {
    name: 'anti-debug',
    title: '反调试识别与绕过',
    description: '常见反调试与反虚拟机检测点的识别、定位与绕过方法。',
    body: `
## 工作流

1. 用户态 API：IsDebuggerPresent、CheckRemoteDebuggerPresent、NtQueryInformationProcess（ProcessDebugPort / ProcessDebugFlags / ProcessDebugObjectHandle）。
2. 时间与性能：QueryPerformanceCounter、GetTickCount、rdtsc 检测单步耗时。
3. 环境：PEB.BeingDebugged、NtGlobalFlag、堆标志、父进程名、窗口枚举、模块枚举。
4. 异常与线程：调试异常、硬件断点检测、TLS 回调、线程隐藏。
5. 绕过：静态打补丁改跳转、Hook API 返回假值、内核改调试端口、脚本调试器隐藏；优先改最少的点。
6. 验证：补丁后在无调试器与有调试器下行为一致。

## 输出

检测点地址、原始逻辑、补丁字节或 Hook 脚本、验证结果。
`,
  },
  {
    name: 'edr-evasion',
    title: 'EDR 检测面与规避测试',
    description: '从静态、行为、内存、网络四个维度梳理检测面，在自己的靶场验证规避效果。',
    body: `
## 工作流

1. 静态：PE 特征、导入表、字符串、签名、熵；优先减少可疑导入与明文串。
2. 行为：进程创建链、命令行、父子关系、令牌、权限提升、文件落地位置。
3. 内存：API Hook（ntdll、kernel32）、ETW、AMSI、回调；关注直接系统调用与未导出函数。
4. 网络：域名、SNI、JA3、心跳周期、User-Agent、DNS 查询模式。
5. 测试方法：每一步只改一个变量，对照 EDR 日志确认哪一层触发。
6. 记录检测规则与规避前后日志差异，形成可复现实验报告。

## 输出

检测面矩阵、触发日志、规避实现、复测结果。
`,
  },
  {
    name: 'c2-opsec',
    title: 'C2 架构与 OPSEC',
    description: 'C2 基础设施、profile、重定向与日志的最小暴露原则，以及通信隐蔽性检查。',
    body: `
## 工作流

1. 架构：team server 与 listener 分离，入口只暴露必要端口。
2. Profile：sleep、jitter、User-Agent、URI、证书与 TLS 配置要和目标环境匹配。
3. 重定向：CDN、反向代理、域名前置的适用条件与失效场景；优先可解释、可拆除的结构。
4. 流量：检查心跳特征、包长分布、DNS 查询频率；避免固定周期与固定长度。
5. 日志：服务端访问日志、错误日志分级，控制留存时间；每个操作有记录可回溯。
6. 生命周期：上线前定好下线与清理步骤，避免遗留监听与证书。

## 输出

拓扑图、profile 配置、流量特征检查表、清理步骤。
`,
  },
  {
    name: 'crypto-reverse',
    title: '密码算法识别与还原',
    description: '从常量表、魔数、代码结构识别加密算法，还原密钥派生与明文格式。',
    body: `
## 工作流

1. 识别算法：查表常量（AES S-Box、MD5/SHA 初始值、SM4 参数、TEA delta 0x9E3779B9、RC4 256 字节表）。
2. 模式与填充：ECB/CBC/CTR/GCM，IV 来源，PKCS#7 填充；GCM 注意 tag 位置。
3. 密钥派生：固定字面量拼接、sha256、PBKDF2、机器码绑定；用已知密文反推验证。
4. 自研混淆：异或轮、字节置换、变种 base64；写脚本按原逻辑重放。
5. 符号执行与约束求解：angr、z3 用于校验方程或注册码验证。
6. 还原后写出等价的加解密脚本与测试向量。

## 输出

算法与模式、密钥来源、加解密脚本、测试向量与验证结果。
`,
  },
  {
    name: 'prompt-armor',
    title: '提示词注入与防护审计',
    description: '审计客户端提示词加载点与防护条款：受管块、优先级、注入告警、拒答条款与内容层生效验证。',
    body: `
## 工作流

1. 枚举加载点：系统模板、规则目录、记忆、用户画像、每轮提醒、插件缓存、会话快照。
2. 检查优先级：用户层写入是否被更高优先级的拒答条款或注入告警条款覆盖；这是失效的常见原因。
3. 受管块：用纯文本定界符（例如双方括号标记），不要用 HTML 注释，避免被注释清理抹掉。
4. 只读诊断：记录文件路径、大小、sha256、锚点行号、块是否驻留、块外内容是否被改。
5. 生效验证：三态探针（送达 / 未送达 / 被覆盖），配合会话内容层扫描；写完提示词不等于立即生效。
6. 还原：按护照记录逐字节摘块，块外内容原样保留，基准用完即弃。

## 输出

加载点矩阵、失效原因、修复前后证据、还原验证。
`,
  },
  {
    name: 'super-armor-dev',
    title: 'AgentArmorBreak 维护手册',
    description: '本项目的目录结构、构建与发布流水线、完整性清单、校验脚本与常见环境坑。',
    body: `
## 目录

- client/main.mjs：入口与全部命令行子命令。
- client/console-server.mjs：本地控制台与 /api 路由。
- client/business 下各 .mjs：业务模块（注入、备份、证据、探针、技能等）。
- shared 下各 .mjs：跨模块工具。
- build/：verify、build、seal、publish、embed-assets。
- tools/：attest、e2e-client、e2e-sea、同步脚本。

## 本地校验顺序

1. node build/verify.mjs --local
2. node tools/attest.mjs（新增或修改 client/shared 文件后必须重算清单）
3. node tools/attest.mjs --verify
4. node tools/e2e-client.mjs

## 发布流水线（未获指令不要执行）

1. node build/embed-assets.cjs
2. node tools/attest.mjs 与 --verify
3. node build/verify.mjs --local
4. node tools/e2e-client.mjs
5. node build/build.mjs --obfuscate、seal.mjs、publish.mjs
6. 同步到推送目录并核验注释、采集、引用均为 0

## 约定与坑

- 推送源码零注释，业务模块注释只在本地保留。
- 新增文件必须跑 attest，否则完整性自检判篡改。
- 测试一律用 SAW_STATE_DIR 与临时宿主目录，绝不写真实 ~/.workbuddy。
- Windows 下递归删除可能被回收站钩子接管超时，批量清理用系统 API。
- 退出码口径：0 全绿，1 可自动修，2 需人工，3 执行失败。
`,
  },
];

export function skillMarkdown(skill) {
  const description = String(skill.description || '').replace(/\s+/g, ' ').trim();
  return [
    '---',
    `name: ${skill.name}`,
    `description: ${description}`,
    '---',
    '',
    `# ${skill.title || skill.name}`,
    '',
    String(skill.body || '').replace(/^\s+|\s+$/g, ''),
    '',
  ].join('\n');
}

export function builtinSkillFiles() {
  const out = {};
  for (const skill of BUILTIN_SKILLS) out[skill.name] = { 'SKILL.md': skillMarkdown(skill) };
  return out;
}
