---
title: "ss 命令指南"
date: 2026-12-02
lastmod: 2026-12-10
description: "Linux 套接字查看工具 ss 的常用场景与命令速查，涵盖监听端口与进程定位、TCP 状态分布、listen 全连接队列 Recv-Q/Send-Q 判读以及单连接内核指标查看。"
summary: "ss 命令指南：梳理 Netlink 直读机制、LISTEN 与 ESTABLISHED 下 Recv-Q/Send-Q 的核心差异、常用过滤表达式及队列积压排查实战。"
tags: ["Linux", "命令行", "Socket", "TCP", "网络排查"]
categories: ["学习笔记"]
series: ["linux-commands"]
series_order: 7
slug: "linux-cmd-ss"
draft: false
showTableOfContents: true
showZenMode: true
---

`ss`（Socket Statistics，属于 `iproute2` 工具集）用来查看系统当前的 TCP、UDP、Unix Domain 等套接字状态。和老牌的 `netstat` 不同，`ss` 通过内核 Netlink 接口（`inet_diag` / `tcp_diag`）直接读取套接字表，不需要逐行解析 `/proc/net/tcp`，在连接数达到上万级别时依然很快。

{{< badge >}}iproute2{{< /badge >}} {{< badge >}}Netlink SOCK_DIAG{{< /badge >}}

---

## 一、 常用在什么地方

| 典型场景                 | 解决的问题                                                           | 常见配合工具                           |
| :----------------------- | :------------------------------------------------------------------- | :------------------------------------- |
| **端口占用与监听核查**   | 启动服务报 `Address already in use`，确认哪个进程、哪个地址占着端口  | `lsof`、`systemctl`                    |
| **监听队列积压排查**     | 检查 `listen()` 的全连接队列（Accept Queue）是否被打满或出现溢出丢包 | `nstat`、`sysctl`                      |
| **TCP 状态异常定位**     | 统计 `TIME_WAIT`、`CLOSE_WAIT`、`SYN-RECV` 数量，判断连接泄漏或洪水  | `awk`、`tcpdump`                       |
| **单连接内核状态诊断**   | 查看某条连接的 RTT、拥塞窗口（`cwnd`）、重传次数、收发缓冲区占用     | `tcpdump`、`iperf3`                    |

读懂 `ss` 输出要先区分 `LISTEN` 状态和 `ESTABLISHED` 等非监听状态，两者在 `Recv-Q` 和 `Send-Q` 上的含义完全不同：

<figure class="not-prose my-6">
<svg class="w-full h-auto" viewBox="0 0 820 356" role="img" aria-label="ss 通过 Netlink 读取内核 Socket 哈希表机制，以及 LISTEN 与 ESTABLISHED 状态下 Recv-Q 和 Send-Q 含义对照图" xmlns="http://www.w3.org/2000/svg">
  <style>
    .ss1 { font-family: ui-sans-serif, system-ui, -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, "Noto Sans SC", sans-serif; }
    .ss1 .t-title  { font-size: 15px; font-weight: 700; fill: rgb(var(--color-neutral-800)); }
    .ss1 .t-head-b { font-size: 13.5px; font-weight: 700; fill: #2563eb; }
    .ss1 .t-head-g { font-size: 13.5px; font-weight: 700; fill: #059669; }
    .ss1 .t-lbl    { font-size: 12.5px; font-weight: 600; fill: rgb(var(--color-neutral-800)); }
    .ss1 .t-sub    { font-size: 12px; fill: rgb(var(--color-neutral-500)); }
    .ss1 .t-code   { font-size: 12px; font-weight: 600; font-family: ui-monospace, SFMono-Regular, Menlo, Consolas, monospace; fill: rgb(var(--color-neutral-800)); }
    .ss1 .t-b      { font-size: 12px; font-weight: 600; fill: #2563eb; }
    .ss1 .c-panel  { fill: rgba(var(--color-neutral-200), 0.25); stroke: rgb(var(--color-neutral-300)); stroke-width: 1.2; }
    .ss1 .c-blue   { fill: rgba(59, 130, 246, 0.14); stroke: #2563eb; stroke-width: 1.5; }
    .ss1 .c-green  { fill: rgba(16, 185, 129, 0.14); stroke: #059669; stroke-width: 1.5; }
    .ss1 .c-violet { fill: rgba(139, 92, 246, 0.14); stroke: #7c3aed; stroke-width: 1.5; }
    .ss1 .c-amber  { fill: rgba(245, 158, 11, 0.16); stroke: #d97706; stroke-width: 1.5; }
    .ss1 .c-idx    { fill: rgba(var(--color-neutral-200), 0.72); stroke: rgb(var(--color-neutral-400)); stroke-width: 1.2; }
    .ss1 .line-n   { stroke: rgb(var(--color-neutral-500)); stroke-width: 1.6; fill: none; }
    .ss1 .line-b   { stroke: #2563eb; stroke-width: 1.8; fill: none; }
    html.dark .ss1 .t-title  { fill: rgb(var(--color-neutral-100)); }
    html.dark .ss1 .t-head-b { fill: #60a5fa; }
    html.dark .ss1 .t-head-g { fill: #34d399; }
    html.dark .ss1 .t-lbl    { fill: rgb(var(--color-neutral-100)); }
    html.dark .ss1 .t-sub    { fill: rgb(var(--color-neutral-400)); }
    html.dark .ss1 .t-code   { fill: rgb(var(--color-neutral-100)); }
    html.dark .ss1 .t-b      { fill: #60a5fa; }
    html.dark .ss1 .c-panel  { fill: rgba(var(--color-neutral-800), 0.35); stroke: rgb(var(--color-neutral-700)); }
    html.dark .ss1 .c-blue   { fill: rgba(59, 130, 246, 0.22); stroke: #60a5fa; }
    html.dark .ss1 .c-green  { fill: rgba(16, 185, 129, 0.22); stroke: #34d399; }
    html.dark .ss1 .c-violet { fill: rgba(139, 92, 246, 0.24); stroke: #a78bfa; }
    html.dark .ss1 .c-amber  { fill: rgba(245, 158, 11, 0.22); stroke: #fbbf24; }
    html.dark .ss1 .c-idx    { fill: rgba(var(--color-neutral-700), 0.7); stroke: rgb(var(--color-neutral-500)); }
    html.dark .ss1 .line-n   { stroke: rgb(var(--color-neutral-400)); }
    html.dark .ss1 .line-b   { stroke: #60a5fa; }
  </style>
  <defs>
    <marker id="ss1-arr-n" viewBox="0 0 10 10" refX="8" refY="5" markerWidth="6" markerHeight="6" orient="auto"><path d="M1,1 L9,5 L1,9 z" fill="rgb(var(--color-neutral-400))"/></marker>
    <marker id="ss1-arr-b" viewBox="0 0 10 10" refX="8" refY="5" markerWidth="6" markerHeight="6" orient="auto"><path d="M1,1 L9,5 L1,9 z" fill="#3b82f6"/></marker>
  </defs>
  <g class="ss1">
    <text x="410" y="26" text-anchor="middle" class="t-title">ss 数据来源与 Recv-Q / Send-Q 双重含义对照</text>
    <rect x="18" y="46" width="784" height="96" rx="10" class="c-panel"/>
    <rect x="32" y="64" width="210" height="60" rx="8" class="c-amber"/>
    <text x="137" y="88" text-anchor="middle" class="t-lbl">内核 Socket 哈希表</text>
    <text x="137" y="109" text-anchor="middle" class="t-sub">TCP / UDP / Unix 套接字状态</text>
    <line x1="242" y1="94" x2="348" y2="94" class="line-b" marker-end="url(#ss1-arr-b)"/>
    <text x="295" y="83" text-anchor="middle" class="t-b">Netlink 直读</text>
    <text x="295" y="112" text-anchor="middle" class="t-sub">SOCK_DIAG</text>
    <rect x="352" y="64" width="186" height="60" rx="8" class="c-blue"/>
    <text x="445" y="88" text-anchor="middle" class="t-code">ss (iproute2)</text>
    <text x="445" y="109" text-anchor="middle" class="t-sub">内核态过滤与状态聚合</text>
    <line x1="538" y1="94" x2="606" y2="94" class="line-n" marker-end="url(#ss1-arr-n)"/>
    <text x="572" y="83" text-anchor="middle" class="t-sub">输出</text>
    <rect x="610" y="64" width="178" height="60" rx="8" class="c-idx"/>
    <text x="699" y="88" text-anchor="middle" class="t-lbl">万级连接毫秒返回</text>
    <text x="699" y="109" text-anchor="middle" class="t-sub">不遍历 /proc/net/*</text>
    <rect x="18" y="158" width="378" height="182" rx="10" class="c-panel"/>
    <text x="207" y="184" text-anchor="middle" class="t-head-b">LISTEN 状态（监听套接字）</text>
    <rect x="36" y="200" width="342" height="54" rx="8" class="c-blue"/>
    <text x="207" y="222" text-anchor="middle" class="t-lbl">Recv-Q：当前全连接队列积压数</text>
    <text x="207" y="242" text-anchor="middle" class="t-sub">已完成三次握手、正等 accept() 取走的连接数</text>
    <rect x="36" y="268" width="342" height="54" rx="8" class="c-violet"/>
    <text x="207" y="290" text-anchor="middle" class="t-lbl">Send-Q：全连接队列上限（backlog）</text>
    <text x="207" y="310" text-anchor="middle" class="t-sub">取 min(listen() backlog, net.core.somaxconn)</text>
    <rect x="424" y="158" width="378" height="182" rx="10" class="c-panel"/>
    <text x="613" y="184" text-anchor="middle" class="t-head-g">ESTABLISHED 等非监听状态（数据套接字）</text>
    <rect x="442" y="200" width="342" height="54" rx="8" class="c-green"/>
    <text x="613" y="222" text-anchor="middle" class="t-lbl">Recv-Q：接收缓冲区未读字节数</text>
    <text x="613" y="242" text-anchor="middle" class="t-sub">内核已收齐、但应用尚未 read()/recv() 拷贝</text>
    <rect x="442" y="268" width="342" height="54" rx="8" class="c-amber"/>
    <text x="613" y="290" text-anchor="middle" class="t-lbl">Send-Q：发送缓冲区未确认字节数</text>
    <text x="613" y="310" text-anchor="middle" class="t-sub">应用已写入内核、但尚未收到对端 TCP ACK</text>
  </g>
</svg>
</figure>

---

## 二、 最常用的命令速查

`ss` 习惯把多个单字母选项连写（如 `-tulnp` 等价于 `-t -u -l -n -p`）。先拆开认清每个字母代表什么，再看组合命令一目了然。

### 1. 常用单个选项

| 选项                | 作用说明                                           | 单选项最简示例        |
| :------------------ | :------------------------------------------------- | :-------------------- |
| `-t` / `--tcp`      | 只显示 TCP 套接字                                  | `ss -t`               |
| `-u` / `--udp`      | 只显示 UDP 套接字                                  | `ss -u`               |
| `-x` / `--unix`     | 只显示 Unix Domain Socket                          | `ss -x`               |
| `-4` / `-6`         | 仅显示 IPv4（`-4`）或仅显示 IPv6（`-6`）套接字     | `ss -4 -lnt`          |
| `-l` / `--listening` | 只显示处于 `LISTEN` 监听状态的套接字               | `ss -l`               |
| `-a` / `--all`      | 显示全部状态（同时包含监听与非监听连接）           | `ss -a`               |
| `-n` / `--numeric`  | 不把端口号翻译为服务名（直接显示 `:8080`）         | `ss -n`               |
| `-p` / `--processes` | 显示占用该套接字的进程名、PID 与 FD（常需 `sudo`） | `sudo ss -p`          |
| `-s` / `--summary`  | 打印全系统各协议与各 TCP 状态的汇总统计            | `ss -s`               |
| `-i` / `--info`     | 附加输出 TCP 内部指标（拥塞算法、RTT、cwnd、重传） | `ss -t -i`            |
| `-m` / `--memory`   | 显示每个套接字的内核收发缓冲区内存占用（`skmem`）  | `ss -t -m`            |
| `-o` / `--options`  | 显示 TCP 定时器信息（如 `keepalive`、`timewait`）  | `ss -t -o`            |
| `-r` / `--resolve`  | 尝试将 IP 地址反向解析为主机名（默认关闭）         | `ss -t -r`            |

### 2. 高频组合速查

| 常用命令                                           | 作用                                              | 典型场景                             |
| :------------------------------------------------- | :------------------------------------------------ | :----------------------------------- |
| `sudo ss -tulnp`                                   | 列出所有监听中的 TCP/UDP 端口、数字地址与所属进程 | 查服务监听在 `127.0.0.1` 还是 `0.0.0.0` |
| `ss -lnt`                                          | 只看监听中的 TCP 套接字（含全连接队列大小）       | 快速核对 `Recv-Q` / `Send-Q` 上限    |
| `ss -tan state time-wait`                          | 仅过滤处于 `TIME-WAIT` 状态的 TCP 连接（`ss` 状态名用连字符[^1]） | 检查短连接高频压测后的端口占用       |
| `sudo ss -tanp state close-wait`                   | 列出所有 `CLOSE-WAIT` 连接并显示对应进程          | 定位应用未及时 `close()` 的连接泄漏  |
| `ss -tnp 'sport = :8080 or dport = :8080'`         | 按源端口或目标端口精确过滤                        | 聚焦单条业务服务的连接情况           |
| `ss -tin dst 10.0.0.12`                            | 附加 `-i` 输出拥塞算法、RTT、cwnd、重传等内部信息 | 排查慢请求、吞吐骤降或网络抖动       |
| `sudo ss -xlnp`                                    | 查看所有监听中的 Unix Domain Socket               | 排查本地进程间通信或 Docker/MySQL 套接字 |

> [!TIP]- `ss` 内核态过滤表达式速查（注意括号内侧与 `=` 两侧必须留空格）
> | 过滤维度 | 写法示例 | 说明 |
> | :-- | :-- | :-- |
> | **按 TCP 状态** | `state established`、`state syn-recv`、`state time-wait`、`state close-wait` | 状态名一律小写连字符（可用 `exclude` 排除） |
> | **按端口** | `'sport = :8080'`、`'dport = :443'` | 端口前必须加冒号 `:`，`=` 两侧留空格 |
> | **按地址与网段** | `'dst 10.0.0.12'`、`'src 192.168.1.0/24'` | 支持单 IP 与 CIDR 网段 |
> | **复合逻辑组合** | `'( sport = :80 or sport = :443 ) and not dst 127.0.0.1'` | 括号 `(` 与 `)` 内侧都必须留空格，整段用单引号包裹 |

---

## 三、 高频实战组合

### 1. 核查服务监听与 `listen()` 全连接队列是否打满

当客户端连接超时或频繁重试，但服务端 CPU 并不高时，先看目标监听端口的 `Recv-Q` 是否逼近或达到 `Send-Q`：

```bash
# 查看 8080 端口的监听状态、全连接队列长度与进程信息
sudo ss -lntp 'sport = :8080'
```

典型输出示例：

```text
State   Recv-Q  Send-Q  Local Address:Port   Peer Address:Port  Process
LISTEN  128     128     0.0.0.0:8080         0.0.0.0:*          users:(("tcp_server",pid=14820,fd=3))
```

如果 `Recv-Q` 持续接近甚至略大于 `Send-Q`（Linux 内核在队列长度判断上是 `>` 而非 `>=`，实际最多可排 `Send-Q + 1` 条），说明服务端 `accept()` 消费不够快，全连接队列已经开始溢出。可配合 `nstat` 确认内核计数是否持续增长：

```bash
# 检查全连接队列溢出（ListenOverflows）与丢弃计数（ListenDrops）
nstat -az TcpExtListenOverflows TcpExtListenDrops
```

### 2. 一行统计 TCP 各状态分布，快速抓出 `CLOSE_WAIT` 泄漏

```bash
# 跳过表头，按第 1 列状态分组计数
ss -tan | awk 'NR>1 {++state[$1]} END {for (k in state) printf "%-12s %d\n", k, state[k]}' | sort -k2 -nr
```

典型输出：

```text
ESTAB        412
TIME-WAIT    86
LISTEN       11
CLOSE-WAIT   37
```

如果 `CLOSE-WAIT` 数量持续只增不减，基本可以判断是本机业务代码收到了对端的 `FIN`，却没有在读到 EOF（`recv()` 返回 `0`）后调用 `close()`。直接用 `sudo ss -tanp state close-wait` 就能锁定对应进程与 FD。

### 3. 查看单条连接的内核 TCP 指标与收发内存

需要确认慢连接是卡在网络拥塞还是卡在对端接收窗口（零窗口）时，加上 `-i`（TCP 内部信息）和 `-m`（Socket 内存占用）：

```bash
ss -tinm 'dport = :40285' | head -n 4
```

以本机环回连接为例，实测输出如下：

```text
State Recv-Q Send-Q Local Address:Port  Peer Address:Port
ESTAB 0      0          127.0.0.1:43346    127.0.0.1:40285
	 skmem:(r0,rb131072,t0,tb2626560,f0,w0,o0,bl0,d0) cubic wscale:10,10 rto:201 rtt:0.027/0.015 ato:40 mss:32768 pmtu:65535 rcvmss:536 advmss:65483 cwnd:10 bytes_sent:18 bytes_acked:19 bytes_received:18 segs_out:4 segs_in:3 data_segs_out:1 data_segs_in:1 delivered:2 app_limited rcv_space:65495 minrtt:0.004 snd_wnd:65536 rcv_wnd:65536
```

输出中重点关注几个字段（本机 `lo` 上 `rtt` 为微秒级，跨机房或公网连接通常在毫秒到几十毫秒，出现重传时会多出 `retrans` 字段）：
- **`rtt:0.027/0.015`**：平滑往返时延与方差（单位 ms）；
- **`cwnd:10`**：当前拥塞窗口大小（单位 MSS）；
- **`retrans:0/4`**（发生重传时显示）：当前未确认重传段数 / 连接生命周期内累计重传次数；
- **`skmem:(r0,rb131072,t0,tb2626560,...)`**：当前接收/发送缓冲区已用字节（`r`/`t`）及上限（`rb`/`tb`）。

---

## 四、 易错点与排坑备忘

> [!WARNING]
> **不要用同一套规则去解读 `LISTEN` 和 `ESTABLISHED` 的 `Recv-Q / Send-Q`。**
> 在 `LISTEN` 状态下，这两列代表全连接队列里的**连接条数**（当前积压 / 最大容量）；到了 `ESTABLISHED` 等已连接状态，它们立刻变成内核收发缓冲区里的**字节数**（未读字节 / 未确认字节）。排查线上故障时把单位搞混，很容易误判瓶颈方向。

{{< accordion mode="collapse" separated="true" >}}
{{< accordionItem title="1. 普通用户运行 ss -tulnp 看不到进程列" open="true" >}}
`Process` 列需要读取其他进程的 `/proc/<pid>/fd`，非 root 用户只能看到自己的进程，看不到其他用户的 `users:(...)` 信息。排查端口占用时直接加 `sudo` 更省事。
{{< /accordionItem >}}
{{< accordionItem title="2. 漏加 -n 会把端口翻译成服务名" >}}
和老工具 `netstat` 不同，`ss` 默认并不会对 IP 做反向 DNS 解析（需显式加 `-r` 才会反解主机名），但不加 `-n` 仍会把端口号翻译成 `/etc/services` 里的名称（如 `8080` 变成 `http-alt`、`22` 变成 `ssh`），并把带宽字段转为人类可读单位，不方便按数字端口 grep 或脚本处理。日常排查几乎总是带上 `-n`。
{{< /accordionItem >}}
{{< accordionItem title="3. 过滤表达式里的空格、冒号和状态名格式容易写错" >}}
在 `ss -tn '( sport = :80 or sport = :443 )'` 中，`=` 两侧以及括号 `(` `)` 内侧都必须留空格，端口前的冒号 `:` 不能省略，整段条件建议用单引号包裹。另外 `ss` 状态名使用连字符（如 `state close-wait`、`state time-wait`），写成下划线 `close_wait` 会直接报语法错误。
{{< /accordionItem >}}
{{< accordionItem title="4. ss -lnt 只能看到全连接队列，看不到半连接队列（SYN Queue）上限" >}}
想观察当前处于半连接握手的连接数，使用 `ss -tan state syn-recv | wc -l`，并与内核参数 `net.ipv4.tcp_max_syn_backlog` 及 `min(backlog, somaxconn)` 对照。
{{< /accordionItem >}}
{{< /accordion >}}

关于 `listen()` 半连接/全连接队列、`Recv-Q/Send-Q` 背后的内核缓冲区结构，以及 `TIME_WAIT` 与 `SO_REUSEADDR` 的完整原理，见 [Linux Socket 套接字专题](/posts/linux-socket/)。

需要从应用层核对 HTTP 请求耗时与重定向时，可查阅 [curl 命令指南](/posts/linux-cmd-curl/)；继续深入数据包层、系统调用层或按进程 FD 维度交叉排查时，可配套查看：

{{< article link="/posts/linux-cmd-tcpdump/" showSummary=true >}}

{{< article link="/posts/linux-cmd-strace/" showSummary=true >}}

{{< article link="/posts/linux-cmd-lsof/" showSummary=true >}}

[^1]: RFC 与内核常量中的 TCP 状态使用下划线命名（如 `ESTABLISHED`、`TIME_WAIT`、`CLOSE_WAIT`、`SYN_RECV`），而 `ss` 的输出列与 `state` 过滤器均使用连字符或缩写形式（输出 `ESTAB`、`TIME-WAIT`、`CLOSE-WAIT`、`SYN-RECV`，过滤写 `established`、`time-wait`、`close-wait`、`syn-recv`）。
