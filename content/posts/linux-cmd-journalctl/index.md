---
title: "journalctl 命令指南"
date: 2026-11-30
lastmod: 2026-12-10
description: "systemd 日志查询工具 journalctl 的常用场景与命令速查，涵盖按服务单元、启动批次、时间窗口、严重级别和内核来源检索日志，以及持久化配置与磁盘清理。"
summary: "journalctl 命令指南：梳理 systemd-journald 集中采集架构、常用多维过滤参数、服务排障与跨重启回溯实战，以及内存/持久化存储的常见坑点。"
tags: ["Linux", "命令行", "systemd", "问题排查"]
categories: ["学习笔记"]
series: ["linux-commands"]
series_order: 3
slug: "linux-cmd-journalctl"
draft: false
showTableOfContents: true
showZenMode: true
---

`journalctl` 是 `systemd` 生态下的统一日志查询工具，用来检索 `systemd-journald` 收集并建立索引的结构化二进制日志。相比翻找零散的 `/var/log/*.log` 文本文件，它能直接按服务单元、启动批次、时间段、PID 和严重级别组合过滤。

{{< badge >}}systemd-journald{{< /badge >}} {{< badge >}}结构化日志{{< /badge >}}

---

## 一、 常用在什么地方

| 典型场景               | 解决的问题                                                      | 常见配合工具                 |
| :--------------------- | :-------------------------------------------------------------- | :--------------------------- |
| **systemd 服务排障**   | 服务 `systemctl start` 失败或反复重启，直接看该服务的完整报错   | `systemctl status`           |
| **跨重启查历史故障**   | 机器异常重启后，回看上一次开机（`-b -1`）关机前的内核与服务日志 | `dmesg`、`last reboot`       |
| **多维度精准检索**     | 按精确时间窗、日志级别（`err` 以上）或特定 PID 过滤海量日志     | `grep`、`jq`（配 `-o json`） |
| **实时追踪服务输出**   | 类似 `tail -f` 实时盯着某个服务的标准输出与标准错误             | `systemctl restart`          |
| **控制日志磁盘占用**   | `/var/log/journal` 体积膨胀占满磁盘时，安全按容量或天数清理归档 | `df -h`                      |

`systemd-journald` 把内核消息、托管服务输出和传统 `syslog` 统一写入带结构化索引的日志库，再由 `journalctl` 按维度切片读取：

<figure class="not-prose my-6">
<svg class="w-full h-auto" viewBox="0 0 820 342" role="img" aria-label="systemd-journald 统一采集四类日志源并由 journalctl 按多维条件过滤的架构图" xmlns="http://www.w3.org/2000/svg">
  <style>
    .jc1 { font-family: ui-sans-serif, system-ui, -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, "Noto Sans SC", sans-serif; }
    .jc1 .t-title { font-size: 15px; font-weight: 700; fill: rgb(var(--color-neutral-800)); }
    .jc1 .t-head  { font-size: 13.5px; font-weight: 700; fill: rgb(var(--color-neutral-800)); }
    .jc1 .t-lbl   { font-size: 12.5px; font-weight: 600; fill: rgb(var(--color-neutral-800)); }
    .jc1 .t-sub   { font-size: 12px; fill: rgb(var(--color-neutral-500)); }
    .jc1 .t-code  { font-size: 12px; font-weight: 600; font-family: ui-monospace, SFMono-Regular, Menlo, Consolas, monospace; fill: rgb(var(--color-neutral-800)); }
    .jc1 .c-panel  { fill: rgba(var(--color-neutral-200), 0.25); stroke: rgb(var(--color-neutral-300)); stroke-width: 1.2; }
    .jc1 .c-blue   { fill: rgba(59, 130, 246, 0.14); stroke: #2563eb; stroke-width: 1.5; }
    .jc1 .c-green  { fill: rgba(16, 185, 129, 0.14); stroke: #059669; stroke-width: 1.5; }
    .jc1 .c-violet { fill: rgba(139, 92, 246, 0.14); stroke: #7c3aed; stroke-width: 1.5; }
    .jc1 .c-red    { fill: rgba(239, 68, 68, 0.13);  stroke: #dc2626; stroke-width: 1.5; }
    .jc1 .c-amber  { fill: rgba(245, 158, 11, 0.16); stroke: #d97706; stroke-width: 1.5; }
    .jc1 .c-idle   { fill: rgba(var(--color-neutral-300), 0.35); stroke: rgb(var(--color-neutral-400)); stroke-width: 1.2; stroke-dasharray: 4 3; }
    .jc1 .line-b   { stroke: #2563eb; stroke-width: 1.8; fill: none; }
    .jc1 .line-g   { stroke: #059669; stroke-width: 1.8; fill: none; }
    html.dark .jc1 .t-title { fill: rgb(var(--color-neutral-100)); }
    html.dark .jc1 .t-head  { fill: rgb(var(--color-neutral-100)); }
    html.dark .jc1 .t-lbl   { fill: rgb(var(--color-neutral-100)); }
    html.dark .jc1 .t-sub   { fill: rgb(var(--color-neutral-400)); }
    html.dark .jc1 .t-code  { fill: rgb(var(--color-neutral-100)); }
    html.dark .jc1 .c-panel  { fill: rgba(var(--color-neutral-800), 0.35); stroke: rgb(var(--color-neutral-700)); }
    html.dark .jc1 .c-blue   { fill: rgba(59, 130, 246, 0.22); stroke: #60a5fa; }
    html.dark .jc1 .c-green  { fill: rgba(16, 185, 129, 0.22); stroke: #34d399; }
    html.dark .jc1 .c-violet { fill: rgba(139, 92, 246, 0.24); stroke: #a78bfa; }
    html.dark .jc1 .c-red    { fill: rgba(239, 68, 68, 0.22);  stroke: #f87171; }
    html.dark .jc1 .c-amber  { fill: rgba(245, 158, 11, 0.22); stroke: #fbbf24; }
    html.dark .jc1 .c-idle   { fill: rgba(var(--color-neutral-700), 0.35); stroke: rgb(var(--color-neutral-600)); }
    html.dark .jc1 .line-b   { stroke: #60a5fa; }
    html.dark .jc1 .line-g   { stroke: #34d399; }
  </style>
  <defs>
    <marker id="jc1-arr-b" viewBox="0 0 10 10" refX="8" refY="5" markerWidth="6" markerHeight="6" orient="auto"><path d="M1,1 L9,5 L1,9 z" fill="#3b82f6"/></marker>
    <marker id="jc1-arr-g" viewBox="0 0 10 10" refX="8" refY="5" markerWidth="6" markerHeight="6" orient="auto"><path d="M1,1 L9,5 L1,9 z" fill="#10b981"/></marker>
  </defs>
  <g class="jc1">
    <text x="410" y="26" text-anchor="middle" class="t-title">systemd-journald 集中采集与 journalctl 多维检索架构</text>
    <rect x="18" y="50" width="214" height="272" rx="10" class="c-panel"/>
    <text x="125" y="75" text-anchor="middle" class="t-head">统一采集的日志源</text>
    <rect x="32" y="90" width="186" height="46" rx="6" class="c-amber"/>
    <text x="125" y="110" text-anchor="middle" class="t-lbl">内核日志 (/dev/kmsg)</text>
    <text x="125" y="128" text-anchor="middle" class="t-sub">驱动、OOM 与硬件异常</text>
    <rect x="32" y="146" width="186" height="46" rx="6" class="c-blue"/>
    <text x="125" y="166" text-anchor="middle" class="t-lbl">服务 stdout / stderr</text>
    <text x="125" y="184" text-anchor="middle" class="t-sub">所有 systemd 托管单元</text>
    <rect x="32" y="202" width="186" height="46" rx="6" class="c-violet"/>
    <text x="125" y="222" text-anchor="middle" class="t-lbl">传统 syslog 通道</text>
    <text x="125" y="240" text-anchor="middle" class="t-sub">/dev/log 与审计消息</text>
    <rect x="32" y="258" width="186" height="46" rx="6" class="c-green"/>
    <text x="125" y="278" text-anchor="middle" class="t-lbl">自动附带结构化字段</text>
    <text x="125" y="296" text-anchor="middle" class="t-sub">_PID / _UID / _SYSTEMD_UNIT</text>
    <line x1="232" y1="186" x2="274" y2="186" class="line-b" marker-end="url(#jc1-arr-b)"/>
    <text x="253" y="177" text-anchor="middle" class="t-sub">索引</text>
    <rect x="278" y="84" width="208" height="204" rx="10" class="c-blue"/>
    <text x="382" y="110" text-anchor="middle" class="t-head">systemd-journald</text>
    <text x="382" y="130" text-anchor="middle" class="t-sub">结构化二进制日志库</text>
    <rect x="294" y="146" width="176" height="54" rx="6" class="c-idle"/>
    <text x="382" y="168" text-anchor="middle" class="t-code">/run/log/journal</text>
    <text x="382" y="188" text-anchor="middle" class="t-sub">仅内存暂存（重启丢失）</text>
    <rect x="294" y="214" width="176" height="56" rx="6" class="c-green"/>
    <text x="382" y="236" text-anchor="middle" class="t-code">/var/log/journal</text>
    <text x="382" y="256" text-anchor="middle" class="t-sub">磁盘持久化（支持 -b -1）</text>
    <line x1="486" y1="186" x2="532" y2="186" class="line-g" marker-end="url(#jc1-arr-g)"/>
    <text x="509" y="177" text-anchor="middle" class="t-sub">切片</text>
    <rect x="536" y="50" width="266" height="272" rx="10" class="c-panel"/>
    <text x="669" y="75" text-anchor="middle" class="t-head">journalctl 多维过滤维度</text>
    <rect x="550" y="90" width="238" height="36" rx="6" class="c-blue"/>
    <text x="669" y="112" text-anchor="middle" class="t-lbl">-u &lt;service&gt; ：按服务单元过滤</text>
    <rect x="550" y="134" width="238" height="36" rx="6" class="c-amber"/>
    <text x="669" y="156" text-anchor="middle" class="t-lbl">-k / -b -1 ：内核与历史启动</text>
    <rect x="550" y="178" width="238" height="36" rx="6" class="c-green"/>
    <text x="669" y="200" text-anchor="middle" class="t-lbl">--since / -f ：时间窗与实时追踪</text>
    <rect x="550" y="222" width="238" height="36" rx="6" class="c-red"/>
    <text x="669" y="244" text-anchor="middle" class="t-lbl">-p err..emerg ：按严重级别筛选</text>
    <rect x="550" y="266" width="238" height="36" rx="6" class="c-violet"/>
    <text x="669" y="288" text-anchor="middle" class="t-lbl">--vacuum-size ：控制磁盘占用</text>
  </g>
</svg>
</figure>

---

## 二、 最常用的命令速查

`journalctl` 的单字母选项可以合并连写（例如 `-xeu nginx` 等价于 `-x -e -u nginx`）。先逐个熟悉核心选项的含义，再看组合写法。

### 1. 常用单个选项

| 选项                                  | 作用说明                                           | 单选项最简示例                                 |
| :------------------------------------ | :------------------------------------------------- | :--------------------------------------------- |
| `-u` / `--unit <服务名>`              | 只看指定 systemd 服务单元的日志                    | `journalctl -u nginx`                          |
| `-f` / `--follow`                     | 实时滚动跟踪新写入的日志（类似 `tail -f`）         | `journalctl -f`                                |
| `-n` / `--lines <N>`                  | 只显示最近的 `N` 条日志                            | `journalctl -n 50`                             |
| `-e` / `--pager-end`                  | 打开分页器后直接跳到日志最末尾                     | `journalctl -e`                                |
| `-x` / `--catalog`                    | 为匹配日志附带 systemd 目录库里的排障解释文本      | `journalctl -x`                                |
| `-k` / `--dmesg`                      | 只看内核日志（时间戳比 `dmesg -T` 更稳）           | `journalctl -k`                                |
| `-b` / `--boot [偏移/ID]`             | 指定启动批次（`0` 为本次，`-1` 为上次开机）        | `journalctl -b -1`                             |
| `--list-boots`                        | 列出系统当前保留的全部历史启动批次与起止时间       | `journalctl --list-boots`                      |
| `-p` / `--priority <级别>`            | 按严重级别过滤（`err` 表示 `err` 及更高级别）      | `journalctl -p err`                            |
| `-S` / `--since` 与 `-U` / `--until`  | 按起始/截止时间窗过滤（支持相对时间与日期串）      | `journalctl --since "1 hour ago"`              |
| `-r` / `--reverse`                    | 倒序输出，最新日志排在最前面                       | `journalctl -r`                                |
| `-g` / `--grep <正则>`                | 直接按 PCRE 正则过滤消息正文（全小写默认忽略大小写，含大写则敏感[^1]） | `journalctl -g 'timeout'`                      |
| `-o` / `--output <格式>`              | 控制输出格式（如 `short-iso`、`json`、`json-pretty`、`cat`） | `journalctl -o json -n 5`                      |
| `--user`                              | 查询当前登录用户的用户级服务日志（user unit）      | `journalctl --user -u pipewire`                |
| `--no-pager`                          | 关闭分页器直接输出完整文本，适合管道与脚本         | `journalctl --no-pager -n 20`                  |
| `--disk-usage` / `--vacuum-size` / `--vacuum-time` | 查看日志总占用，或按体积/天数安全清理旧归档 | `journalctl --disk-usage`                      |

### 2. 高频组合速查

| 常用命令                                                      | 作用                                       | 典型场景                         |
| :------------------------------------------------------------ | :----------------------------------------- | :------------------------------- |
| `journalctl -xeu nginx`                                       | 跳到 `nginx` 日志末尾并附带错误说明        | 服务启动失败后第一时间查原因     |
| `journalctl -u nginx -n 100 -f`                               | 先显示最近 100 行再实时滚动跟踪            | 调试运行中服务的实时请求或报错   |
| `journalctl -b -1 -p err`                                     | 查看**上一次启动**的错误及以上级别日志     | 机器异常重启 / 死机后的事后回溯  |
| `journalctl -b -1 -k -n 100 --no-pager`                       | 拉取上次关机前最后 100 行内核日志          | 排查异常重启前的 OOM 或驱动崩溃  |
| `journalctl --since "1 hour ago" --until "now"`               | 按时间范围筛选（支持 `"2026-11-30 14:00"`） | 精确定位故障发生前后几分钟的记录 |
| `journalctl _PID=1234` / `_COMM=myapp`                        | 按结构化字段过滤特定进程                   | 查未配置独立 unit 的后台进程     |
| `sudo journalctl --vacuum-size=500M`（或 `--vacuum-time=7d`） | 清理旧归档日志，直到总大小或保留时长达标   | 线上安全释放日志空间             |

> [!TIP]- 结构化字段过滤与 `-o json` + `jq` 进阶用法
> 除了选项参数，`journalctl` 可直接在末尾追加 `KEY=VALUE` 匹配任意结构化字段（多条不同字段取逻辑与，同一字段重复写取逻辑或）：
> ```bash
> # 仅看特定可执行文件且级别为 err 以上的日志，输出 JSON 交给 jq 抽取时间和消息
> sudo journalctl _EXE=/usr/sbin/sshd -p err -n 10 -o json \
>   | jq -r '[.__REALTIME_TIMESTAMP, .MESSAGE] | @tsv'
> ```
> 常见内置字段包括 `_PID`、`_UID`、`_COMM`（进程短名）、`_EXE`（可执行路径）、`_SYSTEMD_UNIT` 与 `SYSLOG_IDENTIFIER`。

---

## 三、 高频实战组合

### 1. 服务启动失败或崩溃的常用组合

```bash
# 1. 看服务最近一次启动失败的末尾日志（-x 补说明，-e 跳末尾，-u 指定单元）
journalctl -xeu myapp.service

# 2. 查过去 30 分钟内该服务的 warning 及以上日志，不进分页直接输出
journalctl -u myapp.service --since "30 min ago" -p warning --no-pager

# 3. 持续盯着重启过程
journalctl -u myapp.service -n 50 -f
```

以实际查看某个服务日志为例，默认输出会带齐本地时间戳、主机名、进程名、PID 与消息正文：

```text
Dec 10 16:02:30 dev-host avahi-daemon[875]: avahi_key_new() failed.
Dec 10 16:02:34 dev-host avahi-daemon[875]: avahi_normalize_name() failed.
Dec 10 16:02:34 dev-host avahi-daemon[875]: avahi_key_new() failed.
```

### 2. 机器异常重启后查上次关机前的内核报错

```bash
# 先确认是否记录了历史启动（编号 0 是当前，-1 是上一次）
journalctl --list-boots

# 查看上一次启动末尾 100 行内核日志，排查是否发生 OOM、驱动崩溃或硬件异常
journalctl -b -1 -k -n 100 --no-pager
```

启用了持久化存储的机器上，`journalctl --list-boots` 会按偏移编号列出每次开机的 Boot ID 及起止时间（以下 Boot ID 已脱敏）：

```text
 -3 a1b2c3d4e5f640018000000000000001 Fri 2026-12-04 11:37:57 +08 Fri 2026-12-04 11:56:37 +08
 -2 a1b2c3d4e5f640028000000000000002 Fri 2026-12-04 19:12:08 +08 Sat 2026-12-05 00:37:07 +08
 -1 a1b2c3d4e5f640038000000000000003 Sat 2026-12-05 11:24:25 +08 Sun 2026-12-06 15:04:03 +08
  0 a1b2c3d4e5f640048000000000000004 Sun 2026-12-06 15:04:23 +08 Thu 2026-12-10 20:40:40 +08
```

### 3. 安全压缩日志空间（不要直接 `rm` 活跃文件）

```bash
# 查看当前占用
journalctl --disk-usage
# Archived and active journals take up 1G in the file system.

# 保留最近 500 MB 或 7 天内的归档日志
sudo journalctl --vacuum-size=500M
sudo journalctl --vacuum-time=7d
```

若想长期限制上限，可在 `/etc/systemd/journald.conf.d/limit.conf` 中配置 `SystemMaxUse=500M`，然后执行 `sudo systemctl restart systemd-journald`。若服务器尚未开启磁盘持久化，可按三步无中断落盘：

{{< steps >}}
{{< step number="1" title="创建持久化日志目录" >}}
运行 `sudo mkdir -p /var/log/journal`（在默认 `Storage=auto` 下，该目录存在即触发持久化存储）。
{{< /step >}}
{{< step number="2" title="补齐目录权限与 SELinux 上下文" >}}
运行 `sudo systemd-tmpfiles --create --prefix /var/log/journal`，确保属组 `systemd-journal` 与 ACL 正确生效。
{{< /step >}}
{{< step number="3" title="无缝把内存日志刷入磁盘（--flush）" >}}
运行 `sudo journalctl --flush`（无需重启 `systemd-journald` 服务），立即把 `/run/log/journal` 里的本次启动日志迁移落盘。
{{< /step >}}
{{< /steps >}}

---

## 四、 易错点与排坑备忘

> [!WARNING]
> **执行 `journalctl -b -1` 报错 `Specifying boot ID or boot offset has no effect, no persistent journal was found`？**
> 说明系统当前只启用了内存日志（`/run/log/journal`），尚未落盘持久化。在默认的 `Storage=auto` 策略下，执行下方三条命令即可在不中断日志采集的情况下平滑切换为持久化：
> ```bash
> sudo mkdir -p /var/log/journal
> sudo systemd-tmpfiles --create --prefix /var/log/journal
> sudo journalctl --flush
> ```

{{< accordion mode="collapse" separated="true" >}}
{{< accordionItem title="1. 普通用户查不到系统服务日志" open="true" >}}
非 root 用户默认只能看到自己的用户级日志（`--user`），查看系统服务和内核日志需加 `sudo`，或将账号加入 `systemd-journal` / `adm` 用户组。
{{< /accordionItem >}}
{{< accordionItem title="2. 排查用户级服务记得加 --user" >}}
像桌面环境下运行的 `pipewire`、用户自定义定时任务等属于 user unit，必须用 `journalctl --user -u <unit>` 查询，不加 `--user` 会显示空结果。
{{< /accordionItem >}}
{{< accordionItem title="3. 不要同时混用 -f 和 -r，以及管道提取加 --no-pager" >}}
`-f`（实时跟踪）与 `-r`（倒序显示）互斥，`journalctl` 会直接拒绝同时传入；实时跟踪应配合 `-n 50 -f` 使用。另外交互终端里默认走 `less -S` 分页器会把超长行横向截断（需按方向键滚动），在脚本或复制完整报错时加上 `--no-pager` 可直接输出不截断的完整行。
{{< /accordionItem >}}
{{< /accordion >}}

排查分区空间为何被日志写满或删掉日志文件后空间未释放时，可配合查看 [df 与 du 命令指南](/posts/linux-cmd-df-du/) 与 [lsof 命令指南](/posts/linux-cmd-lsof/)：

{{< article link="/posts/linux-cmd-df-du/" showSummary=true >}}

[^1]: 参见 `journalctl(1)`：`-g` / `--grep` 遵循智能大小写（smart-case）规则——模式串全为小写时忽略大小写，包含任意大写字母时转为大小写敏感；也可通过 `--case-sensitive=true` 或 `false` 显式锁定。
