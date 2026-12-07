---
title: "ulimit 命令指南"
date: 2026-11-30
lastmod: 2026-12-07
description: "Linux 资源限制工具 ulimit 的常用场景与命令速查，涵盖开启 Core Dump、排查 Too many open files、软硬限制机制，以及交互 Shell 与 systemd 服务作用域差异。"
summary: "ulimit 命令指南：梳理软限制与硬限制规则、常用资源参数、/proc/<pid>/limits 实时核查方法，以及 limits.conf 对 systemd 服务不生效的高频坑点。"
tags: ["Linux", "命令行", "资源限制", "问题排查"]
categories: ["学习笔记"]
series: ["linux-commands"]
series_order: 4
slug: "linux-cmd-ulimit"
draft: false
showTableOfContents: true
showZenMode: true
---

`ulimit` 是 Shell 内建命令（builtin），用来查看或修改**当前 Shell 及其后续派生子进程**的内核资源上限（`rlimit`）。排查程序崩溃没生成 Core 文件、高并发服务报 `Too many open files` 或递归线程栈溢出时，都要先查它。

---

## 一、 常用在什么地方

| 典型场景                   | 解决的问题                                                           | 常见配合工具                    |
| :------------------------- | :------------------------------------------------------------------- | :------------------------------ |
| **开启 Core Dump 转储**    | 默认 `core file size` 为 `0` 导致崩溃不落盘，用 `ulimit -c unlimited` 放开 | `coredumpctl`、`gdb`            |
| **排查打开文件数耗尽**     | 服务报 `EMFILE` / `Too many open files`，调高文件描述符上限（`-n`）  | `lsof`、`/proc/<pid>/limits`    |
| **排查栈溢出与线程栈调整** | 深递归或大局部数组触发 `SIGSEGV`，检查并调整线程栈上限（`-s`）       | `gdb`、`pthread_attr_setstacksize` |
| **防止进程/线程失控**      | 限制单个用户的最大进程/线程数（`-u`）或虚拟内存，降低异常脚本拖垮整机风险 | `ps`、`systemd` `TasksMax=`     |

使用 `ulimit` 时必须分清两件事：**软限制（Soft）vs 硬限制（Hard）**，以及**交互 Shell 链 vs `systemd` 服务链**——两者互不干扰：

<figure class="not-prose my-6">
<svg class="w-full h-auto" viewBox="0 0 820 356" role="img" aria-label="Linux 进程软硬资源限制规则以及交互 Shell 与 systemd 两条独立生效链对比图" xmlns="http://www.w3.org/2000/svg">
  <style>
    .ul1 { font-family: ui-sans-serif, system-ui, -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, "Noto Sans SC", sans-serif; }
    .ul1 .t-title  { font-size: 15px; font-weight: 700; fill: rgb(var(--color-neutral-800)); }
    .ul1 .t-head-b { font-size: 13.5px; font-weight: 700; fill: #2563eb; }
    .ul1 .t-head-r { font-size: 13.5px; font-weight: 700; fill: #dc2626; }
    .ul1 .t-lbl    { font-size: 12.5px; font-weight: 600; fill: rgb(var(--color-neutral-800)); }
    .ul1 .t-sub    { font-size: 12px; fill: rgb(var(--color-neutral-500)); }
    .ul1 .t-code   { font-size: 12px; font-weight: 600; font-family: ui-monospace, SFMono-Regular, Menlo, Consolas, monospace; fill: rgb(var(--color-neutral-800)); }
    .ul1 .c-panel  { fill: rgba(var(--color-neutral-200), 0.25); stroke: rgb(var(--color-neutral-300)); stroke-width: 1.2; }
    .ul1 .c-blue   { fill: rgba(59, 130, 246, 0.14); stroke: #2563eb; stroke-width: 1.5; }
    .ul1 .c-green  { fill: rgba(16, 185, 129, 0.14); stroke: #059669; stroke-width: 1.5; }
    .ul1 .c-violet { fill: rgba(139, 92, 246, 0.14); stroke: #7c3aed; stroke-width: 1.5; }
    .ul1 .c-red    { fill: rgba(239, 68, 68, 0.13);  stroke: #dc2626; stroke-width: 1.5; }
    .ul1 .c-amber  { fill: rgba(245, 158, 11, 0.16); stroke: #d97706; stroke-width: 1.5; }
    .ul1 .c-idx    { fill: rgba(var(--color-neutral-200), 0.72); stroke: rgb(var(--color-neutral-400)); stroke-width: 1.2; }
    .ul1 .line-n   { stroke: rgb(var(--color-neutral-500)); stroke-width: 1.6; fill: none; }
    html.dark .ul1 .t-title  { fill: rgb(var(--color-neutral-100)); }
    html.dark .ul1 .t-head-b { fill: #60a5fa; }
    html.dark .ul1 .t-head-r { fill: #f87171; }
    html.dark .ul1 .t-lbl    { fill: rgb(var(--color-neutral-100)); }
    html.dark .ul1 .t-sub    { fill: rgb(var(--color-neutral-400)); }
    html.dark .ul1 .t-code   { fill: rgb(var(--color-neutral-100)); }
    html.dark .ul1 .c-panel  { fill: rgba(var(--color-neutral-800), 0.35); stroke: rgb(var(--color-neutral-700)); }
    html.dark .ul1 .c-blue   { fill: rgba(59, 130, 246, 0.22); stroke: #60a5fa; }
    html.dark .ul1 .c-green  { fill: rgba(16, 185, 129, 0.22); stroke: #34d399; }
    html.dark .ul1 .c-violet { fill: rgba(139, 92, 246, 0.24); stroke: #a78bfa; }
    html.dark .ul1 .c-red    { fill: rgba(239, 68, 68, 0.22);  stroke: #f87171; }
    html.dark .ul1 .c-amber  { fill: rgba(245, 158, 11, 0.22); stroke: #fbbf24; }
    html.dark .ul1 .c-idx    { fill: rgba(var(--color-neutral-700), 0.7); stroke: rgb(var(--color-neutral-500)); }
    html.dark .ul1 .line-n   { stroke: rgb(var(--color-neutral-400)); }
  </style>
  <defs>
    <marker id="ul1-arr-n" viewBox="0 0 10 10" refX="8" refY="5" markerWidth="6" markerHeight="6" orient="auto"><path d="M1,1 L9,5 L1,9 z" fill="rgb(var(--color-neutral-400))"/></marker>
  </defs>
  <g class="ul1">
    <text x="410" y="26" text-anchor="middle" class="t-title">进程资源上限机制：Soft / Hard 规则与两条独立生效链</text>
    <rect x="18" y="46" width="784" height="90" rx="10" class="c-panel"/>
    <rect x="34" y="63" width="206" height="56" rx="8" class="c-blue"/>
    <text x="137" y="86" text-anchor="middle" class="t-lbl">软限制 Soft (-S)</text>
    <text x="137" y="106" text-anchor="middle" class="t-sub">内核实际执行的当前阈值</text>
    <line x1="240" y1="91" x2="268" y2="91" class="line-n" marker-end="url(#ul1-arr-n)"/>
    <rect x="272" y="67" width="272" height="48" rx="8" class="c-idx"/>
    <text x="408" y="88" text-anchor="middle" class="t-lbl">普通用户可在 0 .. Hard 之间自由升降</text>
    <text x="408" y="106" text-anchor="middle" class="t-sub">降低 Hard 后本进程无法再自行调回</text>
    <line x1="544" y1="91" x2="572" y2="91" class="line-n" marker-end="url(#ul1-arr-n)"/>
    <rect x="576" y="63" width="210" height="56" rx="8" class="c-red"/>
    <text x="681" y="86" text-anchor="middle" class="t-lbl">硬限制 Hard (-H)</text>
    <text x="681" y="106" text-anchor="middle" class="t-sub">上限天花板（仅 root 可提额）</text>
    <rect x="18" y="152" width="378" height="190" rx="10" class="c-panel"/>
    <text x="207" y="178" text-anchor="middle" class="t-head-b">交互 Shell 会话（受 limits.conf 控制）</text>
    <rect x="40" y="194" width="334" height="36" rx="6" class="c-blue"/>
    <text x="207" y="216" text-anchor="middle" class="t-code">登录 PAM → /etc/security/limits.conf</text>
    <line x1="207" y1="230" x2="207" y2="246" class="line-n" marker-end="url(#ul1-arr-n)"/>
    <rect x="40" y="250" width="334" height="36" rx="6" class="c-amber"/>
    <text x="207" y="272" text-anchor="middle" class="t-code">当前 Shell 执行 ulimit -c unlimited</text>
    <line x1="207" y1="286" x2="207" y2="298" class="line-n" marker-end="url(#ul1-arr-n)"/>
    <rect x="40" y="302" width="334" height="28" rx="6" class="c-green"/>
    <text x="207" y="320" text-anchor="middle" class="t-lbl">仅影响当前 Shell 及后续启动的子进程</text>
    <rect x="424" y="152" width="378" height="190" rx="10" class="c-panel"/>
    <text x="613" y="178" text-anchor="middle" class="t-head-r">systemd 托管服务（忽略 limits.conf）</text>
    <rect x="446" y="194" width="334" height="36" rx="6" class="c-red"/>
    <text x="613" y="216" text-anchor="middle" class="t-lbl">systemd 直接拉起（不经过登录 PAM）</text>
    <line x1="613" y1="230" x2="613" y2="246" class="line-n" marker-end="url(#ul1-arr-n)"/>
    <rect x="446" y="250" width="334" height="36" rx="6" class="c-violet"/>
    <text x="613" y="272" text-anchor="middle" class="t-code">unit 配置：LimitCORE= / LimitNOFILE=</text>
    <line x1="613" y1="286" x2="613" y2="298" class="line-n" marker-end="url(#ul1-arr-n)"/>
    <rect x="446" y="302" width="334" height="28" rx="6" class="c-green"/>
    <text x="613" y="320" text-anchor="middle" class="t-code">核查生效值：cat /proc/&lt;pid&gt;/limits</text>
  </g>
</svg>
</figure>

---

## 二、 最常用的命令速查

| 常用命令                                        | 作用                                       | 典型场景                                |
| :---------------------------------------------- | :----------------------------------------- | :-------------------------------------- |
| `ulimit -a`（或 `-Sa`）                         | 查看当前 Shell 的所有软限制                | 排查前快速盘点各项默认上限              |
| `ulimit -Ha`                                    | 查看当前 Shell 的所有硬限制                | 确认普通用户能调高到的最大天花板        |
| `ulimit -c unlimited`                           | 取消 Core Dump 文件大小限制                | 允许崩溃时生成完整 Core 文件            |
| `ulimit -n 65535`                               | 将最大打开文件描述符（FD）调为 65535       | 解决高并发服务的 `Too many open files`  |
| `ulimit -s`（如 `-s 16384`）                    | 查看或调整栈大小（单位 KB，默认常为 8192） | 排查或临时缓解深递归导致的栈溢出        |
| `ulimit -u`                                     | 查看或设置用户最大进程 / 线程数            | 排查 `Resource temporarily unavailable` |
| `cat /proc/<pid>/limits`                        | 查看**已运行进程**真实生效的软硬限制       | 确认配置改动是否真正落到目标进程上      |
| `sudo prlimit --pid <pid> --nofile=65535:65535` | 不重启直接调整已运行进程的 `rlimit`        | 线上紧急扩容文件描述符或 Core 上限      |

---

## 三、 高频实战组合

### 1. 临时测试放开 Core Dump 并核查进程实际限制

```bash
# 当前终端放开 Core Dump 上限，随后启动目标程序
ulimit -c unlimited
./myapp &

# 以 /proc/<pid>/limits 为准确认实际生效（不要只看当前终端的 ulimit）
cat /proc/$!/limits | grep -E "Limit|core file|open files|stack size"
```

实测输出格式示例：

```text
Limit                     Soft Limit           Hard Limit           Units
Max stack size            8388608              unlimited            bytes
Max core file size        unlimited            unlimited            bytes
Max open files            524288               524288               files
```

### 2. 为 `systemd` 托管服务持久化设置资源上限

如果服务是由 `systemctl` 启动的，不要只改 `/etc/security/limits.conf`，应使用 drop-in 片段写入 unit：

```bash
sudo systemctl edit myapp.service
```

在打开的覆盖文件里写入：

```ini
[Service]
LimitCORE=infinity
LimitNOFILE=65535
```

保存后重载并重启服务，按 `MainPID` 验证 `/proc/<pid>/limits`（比 `pidof` 更稳妥，不会在多进程服务下因为返回多个 PID 而报错）：

```bash
sudo systemctl daemon-reload
sudo systemctl restart myapp.service
pid=$(systemctl show -p MainPID --value myapp.service)
cat "/proc/${pid}/limits" | grep -E "core file|open files"
```

在采用 `systemd-coredump` 的发行版上，放开 `ulimit -c` / `LimitCORE=infinity` 后，Core 文件会交给系统统一归档，检索与调起调试可配套查看：

{{< article link="/posts/linux-cmd-coredumpctl/" showSummary=true >}}

---

## 四、 易错点与排坑备忘

> [!WARNING]
> **`/etc/security/limits.conf` 对 `systemd` 启动的服务不生效。**
> 这是线上最高频的踩坑点之一：`limits.conf` 由 `pam_limits` 模块在交互登录（SSH / 终端登录）时加载，而 `systemd` 直接由 PID 1 拉起后台服务，根本不经过 PAM。持久化修改服务上限必须写在 `.service` 的 `Limit*` 字段（或全局 `/etc/systemd/system.conf` 的 `DefaultLimit*`）中。

1. **不要直接运行 `sudo ulimit -n 65535`**：`ulimit` 是 Shell 内建命令而非独立二进制，很多系统里 `sudo ulimit` 会直接报错 `command not found`；即使写成 `sudo bash -c "ulimit -n 65535"`，修改也只作用于那个立刻退出的子 Shell，对当前终端毫无影响。
2. **只写 `ulimit -c 0` 会同时把软限制和硬限制一起降为 `0`**：不带 `-S` 时，`ulimit` 修改操作默认同时改软硬限制。普通用户一旦把硬限制降下去，在同一 Shell 会话里就无法再调回 `unlimited`；若只想调软限制，务必显式加 `-S`（如 `ulimit -Sc 0`）。
3. **调高 `ulimit -n` 还受内核全局上限约束**：单进程 FD 上限不能超过 `/proc/sys/fs/nr_open`（默认通常为 1048576），全系统总打开文件数受 `/proc/sys/fs/file-max` 限制；超限时需先通过 `sysctl` 调大对应内核参数。

当进程已触发 `Too many open files`、需要按类型统计具体泄漏了哪些文件描述符时，可配套查看：

{{< article link="/posts/linux-cmd-lsof/" showSummary=true >}}
