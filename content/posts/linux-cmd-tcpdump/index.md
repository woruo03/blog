---
title: "tcpdump 命令指南"
date: 2026-12-02
lastmod: 2026-12-10
description: "Linux 命令行抓包工具 tcpdump 的常用场景与命令速查，涵盖过滤表达式、TCP 标志位抓包、抓包点与防火墙先后关系、生产轮转保存以及 TSO/GSO 巨包解释。"
summary: "tcpdump 命令指南：梳理 AF_PACKET 抓包点与 Netfilter 防火墙顺序、高频 BPF 过滤写法、握手与 RST 定位实战及常见排坑备忘。"
tags: ["Linux", "命令行", "抓包", "TCP", "网络排查"]
categories: ["学习笔记"]
series: ["linux-commands"]
series_order: 8
slug: "linux-cmd-tcpdump"
draft: false
showTableOfContents: true
showZenMode: true
---

`tcpdump` 是 Linux 下最常用的命令行抓包工具。它通过 `libpcap` 打开 `AF_PACKET` 套接字，并把过滤规则编译成内核 BPF 字节码，在内核态筛出目标数据包后交给用户态打印或写入 `.pcap` 文件。当客户端和服务端日志各执一词、连接莫名被 `RST` 重置，或者要核对实际发出去的字节边界时，抓包能直接拿到链路层的事实依据。

{{< badge >}}libpcap / BPF{{< /badge >}} {{< badge >}}AF_PACKET{{< /badge >}}

---

## 一、 常用在什么地方

| 典型场景                     | 解决的问题                                                           | 常见配合工具                  |
| :--------------------------- | :------------------------------------------------------------------- | :---------------------------- |
| **验证 TCP 握手与挥手过程**  | 确认三次握手是否完成、谁先发起 `FIN`、是否存在重传或超时             | `ss`、Wireshark               |
| **定位 `RST` 异常断开来源**  | 排查 `Connection reset by peer` 到底是应用主动断连、内核拒收还是中间设备 | `ss`、`strace`                |
| **核对应用层载荷与分包边界** | 用 `-A` / `-X` 直观查看明文协议帧、TCP 拆包或粘包实际载荷            | `nc`、Wireshark               |
| **界定网络丢包归属**         | 同时在客户端与服务端抓包，判断包是丢在中间网络、本机防火墙还是应用层 | `iptables` / `nft`、`traceroute` |

用 `tcpdump` 排查防火墙或本机网络不通时，需要先清楚它在内核协议栈中的抓包位置：入站抓包在防火墙之前，出站抓包在防火墙之后。

<figure class="not-prose my-6">
<svg class="w-full h-auto" viewBox="0 0 820 342" role="img" aria-label="Linux 网络协议栈中 tcpdump 的 AF_PACKET 抓包点、BPF 过滤器与 Netfilter 防火墙相对位置示意图" xmlns="http://www.w3.org/2000/svg">
  <style>
    .td1 { font-family: ui-sans-serif, system-ui, -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, "Noto Sans SC", sans-serif; }
    .td1 .t-title  { font-size: 15px; font-weight: 700; fill: rgb(var(--color-neutral-800)); }
    .td1 .t-lbl    { font-size: 12.5px; font-weight: 600; fill: rgb(var(--color-neutral-800)); }
    .td1 .t-sub    { font-size: 12px; fill: rgb(var(--color-neutral-500)); }
    .td1 .t-code   { font-size: 12px; font-weight: 600; font-family: ui-monospace, SFMono-Regular, Menlo, Consolas, monospace; fill: rgb(var(--color-neutral-800)); }
    .td1 .t-b      { font-size: 12px; font-weight: 600; fill: #2563eb; }
    .td1 .t-r      { font-size: 13px; font-weight: 700; fill: #dc2626; }
    .td1 .c-panel  { fill: rgba(var(--color-neutral-200), 0.25); stroke: rgb(var(--color-neutral-300)); stroke-width: 1.2; }
    .td1 .c-blue   { fill: rgba(59, 130, 246, 0.14); stroke: #2563eb; stroke-width: 1.5; }
    .td1 .c-green  { fill: rgba(16, 185, 129, 0.14); stroke: #059669; stroke-width: 1.5; }
    .td1 .c-violet { fill: rgba(139, 92, 246, 0.14); stroke: #7c3aed; stroke-width: 1.5; }
    .td1 .c-red    { fill: rgba(239, 68, 68, 0.13);  stroke: #dc2626; stroke-width: 1.5; }
    .td1 .c-amber  { fill: rgba(245, 158, 11, 0.16); stroke: #d97706; stroke-width: 1.5; }
    .td1 .line-n   { stroke: rgb(var(--color-neutral-500)); stroke-width: 1.6; fill: none; }
    .td1 .line-b   { stroke: #2563eb; stroke-width: 1.8; fill: none; }
    html.dark .td1 .t-title  { fill: rgb(var(--color-neutral-100)); }
    html.dark .td1 .t-lbl    { fill: rgb(var(--color-neutral-100)); }
    html.dark .td1 .t-sub    { fill: rgb(var(--color-neutral-400)); }
    html.dark .td1 .t-code   { fill: rgb(var(--color-neutral-100)); }
    html.dark .td1 .t-b      { fill: #60a5fa; }
    html.dark .td1 .t-r      { fill: #f87171; }
    html.dark .td1 .c-panel  { fill: rgba(var(--color-neutral-800), 0.35); stroke: rgb(var(--color-neutral-700)); }
    html.dark .td1 .c-blue   { fill: rgba(59, 130, 246, 0.22); stroke: #60a5fa; }
    html.dark .td1 .c-green  { fill: rgba(16, 185, 129, 0.22); stroke: #34d399; }
    html.dark .td1 .c-violet { fill: rgba(139, 92, 246, 0.24); stroke: #a78bfa; }
    html.dark .td1 .c-red    { fill: rgba(239, 68, 68, 0.22);  stroke: #f87171; }
    html.dark .td1 .c-amber  { fill: rgba(245, 158, 11, 0.22); stroke: #fbbf24; }
    html.dark .td1 .line-n   { stroke: rgb(var(--color-neutral-400)); }
    html.dark .td1 .line-b   { stroke: #60a5fa; }
  </style>
  <defs>
    <marker id="td1-arr-n" viewBox="0 0 10 10" refX="8" refY="5" markerWidth="6" markerHeight="6" orient="auto"><path d="M1,1 L9,5 L1,9 z" fill="rgb(var(--color-neutral-400))"/></marker>
    <marker id="td1-arr-b" viewBox="0 0 10 10" refX="8" refY="5" markerWidth="6" markerHeight="6" orient="auto"><path d="M1,1 L9,5 L1,9 z" fill="#3b82f6"/></marker>
  </defs>
  <g class="td1">
    <text x="410" y="26" text-anchor="middle" class="t-title">tcpdump 抓包点位置：网卡驱动、Netfilter 防火墙与内核 BPF</text>
    <rect x="18" y="46" width="784" height="122" rx="10" class="c-panel"/>
    <text x="34" y="68" class="t-sub">主流量路径（上行箭头为入站 RX，下行箭头为出站 TX）</text>
    <rect x="30" y="82" width="134" height="68" rx="8" class="c-amber"/>
    <text x="97" y="110" text-anchor="middle" class="t-lbl">网卡驱动 (NIC)</text>
    <text x="97" y="131" text-anchor="middle" class="t-sub">RX / TX 队列</text>
    <line x1="164" y1="103" x2="214" y2="103" class="line-n" marker-end="url(#td1-arr-n)"/>
    <text x="189" y="95" text-anchor="middle" class="t-sub">RX</text>
    <line x1="214" y1="131" x2="164" y2="131" class="line-n" marker-end="url(#td1-arr-n)"/>
    <text x="189" y="149" text-anchor="middle" class="t-sub">TX</text>
    <rect x="218" y="82" width="168" height="68" rx="8" class="c-blue"/>
    <text x="302" y="110" text-anchor="middle" class="t-lbl">AF_PACKET 抓包点</text>
    <text x="302" y="131" text-anchor="middle" class="t-sub">旁路克隆 sk_buff</text>
    <line x1="386" y1="103" x2="436" y2="103" class="line-n" marker-end="url(#td1-arr-n)"/>
    <line x1="436" y1="131" x2="386" y2="131" class="line-n" marker-end="url(#td1-arr-n)"/>
    <rect x="440" y="82" width="164" height="68" rx="8" class="c-red"/>
    <text x="522" y="110" text-anchor="middle" class="t-lbl">Netfilter 钩子</text>
    <text x="522" y="131" text-anchor="middle" class="t-sub">iptables / nftables</text>
    <line x1="604" y1="103" x2="648" y2="103" class="line-n" marker-end="url(#td1-arr-n)"/>
    <line x1="648" y1="131" x2="604" y2="131" class="line-n" marker-end="url(#td1-arr-n)"/>
    <rect x="652" y="82" width="138" height="68" rx="8" class="c-green"/>
    <text x="721" y="110" text-anchor="middle" class="t-lbl">协议栈与 Socket</text>
    <text x="721" y="131" text-anchor="middle" class="t-sub">收发缓冲区</text>
    <path d="M302,150 L302,190 L132,190 L132,232" class="line-b" marker-end="url(#td1-arr-b)"/>
    <text x="216" y="182" text-anchor="middle" class="t-b">旁路复制副本</text>
    <rect x="18" y="214" width="458" height="110" rx="10" class="c-panel"/>
    <rect x="34" y="236" width="196" height="66" rx="8" class="c-violet"/>
    <text x="132" y="263" text-anchor="middle" class="t-lbl">内核 BPF 过滤器</text>
    <text x="132" y="284" text-anchor="middle" class="t-code">tcp port 8080</text>
    <line x1="230" y1="269" x2="274" y2="269" class="line-b" marker-end="url(#td1-arr-b)"/>
    <rect x="278" y="236" width="182" height="66" rx="8" class="c-blue"/>
    <text x="369" y="263" text-anchor="middle" class="t-lbl">用户态 tcpdump</text>
    <text x="369" y="284" text-anchor="middle" class="t-sub">实时打印或写 -w .pcap</text>
    <rect x="492" y="214" width="310" height="110" rx="10" class="c-red"/>
    <text x="647" y="242" text-anchor="middle" class="t-r">排障必记：与防火墙的先后顺序</text>
    <text x="647" y="270" text-anchor="middle" class="t-lbl">入站 RX：先被抓包，后经防火墙丢弃</text>
    <text x="647" y="297" text-anchor="middle" class="t-lbl">出站 TX：先经防火墙，被拦则抓不到</text>
  </g>
</svg>
</figure>

---

## 二、 最常用的命令速查

`tcpdump` 命令由“抓包选项 + 末尾 BPF 过滤表达式”组成。先逐个记住常见单选项，再组合到具体网卡和端口规则上。

### 1. 常用单个选项

| 选项                 | 作用说明                                             | 单选项最简示例                           |
| :------------------- | :--------------------------------------------------- | :--------------------------------------- |
| `-i <网卡>`          | 指定监听的网卡名（`any` 抓全部网卡，`lo` 抓本机环回） | `sudo tcpdump -i lo`                     |
| `-n` / `-nn`         | `-n` 不反解主机名，`-nn` 同时不把端口号翻译成服务名  | `sudo tcpdump -nn`                       |
| `-c <包数>`          | 抓满指定数量的数据包后自动退出                       | `sudo tcpdump -c 20`                     |
| `-s <字节>`          | 设置单包截取长度（现代版默认已为 `262144` 字节；`-s 0` 等价完整不截断） | `sudo tcpdump -s 0`                      |
| `-S`                 | 打印绝对 TCP 序列号，而非默认的相对偏移序列号        | `sudo tcpdump -S`                        |
| `-A`                 | 以 ASCII 文本格式打印数据包载荷（适合明文协议）      | `sudo tcpdump -A`                        |
| `-X`                 | 同时以十六进制和 ASCII 打印数据包载荷                | `sudo tcpdump -X`                        |
| `-tt`                | 以 Unix 秒级时间戳（含微秒）打印每条抓包时间         | `sudo tcpdump -tt`                       |
| `-w <文件>`          | 将原始数据包写入 `.pcap` 文件供后续或 Wireshark 分析 | `sudo tcpdump -w /tmp/cap.pcap`          |
| `-r <文件>`          | 离线读取已有 `.pcap` 文件（不需要 `root` 权限）      | `tcpdump -r /tmp/cap.pcap`               |
| `-C <MB>` / `-W <N>` | 轮转保存：单文件达 `MB`（按 `1,000,000` 字节计[^1]）切分，最多保留 `N` 个（生成 `.pcap0`..`N-1`） | `sudo tcpdump -C 50 -W 5 -w /tmp/c.pcap` |
| `-B <KB>`            | 调整内核抓包环形缓冲区大小（单位 KB），减少高流量丢包 | `sudo tcpdump -B 4096`                   |

### 2. 高频组合速查

| 常用命令                                                          | 作用                                              | 典型场景                               |
| :---------------------------------------------------------------- | :------------------------------------------------ | :------------------------------------- |
| `sudo tcpdump -i any -nn port 8080`                               | 监听所有网卡的 8080 端口，不做 DNS 与端口名反解   | 日常快速确认流量是否到达本机           |
| `sudo tcpdump -i lo -nn -S tcp port 8080`                         | 抓本机环回口，`-S` 显示绝对 TCP 序列号            | 本地联调自写 Socket 服务端与客户端     |
| `sudo tcpdump -i any -nn 'host 10.0.0.12 and tcp port 8080'`      | 组合主机的 IP 与端口过滤                          | 屏蔽其他流量干扰，聚焦单台对端         |
| `sudo tcpdump -i any -nn 'tcp[tcpflags] & (tcp-rst\|tcp-fin) != 0'` | 只抓取带 `RST` 或 `FIN` 标志位的异常/断开控制包（仅 IPv4 生效） | 长时间抓包定位偶发断连                 |
| `sudo tcpdump -i any -nn -A -s 0 port 8080`                       | `-A` 以 ASCII 打印载荷，`-s 0` 抓取完整报文不截断 | 查看 HTTP / RESP 等明文协议报文        |
| `sudo tcpdump -i any -nn -X -s 0 port 8080`                       | 同时打印十六进制与 ASCII 转储                     | 核对自定义二进制协议的字节序与长度头   |
| `sudo tcpdump -i eth0 -nn -w /tmp/cap.pcap port 8080`             | 将原始数据包写入 `.pcap` 文件                     | 传回本地用 Wireshark 图形化分析        |
| `tcpdump -nn -r /tmp/cap.pcap 'tcp port 8080'`                    | 离线读取已有 `.pcap` 文件并二次过滤               | 事后复盘，不需要 `root` 权限           |

> [!TIP]- 常用 BPF 过滤表达式速查（建议用单引号包裹防 Shell 解释括号与 `&`）
> | 过滤维度 | 常用写法 | 说明 |
> | :-- | :-- | :-- |
> | **地址与网段** | `host 10.0.0.12`、`src host ...`、`net 10.0.0.0/24` | 区分源/目的方向用 `src` / `dst` |
> | **协议与端口** | `tcp port 443`、`udp port 53`、`portrange 8000-8090` | 不指定协议则同时匹配 TCP 与 UDP |
> | **逻辑组合** | `and` / `or` / `not` 与 `( ... )` | 含括号或 `&` 时务必用单引号包住 |
> | **TCP 标志位（IPv4）** | `'tcp[tcpflags] & (tcp-syn\|tcp-rst) != 0'` | `tcp[...]` 字节偏移仅适用于 IPv4，IPv6 建议 `-w` 后交 Wireshark 过滤 |

---

## 三、 高频实战组合

### 1. 本机环回口（`lo`）观察完整三次握手、收发与四次挥手

调试自己写的 Socket 程序时，开一个终端盯住 `lo` 网卡，再启动客户端和服务端：

```bash
sudo tcpdump -i lo -nn -tt tcp port 8080
```

典型输出（以相对序列号展示）：

```text
1796211201.102314 IP 127.0.0.1.54322 > 127.0.0.1.8080: Flags [S], seq 2918442100, win 65495, options [mss 65495,sackOK,TS val ...], length 0
1796211201.102331 IP 127.0.0.1.8080 > 127.0.0.1.54322: Flags [S.], seq 1044229011, ack 2918442101, win 65483, options [mss 65495,...], length 0
1796211201.102344 IP 127.0.0.1.54322 > 127.0.0.1.8080: Flags [.], ack 1, win 512, length 0
1796211201.102488 IP 127.0.0.1.54322 > 127.0.0.1.8080: Flags [P.], seq 1:6, ack 1, win 512, length 5
1796211201.102509 IP 127.0.0.1.8080 > 127.0.0.1.54322: Flags [.], ack 6, win 512, length 0
1796211201.102612 IP 127.0.0.1.54322 > 127.0.0.1.8080: Flags [F.], seq 6, ack 1, win 512, length 0
1796211201.102655 IP 127.0.0.1.8080 > 127.0.0.1.54322: Flags [F.], seq 1, ack 7, win 512, length 0
1796211201.102668 IP 127.0.0.1.54322 > 127.0.0.1.8080: Flags [.], ack 2, win 512, length 0
```

常见 `Flags` 缩写对照：
- **`[S]`**：`SYN`，发起建连；
- **`[S.]`**：`SYN + ACK`，注意 `.` 表示 `ACK`；
- **`[P.]`**：`PSH + ACK`，携带应用数据并提示协议栈尽快推送给应用；
- **`[F.]`**：`FIN + ACK`，发起半关闭；
- **`[R]` / `[R.]`**：`RST`，强制复位连接。

### 2. 生产环境安全轮转抓包（防止把磁盘打满）

排查线上偶发问题需要长时间抓包时，按以下四步控制磁盘与丢包风险：

{{< steps >}}
{{< step number="1" title="明确网卡与 BPF 过滤条件" >}}
先收窄 `host` / `port` 规则，只在内核态放行目标流量，避免全网卡高吞吐把缓冲区打爆。
{{< /step >}}
{{< step number="2" title="启用 -C / -W 循环轮转保存" >}}
用 `-C` 限制单文件体积（单位为十进制 MB = `1,000,000` 字节）、`-W` 限制保留文件数，防止忘停抓包把磁盘写满。
{{< /step >}}
{{< step number="3" title="停止后核对内核丢包统计" >}}
按 `Ctrl+C` 退出时确认 `packets dropped by kernel` 是否为 `0`；若丢包偏高，用 `-B 4096`（单位 KB）调大内核环形缓冲。
{{< /step >}}
{{< step number="4" title="离线无 root 回放或移交 Wireshark" >}}
注意带 `-W 5` 时输出文件会依次命名为 `.pcap0`～`.pcap4`，离线直接用 `tcpdump -nn -r` 二次过滤即可。
{{< /step >}}
{{< /steps >}}

```bash
# 每个文件最大 50 MB（50,000,000 字节），最多保留 5 个文件循环覆盖（依次生成 service.pcap0 ~ service.pcap4）
sudo tcpdump -i eth0 -nn -C 50 -W 5 -w /tmp/service.pcap 'tcp port 8080'
```

复现完成后按 `Ctrl+C` 停止，确认 `packets dropped by kernel` 后，即可在无 `root` 权限的环境下直接用 `-r` 对具体的轮转分片离线回放与二次过滤：

```bash
tcpdump -nn -r /tmp/service.pcap0 'tcp port 8080'
```

实测离线回放输出示例：

```text
reading from file /tmp/service.pcap0, link-type EN10MB (Ethernet), snapshot length 262144
15:06:40.123456 IP 127.0.0.1.54322 > 127.0.0.1.8080: Flags [S], seq 1000, win 65495, length 0
```

---

## 四、 易错点与排坑备忘

> [!WARNING]
> **抓到入站包不等于本机防火墙已经放行。**
> 如第一部分示意图所示，入站流量先经过 `AF_PACKET` 抓包点，再进入 Netfilter（`iptables` / `nftables`）。即使防火墙把包直接 `DROP` 了，`tcpdump` 照样能抓到它。遇到“抓到了 `SYN` 却永远没有 `SYN-ACK` 回包”时，先查服务是否真在监听该地址，再查防火墙规则与 `rp_filter` 反向路径校验。

{{< accordion mode="collapse" separated="true" >}}
{{< accordionItem title="1. 务必加 -nn，避免 DNS 反解拖慢显示并污染抓包" open="true" >}}
不加 `-nn` 时 `tcpdump` 会尝试反解主机名和服务名，不仅在 DNS 不通时严重拖慢显示，还会产生额外的 53 端口 DNS 查询流量污染抓包结果。
{{< /accordionItem >}}
{{< accordionItem title="2. 看到超过 MTU（1500 字节）的大包不必惊慌" >}}
现代网卡默认开启 TSO / GSO（发送分段卸载）和 GRO（接收聚合卸载）。抓包点位于网卡驱动切包之前、聚合之后，看到 `length 4344` 甚至上万字节的 TCP 段属于正常现象，并不代表物理链路真的发出了超长帧。
{{< /accordionItem >}}
{{< accordionItem title="3. -i any 的局限：无混杂模式且看不到原始 MAC 头" >}}
使用 `-i any` 时无法开启混杂模式，且链路层头部会变成 Linux Cooked Capture（`SLL`），看不到原始以太网 MAC 地址。排查二层 ARP 或跨机房 MAC 转发问题时，应指定具体网卡（如 `-i eth0`）。
{{< /accordionItem >}}
{{< accordionItem title="4. -w 写入普通目录报 Permission denied" >}}
部分发行版（如 Ubuntu 的 AppArmor 配置或默认降权策略）会让 `tcpdump` 在打开网卡后切换为低权限用户写入文件，写到 `/root` 或宿主私有目录可能被拒。直接写到 `/tmp/` 通常最省事。
{{< /accordionItem >}}
{{< /accordion >}}

要了解抓到的 `SYN` / `ACK` / `FIN` / `RST` 如何与 `connect()`、`listen()`、`accept()`、`shutdown()`、`close()` 一一对应，见 [Linux Socket 套接字专题](/posts/linux-socket/)；排查应用层 HTTP 请求耗时与重定向、内核连接表或用户态系统调用现场，可配合查阅 [curl 命令指南](/posts/linux-cmd-curl/)、[ss 命令指南](/posts/linux-cmd-ss/) 与 [strace 命令指南](/posts/linux-cmd-strace/)。

[^1]: 参见 `man 8 tcpdump`：`-C <file_size>` 的单位是十进制百万字节（`1,000,000` bytes）而非二进制 MiB（`1,048,576` bytes）；同时配合 `-W <count>` 轮转时，实际写入的文件名会自动追加 `0` 到 `count-1` 的数字后缀。
