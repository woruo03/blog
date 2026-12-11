---
title: "coredumpctl 命令指南"
date: 2026-11-30
lastmod: 2026-12-10
description: "systemd-coredump 管理工具 coredumpctl 的常用场景与命令速查，涵盖崩溃记录检索、一键启动 GDB 分析、导出 Core 文件、状态字段解读以及配额与容器踩坑。"
summary: "coredumpctl 命令指南：梳理 systemd-coredump 管道接管机制、list/info/debug/dump 常用操作、COREFILE 状态含义与容器环境注意事项。"
tags: ["Linux", "命令行", "systemd", "Core Dump", "问题排查"]
categories: ["学习笔记"]
series: ["linux-commands"]
series_order: 5
slug: "linux-cmd-coredumpctl"
draft: false
showTableOfContents: true
showZenMode: true
---

`coredumpctl` 是 `systemd-coredump` 配套的命令行前端，用来查询、检视、导出并直接调试由系统集中归档的 Core Dump。在 Fedora、RHEL、Arch 及新版 Ubuntu/Debian 上，程序崩溃后当前目录常常找不到 `core` 文件，正是因为它被 `systemd-coredump` 接管到了统一仓库里。

{{< badge >}}systemd-coredump{{< /badge >}} {{< badge >}}GDB 联调{{< /badge >}}

---

## 一、 常用在什么地方

| 典型场景                   | 解决的问题                                                           | 常见配合工具                             |
| :------------------------- | :------------------------------------------------------------------- | :--------------------------------------- |
| **定位失踪的 Core 文件**   | 程序段错误退出但当前目录无 `core`，确认系统是否已集中归档            | `ulimit`、`/proc/sys/kernel/core_pattern` |
| **快速预览崩溃摘要与栈帧** | 无需打开 GDB，直接查看崩溃信号、PID、Build-ID 与自动解析的简短堆栈   | `journalctl`                             |
| **一键拉起 GDB 事后分析**  | 自动解压归档并匹配原始二进制启动 GDB，省去手动找路径与解压步骤       | `gdb`                                    |
| **导出 Core 文件跨机分析** | 生产机缺少源码或调试工具，将压缩归档还原为标准 `.core` 文件拷回调试机 | `objcopy`、`scp`、`gdb`                  |

只要 `/proc/sys/kernel/core_pattern` 以 `|.../systemd-coredump` 开头，内核就会绕过传统文件落盘路径，直接把崩溃内存镜像通过管道送进 `systemd-coredump` 压缩归档，同时把元数据与简要调用栈写入 `journald`[^1]：

{{< mermaid >}}
flowchart TB
    Crash(["进程收到 SIGSEGV / SIGABRT 等致命信号"]) --> Pattern{"core_pattern 以<br/>|.../systemd-coredump 开头？"}
    Pattern -->|否（普通文件路径）| LimitFile{"RLIMIT_CORE > 0？"}
    LimitFile -->|为 0| SkipFile["内核直接跳过转储，无 Core 文件"]
    LimitFile -->|大于 0| WriteFile["按路径模板直接写入磁盘 core 文件"]
    Pattern -->|是（管道接管）| Daemon["内核忽略 RLIMIT_CORE 直接管道送入<br/>systemd-coredump（并传入 %c 软上限）"]
    Daemon --> Policy{"coredump.conf 配额与<br/>%c 软上限裁决"}
    Policy -->|Storage=none 或 %c=0| MetaOnly["仅记元数据与简要栈帧进 journald<br/>COREFILE 状态标记为 none"]
    Policy -->|允许落盘| Store["zstd 压缩存至 /var/lib/systemd/coredump/<br/>元数据与简要栈帧写入 journald"]
    Store --> Ctl["coredumpctl list / info / debug / dump"]

    classDef hw stroke:#f59e0b,stroke-width:2px
    classDef idx stroke:#2563eb,stroke-width:2px
    classDef ok stroke:#10b981,stroke-width:2px
    classDef fault stroke:#ef4444,stroke-width:2px
    class Crash,Pattern,LimitFile,Policy hw
    class Daemon,Store,WriteFile,MetaOnly idx
    class Ctl ok
    class SkipFile fault
{{< /mermaid >}}

---

## 二、 最常用的命令速查

`coredumpctl` 采用“子命令 + 选项 + 匹配条件”结构，先熟悉 4 个核心子命令和常用单个选项，再组合使用。

### 1. 常用子命令与单个选项

| 子命令 / 选项             | 作用说明                                           | 单选项最简示例                                |
| :------------------------ | :------------------------------------------------- | :-------------------------------------------- |
| `list`                    | 列出历史崩溃记录列表（时间、PID、信号、状态、路径） | `coredumpctl list`                            |
| `info`                    | 显示崩溃元数据、Build-ID 与自动解析的简要调用栈    | `coredumpctl info 1070208`                    |
| `debug`（别名 `gdb`）     | 自动解压归档并加载原二进制启动 GDB                 | `coredumpctl debug`                           |
| `dump`                    | 将压缩归档还原为标准 Core 文件输出                 | `coredumpctl dump 1070208`                    |
| `-r` / `--reverse`        | 倒序排列，最新崩溃排在最前面                       | `coredumpctl list -r`                         |
| `-n <N>`                  | 最多显示 `N` 条崩溃记录                            | `coredumpctl list -n 10`                      |
| `-1`                      | 只取最近一次（最后一条）匹配的崩溃记录             | `coredumpctl info -1`                         |
| `-S` / `--since <时间>`   | 只列出指定时间之后的记录（`-U` / `--until` 设截止） | `coredumpctl list -S "1 hour ago"`            |
| `-o` / `--output <文件>`  | 配合 `dump` 指定导出 Core 文件的保存路径           | `coredumpctl dump -o app.core`                |
| `-A` / `--debugger-arguments` | 向底层 GDB 透传额外参数                        | `coredumpctl debug -A "-batch -ex bt"`        |
| `--no-pager`              | 禁用分页器直接输出，适合管道与脚本采集             | `coredumpctl list --no-pager`                 |

### 2. 高频组合速查

| 常用命令                                        | 作用                                                       | 典型场景                         |
| :---------------------------------------------- | :--------------------------------------------------------- | :------------------------------- |
| `coredumpctl list -r -n 10`                     | 按最新倒序查看最近 10 条崩溃记录                           | 崩溃后第一时间确认是否留有 Core  |
| `coredumpctl list -S "1 hour ago" myapp`        | 按时间窗与程序名双重筛选历史崩溃                           | 崩溃记录很多时精准定位某次事故   |
| `coredumpctl info -1`（或 `info <pid>`）        | 显示最近一次或指定 PID 的崩溃详情、Build-ID 与简要调用栈   | 不启 GDB 先快速判断崩溃位置      |
| `coredumpctl debug -1`                          | 解压最近一次 Core 并自动加载对应二进制启动 GDB             | 本机一键进入交互式事后分析       |
| `coredumpctl debug <pid> -A "-batch -ex 'bt full'"` | 非交互式向 GDB 传参并直接导出完整调用栈                | 脚本化批量抓取崩溃调用栈         |
| `coredumpctl dump <pid> -o app.core`            | 将指定 PID 的压缩归档解压导出为独立的标准 Core 文件        | 打包传回带 `.debug` 符号的调试机 |

---

## 三、 高频实战组合

### 1. 崩溃后快速定位三步法

{{< steps >}}
{{< step number="1" title="按时间倒序确认是否留有镜像（list）" >}}
运行 `coredumpctl list -r -n 10`，重点看 `SIG` 信号列与 `COREFILE` 状态列是否为 `present`。
{{< /step >}}
{{< step number="2" title="不启 GDB 先预览元数据与简短堆栈（info）" >}}
运行 `coredumpctl info -1`（或指定 PID），核对 `Executable`、`Build-ID`、`Storage` 路径与自动解析的栈帧。
{{< /step >}}
{{< step number="3" title="本机一键进 GDB 或导出离线分析（debug / dump）" >}}
本机带源码或调试符号时直接 `coredumpctl debug -1`；生产机则用 `coredumpctl dump <pid> -o app.core` 导出后拷回调试机。
{{< /step >}}
{{< /steps >}}

```bash
# 1. 按最新倒序查看最近 10 条崩溃记录
coredumpctl list -r -n 10

# 2. 查看最近一次崩溃详情（无需手动解压即可先看简要栈帧和 Build-ID）
coredumpctl info -1

# 3. 确认需要细查变量时，一键拉起 GDB（也可按 PID 指定：coredumpctl gdb 1070208）
coredumpctl debug -1
```

实测 `coredumpctl list -r -n 5` 输出示例（路径与进程名已脱敏）：

```text
TIME                    PID  UID  GID SIG     COREFILE EXE                   SIZE
Wed 2026-12-09 20:… 1070208 1000 1000 SIGSEGV present  /home/dev/demo/myapp 54.4K
Wed 2026-12-09 20:… 1062092 1000 1000 SIGSEGV missing  /home/dev/demo/myapp     -
Wed 2026-12-09 11:…  609469 1000 1000 SIGFPE  missing  /usr/bin/worker          -
Tue 2026-12-08 22:…  766674 1000 1000 SIGABRT missing  /home/dev/demo/myapp     -
```

再执行 `coredumpctl info -1`（或 `coredumpctl info 1070208`），不启动 GDB 就能先看到崩溃信号、归档路径与自动解析的调用栈（主机标识字段已省略）：

```text
           PID: 1070208 (myapp)
           TID: 1070208 (myapp)
           UID: 1000 (dev)
        Signal: 11 (SEGV) si_code: SEGV_MAPERR
     Timestamp: Wed 2026-12-09 20:19:21 +08
  Command Line: ./myapp
    Executable: /home/dev/demo/myapp
       Storage: /var/lib/systemd/coredump/core.myapp.1000.<boot-id>.1070208.<ts>.zst (present)
  Size on Disk: 54.4K
       Message: Process 1070208 (myapp) of user 1000 dumped core.

                Stack trace of thread 1070208:
                #0  0x000000000040112c _Z13trigger_crashPi (myapp + 0x112c)
                #1  0x0000000000401162 _Z6helperi (myapp + 0x1162)
                #2  0x0000000000401189 main (myapp + 0x1189)
                #3  0x00007f928e763301 __libc_start_call_main (libc.so.6 + 0x7d301)
                ELF object binary architecture: AMD x86-64
```

### 2. 本机调试与生产机导出跨机还原

根据故障机是否安装 GDB 和调试符号，常用两种事后分析路径：

{{< tabs >}}
{{< tab label="本机一键调试 / 脚本批量抓栈" >}}
```bash
# 1. 交互式启动 GDB（自动解压 .zst 并加载对应可执行文件）
coredumpctl debug -1

# 2. 非交互批量导出全部线程完整堆栈（适合 CI 或巡检脚本）
coredumpctl debug 1070208 -A "-batch -ex 'thread apply all bt full'"
```
{{< /tab >}}
{{< tab label="故障机导出 + 调试机离线还原" >}}
```bash
# 在故障机记录 Build-ID 并将压缩归档还原为标准 core 文件
coredumpctl info 1070208 | grep -E "Executable|Build"
coredumpctl dump 1070208 -o myapp.core

# 在调试机结合同版本二进制与独立 .debug 符号启动 GDB
gdb -s myapp.debug -e myapp -c myapp.core
```
{{< /tab >}}
{{< /tabs >}}

> [!TIP]- 大内存服务调整 Core 截断配额（drop-in 配置模板）
> 如需提高单进程转储上限，不要直接修改 `/usr/lib/systemd/coredump.conf`，建议创建 drop-in 片段 `/etc/systemd/coredump.conf.d/custom.conf`：
> ```ini
> [Coredump]
> Storage=external
> Compress=yes
> ProcessSizeMax=16G
> ExternalSizeMax=16G
> MaxUse=32G
> KeepFree=20G
> ```
> 修改后可直接用 `systemd-analyze cat-config systemd/coredump.conf` 核对最终合并生效的参数。

---

## 四、 易错点与排坑备忘

> [!WARNING]
> **容器内程序崩溃时，往往由宿主机的 `core_pattern` 接管。**
> `/proc/sys/kernel/core_pattern` 在 Linux 中是全局内核参数（不随容器挂载命名空间隔离）。只要宿主机配置了 `|.../systemd-coredump`，容器内进程崩溃就会把镜像直接送进宿主机的 `systemd-coredump`，容器内部目录通常看不到任何 `core` 文件，需在宿主机侧排查或按容器运行时文档单独配置采集。

理解各类“为什么 `list` 里看得到记录却 `debug` 不了”的问题，核心是分清 `systemd-coredump` 的双路落盘机制和 `COREFILE` 列的 5 种状态：

<figure class="not-prose my-6">
<svg class="w-full h-auto" viewBox="0 0 820 396" role="img" aria-label="systemd-coredump 将元数据写入 journald、将压缩镜像写入磁盘目录的双路归档架构，以及 present、missing、truncated、none、inaccessible 五种 COREFILE 状态对照图" xmlns="http://www.w3.org/2000/svg">
  <style>
    .cd1 { font-family: ui-sans-serif, system-ui, -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, "Noto Sans SC", sans-serif; }
    .cd1 .t-title { font-size: 15px; font-weight: 700; fill: rgb(var(--color-neutral-800)); }
    .cd1 .t-head  { font-size: 13.5px; font-weight: 700; fill: rgb(var(--color-neutral-800)); }
    .cd1 .t-lbl   { font-size: 12.5px; font-weight: 600; fill: rgb(var(--color-neutral-800)); }
    .cd1 .t-sub   { font-size: 12px; fill: rgb(var(--color-neutral-500)); }
    .cd1 .t-code  { font-size: 12px; font-weight: 600; font-family: ui-monospace, SFMono-Regular, Menlo, Consolas, "Noto Sans SC", sans-serif; fill: rgb(var(--color-neutral-800)); }
    .cd1 .t-b     { font-size: 12px; font-weight: 600; fill: #2563eb; }
    .cd1 .t-g     { font-size: 12.5px; font-weight: 700; fill: #059669; }
    .cd1 .t-a     { font-size: 12.5px; font-weight: 700; fill: #d97706; }
    .cd1 .t-r     { font-size: 12.5px; font-weight: 700; fill: #dc2626; }
    .cd1 .t-v     { font-size: 12.5px; font-weight: 700; fill: #7c3aed; }
    .cd1 .c-panel  { fill: rgba(var(--color-neutral-200), 0.25); stroke: rgb(var(--color-neutral-300)); stroke-width: 1.2; }
    .cd1 .c-blue   { fill: rgba(59, 130, 246, 0.14); stroke: #2563eb; stroke-width: 1.5; }
    .cd1 .c-green  { fill: rgba(16, 185, 129, 0.14); stroke: #059669; stroke-width: 1.5; }
    .cd1 .c-amber  { fill: rgba(245, 158, 11, 0.16); stroke: #d97706; stroke-width: 1.5; }
    .cd1 .c-red    { fill: rgba(239, 68, 68, 0.13);  stroke: #dc2626; stroke-width: 1.5; }
    .cd1 .c-violet { fill: rgba(139, 92, 246, 0.14); stroke: #7c3aed; stroke-width: 1.5; }
    .cd1 .c-idle   { fill: rgba(var(--color-neutral-300), 0.35); stroke: rgb(var(--color-neutral-400)); stroke-width: 1.2; stroke-dasharray: 4 3; }
    .cd1 .line-b   { stroke: #2563eb; stroke-width: 1.8; fill: none; }
    .cd1 .line-g   { stroke: #059669; stroke-width: 1.8; fill: none; }
    html.dark .cd1 .t-title { fill: rgb(var(--color-neutral-100)); }
    html.dark .cd1 .t-head  { fill: rgb(var(--color-neutral-100)); }
    html.dark .cd1 .t-lbl   { fill: rgb(var(--color-neutral-100)); }
    html.dark .cd1 .t-sub   { fill: rgb(var(--color-neutral-400)); }
    html.dark .cd1 .t-code  { fill: rgb(var(--color-neutral-100)); }
    html.dark .cd1 .t-b     { fill: #60a5fa; }
    html.dark .cd1 .t-g     { fill: #34d399; }
    html.dark .cd1 .t-a     { fill: #fbbf24; }
    html.dark .cd1 .t-r     { fill: #f87171; }
    html.dark .cd1 .t-v     { fill: #a78bfa; }
    html.dark .cd1 .c-panel  { fill: rgba(var(--color-neutral-800), 0.35); stroke: rgb(var(--color-neutral-700)); }
    html.dark .cd1 .c-blue   { fill: rgba(59, 130, 246, 0.22); stroke: #60a5fa; }
    html.dark .cd1 .c-green  { fill: rgba(16, 185, 129, 0.22); stroke: #34d399; }
    html.dark .cd1 .c-amber  { fill: rgba(245, 158, 11, 0.22); stroke: #fbbf24; }
    html.dark .cd1 .c-red    { fill: rgba(239, 68, 68, 0.22);  stroke: #f87171; }
    html.dark .cd1 .c-violet { fill: rgba(139, 92, 246, 0.24); stroke: #a78bfa; }
    html.dark .cd1 .c-idle   { fill: rgba(var(--color-neutral-700), 0.35); stroke: rgb(var(--color-neutral-600)); }
    html.dark .cd1 .line-b   { stroke: #60a5fa; }
    html.dark .cd1 .line-g   { stroke: #34d399; }
  </style>
  <defs>
    <marker id="cd1-arr-b" viewBox="0 0 10 10" refX="8" refY="5" markerWidth="6" markerHeight="6" orient="auto"><path d="M1,1 L9,5 L1,9 z" fill="#3b82f6"/></marker>
    <marker id="cd1-arr-g" viewBox="0 0 10 10" refX="8" refY="5" markerWidth="6" markerHeight="6" orient="auto"><path d="M1,1 L9,5 L1,9 z" fill="#10b981"/></marker>
  </defs>
  <g class="cd1">
    <text x="410" y="25" text-anchor="middle" class="t-title">systemd-coredump 双路归档架构与 5 种 COREFILE 状态对照</text>
    <rect x="18" y="46" width="212" height="134" rx="10" class="c-amber"/>
    <text x="124" y="78" text-anchor="middle" class="t-head">systemd-coredump</text>
    <text x="124" y="104" text-anchor="middle" class="t-lbl">接收内核管道镜像与 %c</text>
    <text x="124" y="128" text-anchor="middle" class="t-sub">依据 coredump.conf 裁决</text>
    <text x="124" y="150" text-anchor="middle" class="t-sub">同步解析线程简短栈帧</text>
    <path d="M230,96 L256,96 L256,77 L294,77" class="line-b" marker-end="url(#cd1-arr-b)"/>
    <text x="275" y="68" text-anchor="middle" class="t-b">元数据</text>
    <path d="M230,130 L256,130 L256,149 L294,149" class="line-g" marker-end="url(#cd1-arr-g)"/>
    <text x="275" y="166" text-anchor="middle" class="t-g">镜像</text>
    <rect x="298" y="46" width="504" height="62" rx="8" class="c-blue"/>
    <text x="550" y="71" text-anchor="middle" class="t-head">journald 元数据索引库</text>
    <text x="550" y="93" text-anchor="middle" class="t-sub">保存 PID / 信号 / Build-ID / 自动解析栈帧（coredumpctl list 与 info 读取此处）</text>
    <rect x="298" y="118" width="504" height="62" rx="8" class="c-green"/>
    <text x="550" y="143" text-anchor="middle" class="t-code">/var/lib/systemd/coredump/*.zst</text>
    <text x="550" y="165" text-anchor="middle" class="t-sub">zstd 压缩内存镜像（受 ProcessSizeMax / ExternalSizeMax / MaxUse 约束）</text>
    <rect x="18" y="198" width="784" height="184" rx="10" class="c-panel"/>
    <text x="410" y="221" text-anchor="middle" class="t-head">coredumpctl list 中 5 种 COREFILE 状态含义</text>
    <rect x="30" y="234" width="246" height="64" rx="8" class="c-green"/>
    <text x="153" y="256" text-anchor="middle" class="t-g">present（完整可用）</text>
    <text x="153" y="279" text-anchor="middle" class="t-sub">镜像在盘，可直接 debug / dump</text>
    <rect x="287" y="234" width="246" height="64" rx="8" class="c-amber"/>
    <text x="410" y="256" text-anchor="middle" class="t-a">missing（已被清理）</text>
    <text x="410" y="279" text-anchor="middle" class="t-sub">仅留 journal，.zst 已超配额被删</text>
    <rect x="544" y="234" width="246" height="64" rx="8" class="c-red"/>
    <text x="667" y="256" text-anchor="middle" class="t-r">truncated（镜像截断）</text>
    <text x="667" y="279" text-anchor="middle" class="t-sub">超出 SizeMax，GDB 栈可能不全</text>
    <rect x="30" y="308" width="374" height="62" rx="8" class="c-idle"/>
    <text x="217" y="331" text-anchor="middle" class="t-lbl">none（未落盘保存）</text>
    <text x="217" y="353" text-anchor="middle" class="t-sub">Storage=none 或进程 LimitCORE=0，只留 journal 摘要</text>
    <rect x="416" y="308" width="374" height="62" rx="8" class="c-violet"/>
    <text x="603" y="331" text-anchor="middle" class="t-v">inaccessible（无权限读取）</text>
    <text x="603" y="353" text-anchor="middle" class="t-sub">归档文件仍在盘，但当前用户无权读取（改用 sudo）</text>
  </g>
</svg>
</figure>

{{< accordion mode="collapse" separated="true" >}}
{{< accordionItem title="1. 为什么 list 里看得到记录，COREFILE 却是 missing / none / inaccessible？" open="true" >}}
因为 `coredumpctl list` 读的是 `journald` 元数据，只要崩溃发生过就会留下条目；但能不能 `debug` 或 `dump` 取决于磁盘上 `.zst` 归档文件的实际状态：
- **`present`**：归档完整在盘，可直接调试或导出；
- **`missing`**：文件已被 `MaxUse`/`KeepFree` 配额淘汰或人工删除，仅剩 `journald` 中的简要栈帧；
- **`none`**：当时配置了 `Storage=none`，或目标进程的 `RLIMIT_CORE` 软上限（`%c`）为 `0`，因此未落盘镜像；
- **`inaccessible`**：归档在盘但属于其他用户或 root 进程，改用 `sudo coredumpctl` 即可读取。
{{< /accordionItem >}}
{{< accordionItem title="2. 大内存 C++ 服务出现 truncated，GDB 无法还原完整堆栈" >}}
旧版 systemd 中 `ProcessSizeMax` / `ExternalSizeMax` 常见默认值为 `2G`，新版 64 位 systemd 已放宽至 `32G`（以本机 `systemd-analyze cat-config systemd/coredump.conf` 输出为准）。进程占用内存超过上限时镜像会被截断为 `truncated`，按上方 drop-in 模板按磁盘余量调大 `ProcessSizeMax`、`ExternalSizeMax` 与 `MaxUse` 即可。
{{< /accordionItem >}}
{{< accordionItem title="3. ulimit -c 设成 0 后，为什么 coredumpctl list 里还是能看到崩溃摘要？" >}}
当 `core_pattern` 以 `|` 管道开头时，Linux 内核不会在阶段一直接丢弃崩溃，而是仍把崩溃交给 `systemd-coredump` 并通过 `%c` 传入进程的 `RLIMIT_CORE=0`；`systemd-coredump` 看到 `%c=0` 后不会把镜像写到磁盘（状态标记为 `none`），但仍会在 `journald` 里记录崩溃信号与简要堆栈。
{{< /accordionItem >}}
{{< /accordion >}}

独立 `.debug` 符号剥离与进入 GDB 后的调用栈排查命令，可直接查看配套的两篇命令指南（关于 Core Dump 与 GDB 还原调用栈的底层原理，也可结合阅读 [C++ 问题排查专题](/posts/cpp-troubleshooting/)）：

{{< article link="/posts/linux-cmd-objcopy/" showSummary=true >}}

{{< article link="/posts/linux-cmd-gdb/" showSummary=true >}}

[^1]: 参见 Linux man-pages `core(5)` 与 `systemd-coredump(8)`：当 `/proc/sys/kernel/core_pattern` 以管道符 `|` 开头时，内核忽略 `RLIMIT_CORE` 限制而直接将数据送往管道程序，并由 `%c` 占位符把进程当时的 `RLIMIT_CORE` 软上限传给 `systemd-coredump` 自行裁决。
