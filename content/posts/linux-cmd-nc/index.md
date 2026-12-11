---
title: "nc 命令指南"
date: 2026-12-10
lastmod: 2026-12-10
description: "Linux 网络调试与原始字节流传输工具 nc（Netcat / Ncat）的常用场景与命令速查，涵盖客户端与监听端双模式数据通路、TCP 半关闭与退出控制、单选项与高频组合速查、Ncat/OpenBSD/BusyBox 三大变体差异、原始 HTTP 报文与十六进制抓包、临时文件传输、UDS/UDP 调试以及安全排坑。"
summary: "nc 命令指南：梳理 nc 标准输入输出与 TCP/UDP/UDS Socket 的双向桥接及半关闭机制，按单选项到组合拆解常用参数并对照 Ncat/OpenBSD/BusyBox 差异，结合本机 Ncat 7.92 实测演示四步协议排障、tar 管道传文件、UDP/UDS 调试与常见踩坑。"
tags: ["Linux", "命令行", "网络排查", "TCP/UDP", "nc"]
categories: ["学习笔记"]
series: ["linux-commands"]
series_order: 14
slug: "linux-cmd-nc"
draft: false
showTableOfContents: true
showZenMode: true
---

`nc`（Netcat）的作用很直接：把进程的标准输入输出直接接到一条 TCP、UDP 或 Unix Domain Socket 连接上，不解析也不改写应用层协议。排查某个端口通不通、手工拼装原始文本报文、临时起一个收包测试桩，或者在没有配置 `scp` 的内网机器间急传目录，都可以用它完成。本文示例基于本机默认的 {{< badge >}}Ncat 7.92{{< /badge >}}（Fedora / RHEL 系）实测，并对照标出 Debian / Ubuntu / macOS 常见的 {{< badge >}}OpenBSD nc{{< /badge >}} 与容器常见 {{< badge >}}BusyBox nc{{< /badge >}} 差异[^1]。

---

## 一、 常用在什么地方

| 典型场景                   | 解决的问题                                                           | 常见配合工具                      |
| :------------------------- | :------------------------------------------------------------------- | :-------------------------------- |
| **端口连通性与防火墙定界** | 用 `-zv` 绕过应用层直接测试 TCP 三次握手，区分服务未启动、防火墙丢包或业务报错 | `ss`、`tcpdump`、`nmap`           |
| **手工调试原始文本协议**   | 直接收发 HTTP/1.1、SMTP、Redis RESP 或自定义行协议报文，核对原始字节 | `printf`、`xxd`、`curl`           |
| **临时监听桩与请求抓包**   | 用 `-l` 秒级拉起一个监听端，直接打印客户端发来的原始请求头与负载     | `curl`、`tee`                     |
| **内网临时点对点传文件**   | 机器之间未配 SSH 密钥或仅开放单个临时端口时，经管道直传 `tar` 压缩流 | `tar`、`pv`、`sha256sum`          |
| **UDP 与本机 UDS 调试**    | 发送原始 UDP 数据报，或直连 `/var/run/*.sock` 调试本机守护进程套接字 | `ss -x`、`lsof -U`、`socat`       |

使用 `nc` 时最容易困惑的两件事——为什么 `-v` 日志不会弄脏管道里传的文件，以及为什么把数据塞进管道后 `nc` 有时停着不退出——都可以从它的字节流桥接与 TCP 半关闭机制看明白：

<figure class="not-prose my-6">
<svg class="w-full h-auto" viewBox="0 0 820 398" role="img" aria-label="nc 客户端与监听端双角色字节流桥接示意图，展示 stdin、stdout 与 stderr 分流以及 TCP 半关闭和空闲超时退出机制" xmlns="http://www.w3.org/2000/svg">
  <style>
    .nc1 { font-family: ui-sans-serif, system-ui, -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, "Noto Sans SC", sans-serif; }
    .nc1 .t-title { font-size: 15px; font-weight: 700; fill: rgb(var(--color-neutral-800)); }
    .nc1 .t-lbl   { font-size: 13px; font-weight: 600; fill: rgb(var(--color-neutral-800)); }
    .nc1 .t-sub   { font-size: 12px; fill: rgb(var(--color-neutral-500)); }
    .nc1 .t-code  { font-size: 12px; font-weight: 600; font-family: ui-monospace, SFMono-Regular, Menlo, Consolas, monospace; fill: rgb(var(--color-neutral-800)); }
    .nc1 .t-b     { font-size: 12px; font-weight: 600; fill: #2563eb; }
    .nc1 .t-g     { font-size: 12px; font-weight: 600; fill: #059669; }
    .nc1 .t-v     { font-size: 13px; font-weight: 700; fill: #7c3aed; }
    .nc1 .t-a     { font-size: 12px; font-weight: 600; fill: #d97706; }
    .nc1 .t-a2    { font-size: 13px; font-weight: 700; fill: #d97706; }
    .nc1 .t-g2    { font-size: 13px; font-weight: 700; fill: #059669; }
    .nc1 .c-panel { fill: rgba(var(--color-neutral-200), 0.25); stroke: rgb(var(--color-neutral-300)); stroke-width: 1.2; }
    .nc1 .c-sub   { fill: rgba(var(--color-neutral-100), 0.55); stroke: rgb(var(--color-neutral-300)); stroke-width: 1; }
    .nc1 .c-blue  { fill: rgba(59, 130, 246, 0.14); stroke: #2563eb; stroke-width: 1.5; }
    .nc1 .c-amber { fill: rgba(245, 158, 11, 0.16); stroke: #d97706; stroke-width: 1.5; }
    .nc1 .c-green { fill: rgba(16, 185, 129, 0.14); stroke: #059669; stroke-width: 1.5; }
    .nc1 .c-violet{ fill: rgba(139, 92, 246, 0.14); stroke: #7c3aed; stroke-width: 1.5; }
    .nc1 .line-b  { stroke: #2563eb; stroke-width: 1.8; fill: none; }
    .nc1 .line-g  { stroke: #059669; stroke-width: 1.8; fill: none; }
    html.dark .nc1 .t-title { fill: rgb(var(--color-neutral-100)); }
    html.dark .nc1 .t-lbl   { fill: rgb(var(--color-neutral-100)); }
    html.dark .nc1 .t-sub   { fill: rgb(var(--color-neutral-400)); }
    html.dark .nc1 .t-code  { fill: rgb(var(--color-neutral-100)); }
    html.dark .nc1 .t-b     { fill: #60a5fa; }
    html.dark .nc1 .t-g     { fill: #34d399; }
    html.dark .nc1 .t-v     { fill: #a78bfa; }
    html.dark .nc1 .t-a     { fill: #fbbf24; }
    html.dark .nc1 .t-a2    { fill: #fbbf24; }
    html.dark .nc1 .t-g2    { fill: #34d399; }
    html.dark .nc1 .c-panel { fill: rgba(var(--color-neutral-800), 0.35); stroke: rgb(var(--color-neutral-700)); }
    html.dark .nc1 .c-sub   { fill: rgba(var(--color-neutral-900), 0.45); stroke: rgb(var(--color-neutral-600)); }
    html.dark .nc1 .c-blue  { fill: rgba(59, 130, 246, 0.22); stroke: #60a5fa; }
    html.dark .nc1 .c-amber { fill: rgba(245, 158, 11, 0.22); stroke: #fbbf24; }
    html.dark .nc1 .c-green { fill: rgba(16, 185, 129, 0.22); stroke: #34d399; }
    html.dark .nc1 .c-violet{ fill: rgba(139, 92, 246, 0.24); stroke: #a78bfa; }
    html.dark .nc1 .line-b  { stroke: #60a5fa; }
    html.dark .nc1 .line-g  { stroke: #34d399; }
  </style>
  <defs>
    <marker id="nc1-arr-b" viewBox="0 0 10 10" refX="8" refY="5" markerWidth="6" markerHeight="6" orient="auto"><path d="M1,1 L9,5 L1,9 z" fill="#3b82f6"/></marker>
    <marker id="nc1-arr-g" viewBox="0 0 10 10" refX="8" refY="5" markerWidth="6" markerHeight="6" orient="auto"><path d="M1,1 L9,5 L1,9 z" fill="#10b981"/></marker>
  </defs>
  <g class="nc1">
    <text x="410" y="26" text-anchor="middle" class="t-title">nc 双角色字节流桥接与 TCP 半关闭（EOF）机制</text>
    <rect x="18" y="42" width="784" height="206" rx="10" class="c-panel"/>
    <text x="34" y="64" class="t-sub">双模式对称桥接：把本地 stdin / stdout 直接挂到 Socket；-v 诊断日志固定走 stderr，不污染数据流</text>
    <rect x="30" y="78" width="242" height="156" rx="8" class="c-blue"/>
    <text x="151" y="101" text-anchor="middle" class="t-lbl">客户端模式（主动建连）</text>
    <text x="151" y="120" text-anchor="middle" class="t-code">nc 127.0.0.1 8080</text>
    <rect x="42" y="132" width="218" height="26" rx="5" class="c-sub"/>
    <text x="151" y="149" text-anchor="middle" class="t-sub">stdin (fd 0) → 写入发送流</text>
    <rect x="42" y="164" width="218" height="26" rx="5" class="c-sub"/>
    <text x="151" y="181" text-anchor="middle" class="t-sub">stdout (fd 1) ← 读取回包流</text>
    <text x="151" y="218" text-anchor="middle" class="t-a">stderr (fd 2) 独立输出 -v 日志</text>
    <line x1="272" y1="145" x2="322" y2="145" class="line-b" marker-end="url(#nc1-arr-b)"/>
    <text x="298" y="137" text-anchor="middle" class="t-b">发送</text>
    <line x1="324" y1="177" x2="274" y2="177" class="line-g" marker-end="url(#nc1-arr-g)"/>
    <text x="298" y="195" text-anchor="middle" class="t-g">回包</text>
    <rect x="324" y="94" width="172" height="122" rx="8" class="c-amber"/>
    <text x="410" y="120" text-anchor="middle" class="t-lbl">内核 Socket 通道</text>
    <text x="410" y="144" text-anchor="middle" class="t-sub">TCP（默认字节流）</text>
    <text x="410" y="164" text-anchor="middle" class="t-sub">UDP（-u 数据报）</text>
    <text x="410" y="184" text-anchor="middle" class="t-sub">UDS（-U 本地套接字）</text>
    <text x="410" y="204" text-anchor="middle" class="t-sub">透传原始字节不改写</text>
    <line x1="496" y1="145" x2="546" y2="145" class="line-b" marker-end="url(#nc1-arr-b)"/>
    <text x="522" y="137" text-anchor="middle" class="t-b">到达</text>
    <line x1="548" y1="177" x2="498" y2="177" class="line-g" marker-end="url(#nc1-arr-g)"/>
    <text x="522" y="195" text-anchor="middle" class="t-g">返回</text>
    <rect x="548" y="78" width="242" height="156" rx="8" class="c-green"/>
    <text x="669" y="101" text-anchor="middle" class="t-lbl">监听模式（临时服务端）</text>
    <text x="669" y="120" text-anchor="middle" class="t-code">nc -l 127.0.0.1 8080</text>
    <rect x="560" y="132" width="218" height="26" rx="5" class="c-sub"/>
    <text x="669" y="149" text-anchor="middle" class="t-sub">stdout (fd 1) ← 打印收到字节</text>
    <rect x="560" y="164" width="218" height="26" rx="5" class="c-sub"/>
    <text x="669" y="181" text-anchor="middle" class="t-sub">stdin (fd 0) → 发回响应字节</text>
    <text x="669" y="218" text-anchor="middle" class="t-a">默认接 1 次即退；加 -k 持续监听</text>
    <rect x="18" y="264" width="784" height="120" rx="10" class="c-panel"/>
    <text x="34" y="286" class="t-sub">TCP 半关闭与退出控制（Ncat 行为）：管道输入结束后，如何决定何时断开连接</text>
    <rect x="30" y="300" width="240" height="72" rx="8" class="c-violet"/>
    <text x="150" y="323" text-anchor="middle" class="t-v">默认行为（半关闭）</text>
    <text x="150" y="343" text-anchor="middle" class="t-sub">stdin 遇 EOF 发 TCP FIN</text>
    <text x="150" y="361" text-anchor="middle" class="t-sub">仍等待对端关连接才退出</text>
    <rect x="290" y="300" width="240" height="72" rx="8" class="c-amber"/>
    <text x="410" y="323" text-anchor="middle" class="t-a2">-i 空闲超时（Ncat）</text>
    <text x="410" y="343" text-anchor="middle" class="t-sub">读完回包后空闲满时断开</text>
    <text x="410" y="361" text-anchor="middle" class="t-sub">超时退出码为 1（脚本留心）</text>
    <rect x="550" y="300" width="240" height="72" rx="8" class="c-green"/>
    <text x="670" y="323" text-anchor="middle" class="t-g2">--send-only 发完即退</text>
    <text x="670" y="343" text-anchor="middle" class="t-sub">忽略对端响应直接关连接</text>
    <text x="670" y="361" text-anchor="middle" class="t-sub">适合 tar 管道单向推送</text>
  </g>
</svg>
</figure>

---

## 二、 最常用的命令速查

`nc` 的单字母选项可以合并连写（例如 `-zv` 等价于 `-z -v`，`-lkv` 等价于 `-l -k -v`）。新手建议先认清每个单选项的作用和所属变体，再看后面的高频组合。

### 1. 常用单个选项

| 选项                          | 作用说明                                                               | 单选项最简示例                                 |
| :---------------------------- | :--------------------------------------------------------------------- | :--------------------------------------------- |
| `-l` / `--listen`             | 切换为监听模式，绑定端口等待对端连入（不写绑定 IP 默认监听全部网卡）   | `nc -l 127.0.0.1 18080`                        |
| `-k` / `--keep-open`          | 配合 `-l` 使用，接完一个连接后不退出，继续接受后续及并发连接           | `nc -l -k 127.0.0.1 18080`                     |
| `-z`                          | 零 I/O 模式，只测试端口连通性并立即断开，不读 `stdin`                  | `nc -z 127.0.0.1 18080`                        |
| `-v` / `--verbose`            | 输出连接、监听、收发字节数等诊断信息到 `stderr`（可叠加 `-vv` 更详细） | `nc -v 127.0.0.1 18080`                        |
| `-n` / `--nodns`              | 禁用 DNS 正反向解析，要求目标地址写纯数字 IP，避免解析拖慢探测         | `nc -n 127.0.0.1 18080`                        |
| `-u` / `--udp`                | 改用 UDP 协议（默认 TCP）                                              | `nc -u 127.0.0.1 18085`                        |
| `-U` / `--unixsock`           | 改用本地 Unix Domain Socket 文件路径而非 IP 与端口                     | `nc -U /tmp/demo.sock`                         |
| `-4` / `-6`                   | 强制只使用 IPv4（`-4`）或 IPv6（`-6`）                                 | `nc -4 127.0.0.1 18080`                        |
| `-w <时间>` / `--wait`        | 建连超时（Ncat 支持 `500ms`/`2s`；OpenBSD 下同时控制空闲超时）         | `nc -w 2 127.0.0.1 18080`                      |
| `-i <时间>` / `--idle-timeout`| Ncat：读写空闲超时；**注意 OpenBSD `nc` 中 `-i` 是发包行间隔**         | `nc -i 1 127.0.0.1 18087`                      |
| `-C` / `--crlf`               | 发送时自动把换行 `\n`（LF）转成 `\r\n`（CRLF），手敲 HTTP/SMTP 必备    | `nc -C 127.0.0.1 18083`                        |
| `-p <端口>` / `-s <地址>`     | 指定客户端源端口（`-p`）或源出口 IP（`-s`，不影响 `-l` 绑定）          | `nc -s 127.0.0.1 127.0.0.1 18080`              |
| `-o <文件>` / `-x <文件>`     | Ncat 专有：将原始会话数据（`-o`）或十六进制对照转储（`-x`）写入文件    | `nc -x session.hex 127.0.0.1 18083`            |
| `--send-only` / `--recv-only` | Ncat 专有：只发不收并在 `stdin` EOF 时退出，或只收不发                 | `nc --send-only 127.0.0.1 18084 < data.bin`    |
| `--allow <地址>` / `--ssl`    | Ncat 专有：限制允许连入的来源 IP（`--allow`）或启用 TLS 加密（`--ssl`）| `nc -l --allow 127.0.0.1 127.0.0.1 18080`      |

### 2. 高频组合速查

| 常用命令                                                                     | 作用                                                              | 典型场景                           |
| :--------------------------------------------------------------------------- | :---------------------------------------------------------------- | :--------------------------------- |
| `nc -zv -w 2 127.0.0.1 18080`                                                | 零 I/O 探测 TCP 端口（`-z`），2 秒建连超时（`-w`）并打印结果（`-v`） | 排查端口是否监听及防火墙是否放行   |
| `nc -z -w 2 127.0.0.1 18080 && echo UP`                                      | 静默探测，只按退出码 `0`/非 `0` 分支                              | 写进健康检查与启动等待脚本         |
| `nc -zvn -w 2 10.0.1.12 5432`                                                | 跳过 DNS 解析（`-n`）直连目标 IP 探测端口                         | 内网无 DNS 或 DNS 故障时快速定位   |
| `nc -lv 127.0.0.1 18082`                                                     | 仅在本机回环起临时单次监听桩，打印收到的原始字节                  | 抓取客户端实际发出的请求原文       |
| `nc -lkv 127.0.0.1 18082`                                                    | 持续监听（`-k`），接完一个连接后不退出                            | 配合多次重复压测或手工验证         |
| `printf 'GET /health HTTP/1.1\nHost: localhost\n\n' \| nc -C -w 2 127.0.0.1 18083` | 自动补齐 `\r\n`（`-C`）发送原始 HTTP/1.1 请求                     | 无 `curl` 环境或排查严格 CRLF 服务 |
| `nc -C -w 2 -x session.hex 127.0.0.1 18083`                                  | 交互发包的同时把双向原始字节转储为十六进制文件                    | 核查换行符、BOM 或不可见控制字符   |
| `nc -zvu -w 1 127.0.0.1 18085`                                               | 发送 UDP 探测包（`-u`）观察是否收到 ICMP 端口不可达               | 初步排查本机或同网段 UDP 服务      |
| `nc -lU /tmp/demo.sock` 与 `nc -U --send-only /tmp/demo.sock`                | 分别监听与连接本地 Unix Domain Socket                             | 调试本地 `.sock` 守护进程通信      |
| `tar -czf - cfg \| nc -w 3 --send-only 127.0.0.1 18084`                      | 把打包压缩流直接送入 TCP 管道，发完自动断开                       | 内网无 SSH 场景下点对点传目录      |

### 3. 三大主流 `nc` 变体差异对照（Ncat / OpenBSD / BusyBox）

同样敲 `nc`，在 Fedora/RHEL、Ubuntu/macOS 和 Alpine 容器里跑的往往是完全不同的程序。照搬另一套系统的参数（尤其是 `-i`、端口段和 `-q`）是日常最常见的踩坑来源：

<figure class="not-prose my-6">
<svg class="w-full h-auto" viewBox="0 0 820 320" role="img" aria-label="Nmap Ncat、OpenBSD netcat 与 BusyBox nc 三大主流变体在超时与 EOF 控制、端口扫描能力以及安全兼容策略上的对比矩阵" xmlns="http://www.w3.org/2000/svg">
  <style>
    .nc2 { font-family: ui-sans-serif, system-ui, -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, "Noto Sans SC", sans-serif; }
    .nc2 .t-title { font-size: 15px; font-weight: 700; fill: rgb(var(--color-neutral-800)); }
    .nc2 .t-head  { font-size: 13px; font-weight: 700; fill: rgb(var(--color-neutral-800)); }
    .nc2 .t-lbl   { font-size: 12.5px; font-weight: 600; fill: rgb(var(--color-neutral-800)); }
    .nc2 .t-sub   { font-size: 12px; fill: rgb(var(--color-neutral-500)); }
    .nc2 .t-b     { font-size: 12.5px; font-weight: 700; fill: #2563eb; }
    .nc2 .t-g     { font-size: 12.5px; font-weight: 700; fill: #059669; }
    .nc2 .t-a     { font-size: 12.5px; font-weight: 700; fill: #d97706; }
    .nc2 .c-hdr   { fill: rgba(var(--color-neutral-200), 0.72); stroke: rgb(var(--color-neutral-400)); stroke-width: 1.2; }
    .nc2 .c-blue  { fill: rgba(59, 130, 246, 0.14); stroke: #2563eb; stroke-width: 1.4; }
    .nc2 .c-green { fill: rgba(16, 185, 129, 0.14); stroke: #059669; stroke-width: 1.4; }
    .nc2 .c-amber { fill: rgba(245, 158, 11, 0.16); stroke: #d97706; stroke-width: 1.4; }
    html.dark .nc2 .t-title { fill: rgb(var(--color-neutral-100)); }
    html.dark .nc2 .t-head  { fill: rgb(var(--color-neutral-100)); }
    html.dark .nc2 .t-lbl   { fill: rgb(var(--color-neutral-100)); }
    html.dark .nc2 .t-sub   { fill: rgb(var(--color-neutral-400)); }
    html.dark .nc2 .t-b     { fill: #60a5fa; }
    html.dark .nc2 .t-g     { fill: #34d399; }
    html.dark .nc2 .t-a     { fill: #fbbf24; }
    html.dark .nc2 .c-hdr   { fill: rgba(var(--color-neutral-700), 0.7); stroke: rgb(var(--color-neutral-500)); }
    html.dark .nc2 .c-blue  { fill: rgba(59, 130, 246, 0.22); stroke: #60a5fa; }
    html.dark .nc2 .c-green { fill: rgba(16, 185, 129, 0.22); stroke: #34d399; }
    html.dark .nc2 .c-amber { fill: rgba(245, 158, 11, 0.22); stroke: #fbbf24; }
  </style>
  <g class="nc2">
    <text x="410" y="26" text-anchor="middle" class="t-title">三大主流 nc 变体核心差异对照：超时、扫描与安全策略</text>
    <rect x="18" y="42" width="164" height="30" rx="6" class="c-hdr"/>
    <text x="100" y="61" text-anchor="middle" class="t-head">实现与常见系统</text>
    <rect x="192" y="42" width="194" height="30" rx="6" class="c-hdr"/>
    <text x="289" y="61" text-anchor="middle" class="t-head">超时与 EOF 控制</text>
    <rect x="396" y="42" width="204" height="30" rx="6" class="c-hdr"/>
    <text x="498" y="61" text-anchor="middle" class="t-head">端口探测与特色能力</text>
    <rect x="610" y="42" width="192" height="30" rx="6" class="c-hdr"/>
    <text x="706" y="61" text-anchor="middle" class="t-head">安全策略与兼容注意</text>
    <rect x="18" y="82" width="164" height="68" rx="8" class="c-blue"/>
    <text x="100" y="109" text-anchor="middle" class="t-b">Nmap Ncat</text>
    <text x="100" y="132" text-anchor="middle" class="t-sub">Fedora / RHEL / Rocky</text>
    <rect x="192" y="82" width="194" height="68" rx="8" class="c-blue"/>
    <text x="289" y="109" text-anchor="middle" class="t-lbl">-w 建连 · -i 空闲超时</text>
    <text x="289" y="132" text-anchor="middle" class="t-sub">--send-only 发完即退</text>
    <rect x="396" y="82" width="204" height="68" rx="8" class="c-blue"/>
    <text x="498" y="109" text-anchor="middle" class="t-lbl">仅单端口（无端口段）</text>
    <text x="498" y="132" text-anchor="middle" class="t-sub">支持 --ssl / -x / --allow</text>
    <rect x="610" y="82" width="192" height="68" rx="8" class="c-blue"/>
    <text x="706" y="109" text-anchor="middle" class="t-lbl">保留 -c / -e 执行选项</text>
    <text x="706" y="132" text-anchor="middle" class="t-sub">切勿对公网裸露监听</text>
    <rect x="18" y="160" width="164" height="68" rx="8" class="c-green"/>
    <text x="100" y="187" text-anchor="middle" class="t-g">OpenBSD netcat</text>
    <text x="100" y="210" text-anchor="middle" class="t-sub">Debian/Ubuntu/macOS</text>
    <rect x="192" y="160" width="194" height="68" rx="8" class="c-green"/>
    <text x="289" y="187" text-anchor="middle" class="t-lbl">-w 兼管建连与空闲</text>
    <text x="289" y="210" text-anchor="middle" class="t-sub">-i 发包间隔 · -N 关写端</text>
    <rect x="396" y="160" width="204" height="68" rx="8" class="c-green"/>
    <text x="498" y="187" text-anchor="middle" class="t-lbl">支持 8000-8005 端口段</text>
    <text x="498" y="210" text-anchor="middle" class="t-sub">支持 -C / -U / HTTP 代理</text>
    <rect x="610" y="160" width="192" height="68" rx="8" class="c-green"/>
    <text x="706" y="187" text-anchor="middle" class="t-lbl">已移除 -e / -c 选项</text>
    <text x="706" y="210" text-anchor="middle" class="t-sub">-q 仅限 Debian/Ubuntu</text>
    <rect x="18" y="238" width="164" height="68" rx="8" class="c-amber"/>
    <text x="100" y="265" text-anchor="middle" class="t-a">BusyBox nc</text>
    <text x="100" y="288" text-anchor="middle" class="t-sub">Alpine / 精简容器</text>
    <rect x="192" y="238" width="194" height="68" rx="8" class="c-amber"/>
    <text x="289" y="265" text-anchor="middle" class="t-lbl">多仅提供基础 -w 超时</text>
    <text x="289" y="288" text-anchor="middle" class="t-sub">缺少 -i / --send-only</text>
    <rect x="396" y="238" width="204" height="68" rx="8" class="c-amber"/>
    <text x="498" y="265" text-anchor="middle" class="t-lbl">多仅留 -l -p -z -u</text>
    <text x="498" y="288" text-anchor="middle" class="t-sub">通常无 -k / -U / -C / TLS</text>
    <rect x="610" y="238" width="192" height="68" rx="8" class="c-amber"/>
    <text x="706" y="265" text-anchor="middle" class="t-lbl">参数随编译选项裁剪</text>
    <text x="706" y="288" text-anchor="middle" class="t-sub">先查 nc -h 再写脚本</text>
  </g>
</svg>
</figure>

拿到一台陌生服务器或容器时，先花两秒确认当前 `nc` 属于哪一系，能省去大量无效试错：

{{< tabs >}}
{{< tab label="Nmap Ncat（Fedora/RHEL 实测）" >}}
在 Fedora、RHEL、Rocky、AlmaLinux 上，`/usr/bin/nc` 通常经 `/etc/alternatives/nc` 链接到 `/usr/bin/ncat`，支持 `--version` 直接查看版本：

```bash
nc --version
```

```text
Ncat: Version 7.92 ( https://nmap.org/ncat )
```

需要特别留意的两点本机实测差异：
- **不支持 `8000-8005` 端口段**：直接传范围会退出码 `2` 报错（见下文实战第一步），批量探活改用 Shell `for` 循环或 `nmap`。
- **内置多项工程增强**：支持 `--ssl`（原生加密通道）、`--allow`/`--deny`（访问白名单）、`-x`（十六进制会话转储）以及 `500ms`/`2s` 毫秒级时间单位。
{{< /tab >}}
{{< tab label="OpenBSD netcat（Debian/Ubuntu/macOS）" >}}
Ubuntu / Debian（`netcat-openbsd` 包）与 macOS 自带的 `nc` 属于 OpenBSD 分支，不支持 `--version`，执行 `nc -h` 的首行通常带有 `OpenBSD netcat` 或仅打印 `usage: nc [-46...]`。

- **支持端口范围**：可直接执行 `nc -zv -w 2 127.0.0.1 8000-8005` 连续探测多个端口。
- **超时与 EOF 参数不同**：`-w <秒>` 同时控制建连与读写空闲超时；`-i <秒>` 是发送每行数据之间的延时（**不是空闲超时**）；`-N` 在 `stdin` EOF 时发送 TCP FIN（Debian/Ubuntu 补丁版额外提供 `-q <秒>`，发完后等若干秒退出，但 macOS 和 Ncat 均无 `-q`）。
- **默认无 `-e`/`-c`**：OpenBSD 维护者出于安全原因主动移除了直接挂载程序执行的功能。
{{< /tab >}}
{{< tab label="BusyBox nc（Alpine / 精简镜像）" >}}
Alpine Linux 等精简容器里自带的 `nc` 是 BusyBox 集成的轻量版本，编译裁剪后通常只保留最核心的连接、监听与基础探测能力：

- 常用写法应尽量收敛到最基础的 `nc -z -w 2 host port` 与 `nc -l -p 8080`。
- 若容器内需要 `-k`、`-U`、`-C`、`--ssl` 或完整超时语义，可在调试镜像里显式安装 `nmap-ncat` 或 `netcat-openbsd`（如 `apk add netcat-openbsd`）。
{{< /tab >}}
{{< /tabs >}}

> [!TIP]- 展开速查：`nc` 常见退出码、时间单位与 `stderr` 分流规律
> - **退出码**：在本机 Ncat 7.92 实测中，`nc -z` 建连成功返回 `0`，`Connection refused` 或建连/空闲超时返回 `1`，非法端口或错误选项返回 `2`。
> - **时间单位**：Ncat 的 `-w` 与 `-i` 默认单位为秒，同时支持显式后缀 `ms`、`s`、`m`、`h`（例如 `-w 500ms`）；OpenBSD `nc` 的 `-w` 只接受整数秒，跨平台脚本应统一写整数秒。
> - **`stdout` 与 `stderr` 隔离**：`-v` 打出的 `Ncat: Connected to ...` / `Connection refused.` 等状态行全部走 `stderr`（fd 2），网络对端发来的原始负载走 `stdout`（fd 1）。因此 `nc -v host port > out.bin` 不会把提示文字写进 `out.bin`；若脚本要把 `-v` 状态日志送给 `grep`，需先 `2>&1`。

---

## 三、 高频实战组合

### 1. 四步定位端口连通性与原始协议报文

排查“服务明明起了但客户端连不上/报 400”这类问题时，可以按从传输层到应用层原文的顺序分四步收窄范围（以下输出均在本机 `127.0.0.1` + Ncat 7.92 实测采集）：

{{< steps >}}
{{< step number="1" title="先探端口通不通，核对退出码与批量循环" >}}
用 `-zv -w 2` 验证开放端口与未监听端口的差异。可以看到端口监听正常时返回 `0`，未监听时内核立刻回 `RST` 报 `Connection refused` 并返回 `1`：

```bash
nc -zv -w 2 127.0.0.1 18080; echo "exit=$?"
```

```text
Ncat: Version 7.92 ( https://nmap.org/ncat )
Ncat: Connected to 127.0.0.1:18080.
Ncat: 0 bytes sent, 0 bytes received in 0.00 seconds.
exit=0
```

```bash
nc -zv -w 2 127.0.0.1 18081; echo "exit=$?"
```

```text
Ncat: Version 7.92 ( https://nmap.org/ncat )
Ncat: Connection refused.
exit=1
```

在 Ncat 上直接传端口范围会报错退出 `2`，需要连续检查几个端口时用 Bash `for` 循环，写法在 Ncat、OpenBSD 与 BusyBox 上全部通用：

```bash
# Ncat 不支持端口段语法
nc -zv -w 1 127.0.0.1 18080-18082; echo "exit=$?"
# Ncat: Version 7.92 ( https://nmap.org/ncat )
# Ncat: Invalid port number "18080-18082". QUITTING.
# exit=2

# 跨平台通用的批量端口探测写法
for p in 18080 18081 18082; do
    if nc -z -w 1 127.0.0.1 "$p"; then
        echo "$p: OPEN"
    else
        echo "$p: CLOSED"
    fi
done
```

```text
18080: OPEN
18081: CLOSED
18082: CLOSED
```
{{< /step >}}
{{< step number="2" title="起临时监听桩，接住客户端发出的原始请求" >}}
怀疑客户端代码拼错了 Header、少带了 Host 或多发了奇怪字节时，直接用 `nc -lv 127.0.0.1 18082` 占住一个本地调试端口，把客户端目标指过来，就能一眼看到完整原文：

```bash
# 终端 A：仅绑定本机回环监听，--recv-only 收到并等对端断开即退出
nc -lv --recv-only 127.0.0.1 18082
```

```text
Ncat: Version 7.92 ( https://nmap.org/ncat )
Ncat: Listening on 127.0.0.1:18082
Ncat: Connection from 127.0.0.1.
Ncat: Connection from 127.0.0.1:54536.
GET /api/ping HTTP/1.1
Host: 127.0.0.1:18082
User-Agent: probe/1.0
Accept: */*
```
{{< /step >}}
{{< step number="3" title="手工发原始 HTTP/1.1 报文，验证 -C（CRLF）差异" >}}
HTTP/1.1、SMTP、Redis RESP 等文本协议都要求用 `\r\n`（CRLF）作行结束符，而 Linux 终端或普通 `printf '\n'` 发出的只有 `\n`（LF）。下面对同一个严格校验 CRLF 的本机 HTTP 服务分别测试不加 `-C` 与加 `-C`：

```bash
# 不加 -C：只发 \n，被严格解析器直接拒掉
printf 'GET /health HTTP/1.1\nHost: localhost\n\n' | nc -w 2 127.0.0.1 18083
```

```text
HTTP/1.1 400 Bad Request
Content-Type: text/plain
Content-Length: 14
Connection: close

CRLF required
```

```bash
# 加上 -C：nc 自动将 \n 转为 \r\n 后发送
printf 'GET /health HTTP/1.1\nHost: localhost\n\n' | nc -C -w 2 127.0.0.1 18083
```

```text
HTTP/1.1 200 OK
Content-Type: text/plain
Content-Length: 3
Connection: close

ok
```
{{< /step >}}
{{< step number="4" title="用 -x 导出十六进制字节流，眼见为实查隐形字符" >}}
肉眼在终端里根本看不出 `\r\n`、尾随空格还是多余的 `\0`。在 Ncat 中加 `-x session.hex` 会把本次会话收发的全部字节按十六进制与 ASCII 对照落盘（上一段是发出，下一段是收到）：

```bash
printf 'GET /health HTTP/1.1\nHost: localhost\n\n' | nc -C -w 2 -x session.hex 127.0.0.1 18083 > /dev/null
cat session.hex
```

```text
0000   47 45 54 20 2f 68 65 61  6c 74 68 20 48 54 54 50  GET./health.HTTP
0010   2f 31 2e 31 0d 0a 48 6f  73 74 3a 20 6c 6f 63 61  /1.1..Host:.loca
0020   6c 68 6f 73 74 0d 0a 0d  0a                       lhost....
0000   48 54 54 50 2f 31 2e 31  20 32 30 30 20 4f 4b 0d  HTTP/1.1.200.OK.
0010   0a 43 6f 6e 74 65 6e 74  2d 54 79 70 65 3a 20 74  .Content-Type:.t
0020   65 78 74 2f 70 6c 61 69  6e 0d 0a 43 6f 6e 74 65  ext/plain..Conte
0030   6e 74 2d 4c 65 6e 67 74  68 3a 20 33 0d 0a 43 6f  nt-Length:.3..Co
0040   6e 6e 65 63 74 69 6f 6e  3a 20 63 6c 6f 73 65 0d  nnection:.close.
0050   0a 0d 0a 6f 6b 0a                                 ...ok.
```

在偏移 `0020` 处可以清楚看到 `0d 0a 0d 0a`（`\r\n\r\n` 请求头结束空行），定位编码与换行问题非常直接。
{{< /step >}}
{{< /steps >}}

### 2. 临时点对点传输目录与完整性校验

在受控内网里，有时两台调试机或测试板之间还没配好 SSH 密钥，但急需把一个目录传过去。可以把 `tar` 打包压缩流直接经 `nc` 透传，接收端边收边解包，最后用 `sha256sum` 核对文件完整：

```bash
# 接收端（先启动监听，--recv-only 收到 EOF 即结束，-v 日志走 stderr 不干扰 tar 管道）
nc -lv --recv-only 127.0.0.1 18084 | tar -xzf - -C /tmp/recv_dir

# 发送端（打包并推送，--send-only 发完自动关闭连接退出）
tar -czf - -C /tmp/send_dir cfg | nc -w 3 --send-only 127.0.0.1 18084
```

本机回环实测接收端 `stderr` 与两端 `sha256sum` 校验结果：

```text
Ncat: Version 7.92 ( https://nmap.org/ncat )
Ncat: Listening on 127.0.0.1:18084
Ncat: Connection from 127.0.0.1.
Ncat: Connection from 127.0.0.1:45534.

# 发送端与接收端分别核对 cfg/app.toml 哈希，完全一致
0b34f8aad359f1322a746db9d475e02016bbb8460e04aae188da5408526a02da  send_dir/cfg/app.toml
0b34f8aad359f1322a746db9d475e02016bbb8460e04aae188da5408526a02da  recv_dir/cfg/app.toml
```

如果跨机器走的是共享办公网或测试网段，Ncat 两端可加上 `--ssl` 启用临时 TLS 加密，接收端再配 `--allow <发送端IP>` 限定来源；但凡机器间已有 SSH，常规传文件仍应优先用 `scp` 或 `rsync`。

### 3. UDP 探测与本机 Unix Domain Socket（`-U`）调试

#### UDP 探测行为实测（`-zvu`）

UDP 没有三次握手，`nc -zvu` 实际会发出 1 字节探测包并等待对端或路由器的 ICMP 反馈。在本机回环上，未监听端口会立刻收到内核返回的 ICMP Port Unreachable，因此能看到明确拒绝；已监听但无回包的端口则会等待 Ncat 内置约 2 秒的 UDP 探测窗口结束（不随 `-w 1` 缩短）后返回 `0`：

```bash
# 18085 有进程绑定 UDP 监听
nc -zvu -w 1 127.0.0.1 18085; echo "exit=$?"
```

```text
Ncat: Version 7.92 ( https://nmap.org/ncat )
Ncat: Connected to 127.0.0.1:18085.
Ncat: UDP packet sent successfully
Ncat: 1 bytes sent, 0 bytes received in 2.00 seconds.
exit=0
```

```bash
# 18086 无进程监听，本机内核直接回 ICMP Port Unreachable
nc -zvu -w 1 127.0.0.1 18086; echo "exit=$?"
```

```text
Ncat: Version 7.92 ( https://nmap.org/ncat )
Ncat: Connected to 127.0.0.1:18086.
Ncat: Connection refused.
exit=1
```

#### 本地 Unix Domain Socket 通信（`-lU` / `-U`）

不少本机服务（如 Docker、Nginx 上游、PHP-FPM、自研守护进程）使用 `.sock` 文件而非 TCP 端口通信。`-U` 可以直接向这类套接字收发原始报文，完全不走 TCP/IP 网络栈：

```bash
# 终端 A：监听本地 Unix Socket 文件
nc -lU /tmp/demo.sock

# 终端 B：向套接字发一条原始指令后退出
printf 'STATUS\n' | nc -U --send-only /tmp/demo.sock
```

```text
# 终端 A 收到的输出
STATUS
```

### 4. 工具选型决策流（`nc` 与同类工具怎么选）

`nc` 擅长处理低层、临时的原始字节流，并不适合取代所有专用网络工具。动手前可以按下面这条路径快速定工具：

{{< mermaid >}}
flowchart TB
    Start(["明确当前网络调试需求"]) --> NeedKind{"主要目标是什么？"}
    NeedKind -->|测少量端口通不通| PortScope{"需要扫大范围端口<br>或识别服务指纹？"}
    NeedKind -->|调试 HTTP / HTTPS 接口| UseCurl["优先用 curl<br>支持重定向、TLS 与 -w 耗时拆分"]
    NeedKind -->|查本机监听或内核抓包| UseLow["本机连接表用 ss<br>链路报文抓包用 tcpdump"]
    NeedKind -->|手发原始 TCP/UDP/UDS<br>或起临时测试桩| UseNcRaw["使用 nc（配 -C / -l / -U / -x）<br>跨平台先查 nc -h"]
    NeedKind -->|长期转发、双向代理<br>或复杂 TLS/PTY 桥接| UseSocat["改用 socat<br>两端地址类型与并发控制更强"]
    NeedKind -->|常规跨机传文件| UseSsh["优先用 scp / rsync<br>无 SSH 的受控内网才临时用 tar+nc"]

    PortScope -->|仅 1 到几个端口| UseNcProbe["nc -zv -w 2 host port<br>多端口配 for 循环"]
    PortScope -->|端口段扫描或指纹探测| UseNmap["改用 nmap<br>支持大网段并发与 UDP/服务识别"]

    classDef hw stroke:#f59e0b,stroke-width:2px
    classDef idx stroke:#2563eb,stroke-width:2px
    classDef ok stroke:#10b981,stroke-width:2px
    class Start,NeedKind,PortScope hw
    class UseNcProbe,UseNcRaw idx
    class UseCurl,UseLow,UseSocat,UseSsh,UseNmap ok
{{< /mermaid >}}

---

## 四、 易错点与排坑备忘

> [!WARNING]
> **注意监听范围与明文暴露：`nc -l 8080` 不写绑定 IP 时默认监听全部网卡（`0.0.0.0` / `::`），在公网主机上会直接对外暴露端口。**
> - 本机调试一律显式绑定回环地址：`nc -l 127.0.0.1 8080`；在 Ncat 下还可以追加 `--allow 127.0.0.1` 做来源白名单。
> - 默认 `nc` 传输全程明文无鉴权，不要在不受信任的网络上传输密钥、日志备份或敏感数据。
> - Ncat 保留了 `-c` / `-e`（连接后直接执行命令）选项，而 OpenBSD `nc` 已刻意移除它；生产主机上切勿把带命令执行参数的 `nc -l` 暴露给外部网络。

1. **直接照搬其他发行版的 `nc` 参数**：把 Ubuntu 教程里的 `nc -zv host 8000-8005`、`-q 0` 或 `-i 1` 直接贴到 Fedora/RHEL 的 Ncat 上，轻则报 `Invalid port number` 退出，重则把“发包行间隔”和“空闲超时”搞反。跨机器操作前先跑一行 `nc -h` 看清当前实现。
2. **管道发完请求却“卡死不退出”**：当对端支持 TCP 长连接（如 HTTP Keep-Alive）且不主动发 `FIN` 时，`printf 'PING\n' | nc 127.0.0.1 18087` 在发完数据后仍会一直等对端关闭连接。在 Ncat 下可用 `-i 1` 设 1 秒空闲超时，但要注意**空闲超时触发后退出码是 `1` 而非 `0`**（本机实测：`out='PONG'`，`stderr='Ncat: Idle timeout expired (1000 ms).'`，`exit=1`），写进 `set -e` 脚本时不要误判为业务失败；若根本不关心回包，改用 `--send-only` 会正常返回 `0`。
3. **手写 HTTP / SMTP / Redis 协议无响应或直接返回 400**：终端回车和 `printf '\n'` 只产生 LF（`0x0a`），而这些文本协议按 RFC 要求使用 CRLF（`0x0d 0x0a`）。发这类请求时统一加上 `-C`（或显式写 `printf '...\r\n\r\n'`），必要时配 `-x` 检查字节。
4. **误信远端 `nc -zvu` 返回 `0` 等于 UDP 端口一定开放**：上面实测中本机回环未监听端口能立刻报 `Connection refused`，前提是内核发回了 ICMP Port Unreachable。跨公网或经过防火墙时，规则往往采用静默 `DROP`（不回任何 ICMP），此时 `nc -zvu` 发出 1 字节后什么也等不到，同样会退出返回 `0`。确认远端 UDP 业务是否存活，必须结合应用层合法请求包（如 DNS 查询）或服务端抓包验证。
5. **在 `nc -lk` 后直接接等待 EOF 的下游命令**：`-k` 模式下 Ncat 在单个客户端断开后不会关闭自身的 `stdout`，如果写成 `nc -lk 127.0.0.1 18084 | tar -xzf -`，`tar` 会永远等不到流结束。一次性文件接收必须去掉 `-k`（Ncat 可再加 `--recv-only`）。

### 常见延伸问答

{{< accordion mode="collapse" separated="true" >}}
{{< accordionItem title="nc、telnet、curl 和 socat 之间怎么分工？" open="true" >}}
- **`nc`**：偏向一次性、零依赖的底层 TCP/UDP/UDS 字节流收发与单端口连通性探测，很多 Linux 镜像默认自带或包体极小。
- **`telnet`**：早期常被用来测 TCP 端口，但它自带 IAC 选项协商字节，传二进制数据容易被改写，且现代发行版默认多已不预装，现在一般直接用 `nc -zv` 替代。
- **`curl`**：专为 HTTP/HTTPS 等应用层协议设计，自动处理 Header、Cookie、跳转、压缩、TLS 证书校验与各阶段耗时统计，测 Web 接口优先用 `curl`。
- **`socat`**：可以视为能力更全的双向字节流转发器，支持把 TCP、UDP、SSL、Unix Socket、串口、PTY 任意两两互连，并支持 `fork` 多进程处理复杂代理；需要持久化转发或双向桥接时优先选 `socat`。
{{< /accordionItem >}}
{{< accordionItem title="加了 -v 查看连接详情，诊断日志会不会混进重定向的文件里？" >}}
不会。在本机 Ncat 7.92 实测 `nc -v 127.0.0.1 18088` 时，对端发来的正文 `PAYLOAD_ONLY` 走标准输出（`stdout`），而 `Ncat: Version 7.92 ...`、`Ncat: Connected to ...` 和收发字节统计全部走标准错误（`stderr`）。因此：

- 写 `nc -lv --recv-only 127.0.0.1 18084 | tar -xzf -` 时，可以在屏幕上实时看到谁连了进来，同时不会破坏传给 `tar` 的压缩流。
- 反过来，如果在脚本里想用 `grep` 匹配 `Connected` 或 `Connection refused`，就必须把 `stderr` 合并过来：`nc -zv -w 2 127.0.0.1 18080 2>&1 | grep -q 'Connected'`（不过脚本判定连通性最稳妥的方式仍是直接检查 `nc -z` 的退出码）。
{{< /accordionItem >}}
{{< /accordion >}}

排查网络连通性问题时，通常先用 `ss` 核对本机监听地址和连接队列，再用 `nc` 测通断或手发原始报文；如果数据包在链路或防火墙层出现丢包、重传或异常 `RST`，进一步交给 `tcpdump` 抓包定界；定位 HTTP/HTTPS 接口与 TLS 耗时则直接切到 `curl`：

{{< article link="/posts/linux-cmd-ss/" showSummary=true >}}

{{< article link="/posts/linux-cmd-tcpdump/" showSummary=true >}}

{{< article link="/posts/linux-cmd-curl/" showSummary=true >}}

[^1]: 最初的 Netcat（`nc110`）由 Hobbit 在 1995 年发布，此后各发行版陆续演进出多套互不完全兼容的重写版本：RHEL / Fedora 系默认选用 Nmap 项目维护的 **Ncat**，Debian / Ubuntu / macOS 常用 **OpenBSD netcat**，Alpine 等极简容器则内置裁剪版 **BusyBox nc**。因此在不同机器上动手前先执行 `nc -h` 确认参数表是最省心的习惯。
