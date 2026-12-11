---
title: "dmesg 命令指南"
date: 2026-11-30
lastmod: 2026-12-10
description: "Linux 内核日志工具 dmesg 的常用场景与命令速查，涵盖 OOM Killer 强杀定位、段错误排查、硬件驱动故障诊断，以及环形缓冲区机制与时间偏移注意事项。"
summary: "dmesg 命令指南：梳理内核环形缓冲区工作原理、常用过滤参数、OOM 与驱动排查实战，以及与 journalctl -k 的分工边界。"
tags: ["Linux", "命令行", "内核日志", "问题排查"]
categories: ["学习笔记"]
series: ["linux-commands"]
series_order: 2
slug: "linux-cmd-dmesg"
draft: false
showTableOfContents: true
showZenMode: true
---

`dmesg`（display message）用于读取和控制 Linux 内核的环形缓冲区（Kernel Ring Buffer）日志。当用户态进程悄无声息地被系统杀掉、硬件设备插上没反应、或者内核模块加载失败时，`dmesg` 往往是最直接的线索。

{{< badge >}}util-linux{{< /badge >}} {{< badge >}}Kernel Ring Buffer{{< /badge >}}

---

## 一、 常用在什么地方

| 典型场景               | 解决的问题                                                       | 常见配合工具               |
| :--------------------- | :--------------------------------------------------------------- | :------------------------- |
| **OOM Killer 强杀定位** | 进程突然消失且没有 Core Dump 和 `stderr` 日志，确认是否被内核强杀 | `journalctl -k`、`free -h` |
| **进程硬件异常记录**   | 快速确认某个进程是否触发 `segfault` 或 `general protection fault` | `coredumpctl`、`gdb`       |
| **硬件与驱动故障**     | 排查 USB 设备枚举失败、网卡/蓝牙固件缺失、NVMe 或磁盘 I/O 错误   | `lspci`、`lsusb`、`modprobe` |
| **开机启动诊断**       | 检查内核启动阶段的 ACPI、文件系统挂载、内存与 CPU 初始化告警     | `systemd-analyze`          |

内核子系统通过 `printk` 写入这块固定大小的内存环形缓冲区；缓冲区写满后会从头覆盖最旧记录，且**机器重启即清空**。因此 `dmesg` 适合即时查看，需要跨重启回溯历史记录时则交由 `systemd-journald` 持久化的 `journalctl -k` 接棒：

<figure class="not-prose my-6">
<svg class="w-full h-auto" viewBox="0 0 820 330" role="img" aria-label="Linux 内核环形缓冲区与 dmesg 即时读取、journalctl 持久化检索的双通道示意图" xmlns="http://www.w3.org/2000/svg">
  <style>
    .dm1 { font-family: ui-sans-serif, system-ui, -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, "Noto Sans SC", sans-serif; }
    .dm1 .t-title { font-size: 15px; font-weight: 700; fill: rgb(var(--color-neutral-800)); }
    .dm1 .t-head  { font-size: 13.5px; font-weight: 700; fill: rgb(var(--color-neutral-800)); }
    .dm1 .t-lbl   { font-size: 12.5px; font-weight: 600; fill: rgb(var(--color-neutral-800)); }
    .dm1 .t-sub   { font-size: 12px; fill: rgb(var(--color-neutral-500)); }
    .dm1 .t-code  { font-size: 12px; font-weight: 600; font-family: ui-monospace, SFMono-Regular, Menlo, Consolas, monospace; fill: rgb(var(--color-neutral-800)); }
    .dm1 .t-r     { font-size: 12px; font-weight: 600; fill: #dc2626; }
    .dm1 .t-b     { font-size: 12px; font-weight: 600; fill: #2563eb; }
    .dm1 .t-g     { font-size: 12px; font-weight: 600; fill: #059669; }
    .dm1 .c-panel { fill: rgba(var(--color-neutral-200), 0.25); stroke: rgb(var(--color-neutral-300)); stroke-width: 1.2; }
    .dm1 .c-blue  { fill: rgba(59, 130, 246, 0.14); stroke: #2563eb; stroke-width: 1.5; }
    .dm1 .c-green { fill: rgba(16, 185, 129, 0.14); stroke: #059669; stroke-width: 1.5; }
    .dm1 .c-red   { fill: rgba(239, 68, 68, 0.13);  stroke: #dc2626; stroke-width: 1.5; }
    .dm1 .c-amber { fill: rgba(245, 158, 11, 0.16); stroke: #d97706; stroke-width: 1.5; }
    .dm1 .c-idx   { fill: rgba(var(--color-neutral-200), 0.72); stroke: rgb(var(--color-neutral-400)); stroke-width: 1.2; }
    .dm1 .line-n  { stroke: rgb(var(--color-neutral-500)); stroke-width: 1.8; fill: none; }
    .dm1 .line-b  { stroke: #2563eb; stroke-width: 1.8; fill: none; }
    .dm1 .line-g  { stroke: #059669; stroke-width: 1.8; fill: none; }
    html.dark .dm1 .t-title { fill: rgb(var(--color-neutral-100)); }
    html.dark .dm1 .t-head  { fill: rgb(var(--color-neutral-100)); }
    html.dark .dm1 .t-lbl   { fill: rgb(var(--color-neutral-100)); }
    html.dark .dm1 .t-sub   { fill: rgb(var(--color-neutral-400)); }
    html.dark .dm1 .t-code  { fill: rgb(var(--color-neutral-100)); }
    html.dark .dm1 .t-r     { fill: #f87171; }
    html.dark .dm1 .t-b     { fill: #60a5fa; }
    html.dark .dm1 .t-g     { fill: #34d399; }
    html.dark .dm1 .c-panel { fill: rgba(var(--color-neutral-800), 0.35); stroke: rgb(var(--color-neutral-700)); }
    html.dark .dm1 .c-blue  { fill: rgba(59, 130, 246, 0.22); stroke: #60a5fa; }
    html.dark .dm1 .c-green { fill: rgba(16, 185, 129, 0.22); stroke: #34d399; }
    html.dark .dm1 .c-red   { fill: rgba(239, 68, 68, 0.22);  stroke: #f87171; }
    html.dark .dm1 .c-amber { fill: rgba(245, 158, 11, 0.22); stroke: #fbbf24; }
    html.dark .dm1 .c-idx   { fill: rgba(var(--color-neutral-700), 0.7); stroke: rgb(var(--color-neutral-500)); }
    html.dark .dm1 .line-n  { stroke: rgb(var(--color-neutral-400)); }
    html.dark .dm1 .line-b  { stroke: #60a5fa; }
    html.dark .dm1 .line-g  { stroke: #34d399; }
  </style>
  <defs>
    <marker id="dm1-arr-n" viewBox="0 0 10 10" refX="8" refY="5" markerWidth="6" markerHeight="6" orient="auto"><path d="M1,1 L9,5 L1,9 z" fill="rgb(var(--color-neutral-400))"/></marker>
    <marker id="dm1-arr-b" viewBox="0 0 10 10" refX="8" refY="5" markerWidth="6" markerHeight="6" orient="auto"><path d="M1,1 L9,5 L1,9 z" fill="#3b82f6"/></marker>
    <marker id="dm1-arr-g" viewBox="0 0 10 10" refX="8" refY="5" markerWidth="6" markerHeight="6" orient="auto"><path d="M1,1 L9,5 L1,9 z" fill="#10b981"/></marker>
  </defs>
  <g class="dm1">
    <text x="410" y="26" text-anchor="middle" class="t-title">内核日志链路：printk 环形缓冲区与 dmesg / journalctl 分工</text>
    <rect x="18" y="50" width="194" height="258" rx="10" class="c-panel"/>
    <text x="115" y="75" text-anchor="middle" class="t-head">内核事件源 (printk)</text>
    <rect x="32" y="92" width="166" height="54" rx="6" class="c-red"/>
    <text x="115" y="114" text-anchor="middle" class="t-lbl">OOM Killer / 异常</text>
    <text x="115" y="133" text-anchor="middle" class="t-sub">Killed process / segfault</text>
    <rect x="32" y="162" width="166" height="54" rx="6" class="c-amber"/>
    <text x="115" y="184" text-anchor="middle" class="t-lbl">硬件与设备驱动</text>
    <text x="115" y="203" text-anchor="middle" class="t-sub">USB / 网卡 / 磁盘 I/O</text>
    <rect x="32" y="232" width="166" height="54" rx="6" class="c-blue"/>
    <text x="115" y="254" text-anchor="middle" class="t-lbl">开机与内核模块</text>
    <text x="115" y="273" text-anchor="middle" class="t-sub">ACPI / 挂载 / insmod</text>
    <line x1="212" y1="179" x2="254" y2="179" class="line-n" marker-end="url(#dm1-arr-n)"/>
    <text x="233" y="170" text-anchor="middle" class="t-sub">写入</text>
    <rect x="258" y="82" width="204" height="194" rx="10" class="c-amber"/>
    <text x="360" y="108" text-anchor="middle" class="t-head">Kernel Ring Buffer</text>
    <text x="360" y="128" text-anchor="middle" class="t-sub">内核内存环形缓冲区</text>
    <rect x="274" y="142" width="172" height="44" rx="6" class="c-idx"/>
    <text x="360" y="161" text-anchor="middle" class="t-lbl">固定容量循环写入</text>
    <text x="360" y="178" text-anchor="middle" class="t-sub">写满后覆写最旧记录</text>
    <text x="360" y="208" text-anchor="middle" class="t-r">位于内存，重启即清空</text>
    <rect x="274" y="224" width="172" height="34" rx="6" class="c-blue"/>
    <text x="360" y="245" text-anchor="middle" class="t-code">/dev/kmsg &amp; syslog()</text>
    <path d="M462,144 L494,144 L494,106 L534,106" class="line-b" marker-end="url(#dm1-arr-b)"/>
    <text x="514" y="97" text-anchor="middle" class="t-b">直读</text>
    <path d="M462,214 L494,214 L494,252 L534,252" class="line-g" marker-end="url(#dm1-arr-g)"/>
    <text x="514" y="243" text-anchor="middle" class="t-g">采集</text>
    <rect x="538" y="50" width="264" height="112" rx="8" class="c-blue"/>
    <text x="670" y="76" text-anchor="middle" class="t-head">dmesg（即时现场）</text>
    <text x="670" y="100" text-anchor="middle" class="t-code">dmesg -T / -wT / -l err</text>
    <text x="670" y="124" text-anchor="middle" class="t-lbl">轻量快捷、不依赖 systemd</text>
    <text x="670" y="145" text-anchor="middle" class="t-sub">仅限本次启动未覆写内容</text>
    <rect x="538" y="196" width="264" height="112" rx="8" class="c-green"/>
    <text x="670" y="222" text-anchor="middle" class="t-head">journald → journalctl -k</text>
    <text x="670" y="246" text-anchor="middle" class="t-code">journalctl -k -b -1</text>
    <text x="670" y="270" text-anchor="middle" class="t-lbl">持久化落盘，时间轴准确</text>
    <text x="670" y="291" text-anchor="middle" class="t-sub">支持跨重启与按时间窗回溯</text>
  </g>
</svg>
</figure>

---

## 二、 最常用的命令速查

`dmesg` 的短选项同样支持合并连写（如 `-wT` 等价于 `-w -T`），先熟悉各个单选项的作用再组合使用。

### 1. 常用单个选项

| 选项                          | 作用说明                                           | 单选项最简示例                         |
| :---------------------------- | :------------------------------------------------- | :------------------------------------- |
| `-T` / `--ctime`              | 将开机秒数换算为人类可读的日期时间                 | `sudo dmesg -T`                        |
| `-H` / `--human`              | 启用彩色高亮、易读时间增量并自动送入 `less` 分页   | `sudo dmesg -H`                        |
| `-w` / `--follow`             | 先输出历史缓冲，再持续等待并实时输出新内核日志     | `sudo dmesg -w`                        |
| `-W` / `--follow-new`         | 跳过已有历史缓冲，只实时等待并输出新产生的内核日志 | `sudo dmesg -W`                        |
| `-l` / `--level <级别列表>`   | 只显示指定严重级别（如 `err,warn,crit`）的日志     | `sudo dmesg -l err,warn`               |
| `-k` / `--kernel`             | 只看纯内核消息，排除用户态写入 `/dev/kmsg` 的记录  | `sudo dmesg -k`                        |
| `-u` / `--userspace`          | 只看用户态写入内核日志缓冲区的消息                 | `sudo dmesg -u`                        |
| `-f` / `--facility <来源>`    | 按设施分类过滤（如 `kern`、`daemon`）              | `sudo dmesg -f kern`                   |
| `-x` / `--decode`             | 在行首解码打印每条日志的设施名与严重级别           | `sudo dmesg -x`                        |
| `-C` / `--clear`              | 清空当前环形缓冲区（不影响已写入 `journald` 的日志） | `sudo dmesg -C`                        |

### 2. 高频组合速查

| 常用命令                                        | 作用                                       | 典型场景                         |
| :---------------------------------------------- | :----------------------------------------- | :------------------------------- |
| `sudo dmesg -HT`                                | 彩色分页（`-H`）并显式覆盖回绝对日期时间（`-T` 须在 `-H` 之后[^1]） | 浏览大量历史内核输出             |
| `sudo dmesg -WT`                                | 跳过历史刷屏，带可读时间戳只看新产生的内核日志 | 热插拔 USB / 加载驱动时实时盯梢  |
| `sudo dmesg -T -l err,crit,alert,emerg`         | 带时间戳只看错误及以上级别日志             | 过滤刷屏信息，直奔严重报错       |
| `sudo dmesg -T \| grep -iE 'oom\|killed\|segfault'` | 关键词检索 OOM 强杀与段错误记录        | 服务异常消失或崩溃时的第一轮排查 |
| `sudo dmesg -wT -l warn,err,crit`               | 实时监控内核告警与错误消息                 | 重载驱动模块时紧盯固件加载报错   |

---

## 三、 高频实战组合

### 1. 排查进程被 OOM Killer 静默杀掉

当程序被 OOM Killer 以 `SIGKILL (9)` 终止时，不会生成 Core Dump，也不会打印应用层异常，通常最直接的确认方式是查内核日志（或 `journalctl -k`）：

```bash
sudo dmesg -T | grep -iE -C 2 'out of memory|killed process|oom-killer'
```

典型关键行如下：

```text
[Mon Nov 30 14:22:18 2026] Out of memory: Killed process 4821 (worker) total-vm:8421312kB, anon-rss:7912440kB, file-rss:1024kB, shmem-rss:0kB
```

重点看三个字段：
- **`Killed process 4821 (worker)`**：被内核挑中强杀的 PID 与进程名；
- **`anon-rss`**：该进程实际占用的匿名物理内存（堆、栈等），通常是定位内存暴涨最核心的指标；
- **`total-vm`**：虚拟地址空间总量（包含未实际分配物理页的映射，不必直接等同于实际耗尽的内存）。

### 2. 插拔硬件或加载驱动时实时监控（`dmesg` vs `journalctl -k`）

排查无线网卡、蓝牙或外设固件缺失时，开一个终端盯住新内核日志，在另一个终端重新加载内核模块：

{{< tabs >}}
{{< tab label="dmesg 实时盯梢（轻量、不依赖 systemd）" >}}
```bash
# 终端 1：只看新产生的 warning / error 及以上日志（-W 跳过历史刷屏）
sudo dmesg -WT -l warn,err,crit

# 终端 2：卸载并重新加载目标驱动模块，观察终端 1 的固件或设备加载报错
sudo modprobe -r <驱动模块名> && sudo modprobe <驱动模块名>
```
{{< /tab >}}
{{< tab label="journalctl -k 实时盯梢（休眠后时间轴仍准）" >}}
```bash
# 终端 1：跟踪内核日志并按 warning 及以上过滤
sudo journalctl -k -f -p warning

# 需要跨重启回溯上一次开机前的驱动或 OOM 报错时：
sudo journalctl -k -b -1 -p err --no-pager
```
{{< /tab >}}
{{< /tabs >}}

> [!TIP]- 展开查看 `-l` 支持的 8 个 syslog 严重级别（从高到低）
> | 数值 | 级别缩写 | 常见含义 |
> | :--: | :-- | :-- |
> | `0` | `emerg` | 系统不可用（Kernel Panic 级别） |
> | `1` | `alert` | 必须立即人工干预 |
> | `2` | `crit` | 严重错误（硬件或核心子系统故障） |
> | `3` | `err` | 一般错误（驱动加载失败、I/O 报错） |
> | `4` | `warn` | 告警信息（降级运行、固件回退） |
> | `5` | `notice` | 正常但值得注意的事件 |
> | `6` | `info` | 常规启动与状态信息 |
> | `7` | `debug` | 调试级详细输出 |
>
> 日常排障用 `-l err,warn` 就能过滤掉绝大多数无关刷屏。

---

## 四、 易错点与排坑备忘

> [!WARNING]
> **`dmesg -T` 的时间戳在系统休眠（Suspend/Resume）后可能产生漂移。**
> `dmesg --help` 本身也明确提示 `--ctime (may be inaccurate!)`，因为它是用开机时刻加上单调时钟偏移推算的。如果笔记本合盖休眠过，或者需要把日志精确对齐到秒级业务时间，应改用 `journalctl -k`。

{{< accordion mode="collapse" separated="true" >}}
{{< accordionItem title="1. 普通用户执行报 Operation not permitted" open="true" >}}
多数现代 Linux 发行版默认将 `kernel.dmesg_restrict` 设为 `1`，禁止非特权用户读取内核日志；排查时直接加 `sudo dmesg`，无需为此降低系统安全配置。
{{< /accordionItem >}}
{{< accordionItem title="2. 重启机器后旧日志会彻底丢失" >}}
环形缓冲区完全驻留在内存中。遇到机器死机重启后想查“重启前发生了什么”，不要看 `dmesg`，改用 `journalctl -k -b -1`。
{{< /accordionItem >}}
{{< accordionItem title="3. 为什么 dmesg -TH 出来的不是绝对时间？" >}}
在 `util-linux` 的 `dmesg` 实现中，`-H`（`--human`）隐含启用 `--reltime`（相对时间增量），且后出现的时间格式参数会覆盖前者。写 `-TH` 时 `-H` 会把 `-T` 盖掉；需要同时启用彩色分页与绝对日期时间时，应把 `-T` 放在 `-H` 后面，写成 `sudo dmesg -HT`。
{{< /accordionItem >}}
{{< /accordion >}}

如需结合崩溃信号与 Core Dump 做完整排查，可继续阅读 [C++ 问题排查专题](/posts/cpp-troubleshooting/)；需要精确时间戳或跨重启回溯内核日志时，配套查看：

{{< article link="/posts/linux-cmd-journalctl/" showSummary=true >}}

[^1]: 参见 `util-linux` `dmesg(1)`：`--human`（`-H`）会启用彩色、分页与 `--reltime`，并按命令行先后顺序覆盖此前的时间格式选项，因此需要绝对时间配彩色分页时应使用 `-HT`（或 `-H --ctime`）。
