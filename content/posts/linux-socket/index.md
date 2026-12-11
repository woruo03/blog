---
title: "Linux Socket 套接字专题"
date: 2026-12-02
lastmod: 2026-12-10
description: "整理 Linux Socket 网络编程核心机制，涵盖内核对象结构、字节序与地址族、socket/setsockopt/bind/listen/accept/connect/send/recv/shutdown/close 系统调用、半连接与全连接队列、TCP 字节流与 TIME_WAIT，以及可运行 POSIX C 示例与排障工具链。"
summary: "Linux 笔记专栏第一篇：以 TCP 生命周期为主线梳理 Socket 内核结构、完整系统调用链、双连接队列与收发缓冲区机制，附可编译运行的 POSIX C 实战代码与常见问题排查。"
tags: ["Linux", "Socket", "TCP", "系统调用", "网络编程"]
categories: ["学习笔记"]
series: ["linux-notes"]
series_order: 1
slug: "linux-socket"
draft: false
showTableOfContents: true
showZenMode: true
---

本文是「Linux 笔记」专栏的第一篇，以 TCP 服务端与客户端的完整生命周期为主线，整理 Linux Socket（套接字）在用户态的常用系统调用、内核态数据结构与双队列机制、常用 `setsockopt` 选项以及排坑备忘。文末附有可直接编译运行的 POSIX C 示例；面向高并发的 `epoll` 与 I/O 多路复用模型留到后续独立专题展开。

{{< badge >}}POSIX.1-2008{{< /badge >}} {{< badge >}}Linux 5.4+{{< /badge >}}

---

## 一、 Socket 在内核里到底是什么

在 Linux“一切皆文件”的模型下，用户态拿到的套接字是一个文件描述符（File Descriptor，简称 `fd`），本质是进程文件描述符表里的非负整数下标。它既能像普通文件一样传给 `read()`、`write()`、`close()`，也支持面向网络协议的 `setsockopt()`、`bind()`、`listen()`、`accept()`、`send()`、`recv()`、`shutdown()` 等系统调用。

当进程调用 `socket()` 成功拿到一个整数 `fd` 时，内核实际为它串起了四层对象：

1. **进程文件描述符表（`files_struct`）**：以 `fd` 为下标索引到一条 `struct file` 指针。
2. **VFS 文件对象（`struct file`）**：负责引用计数（`f_count`）、打开标志（如 `O_NONBLOCK`）以及文件操作表 `socket_file_ops`，从而让通用文件接口和 `epoll` 能统一托管套接字。
3. **BSD 通用套接字层（`struct socket`）**：隔离上层系统调用与底层协议族，保存套接字类型（`SOCK_STREAM` / `SOCK_DGRAM`）和协议族操作集（如 `inet_stream_ops`）。
4. **协议栈核心对象（`struct sock`）**：真正承载 TCP/UDP 状态机、五元组、重传计时器，以及内核态的**接收缓冲区**（`sk_receive_queue`）和**发送缓冲区**（`sk_write_queue`）；如果这是个处于 `LISTEN` 状态的套接字，上面还会挂着半连接与全连接队列。

<figure class="not-prose my-6">
<svg class="w-full h-auto" viewBox="0 0 820 356" role="img" aria-label="Linux Socket 从进程文件描述符表经 VFS struct file 与 BSD struct socket 到内核协议栈 struct sock 收发缓冲区的四层映射示意图" xmlns="http://www.w3.org/2000/svg">
  <style>
    .sk1 { font-family: ui-sans-serif, system-ui, -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, "Noto Sans SC", sans-serif; }
    .sk1 .t-title  { font-size: 15px; font-weight: 700; fill: rgb(var(--color-neutral-800)); }
    .sk1 .t-head   { font-size: 13.5px; font-weight: 700; fill: rgb(var(--color-neutral-800)); }
    .sk1 .t-lbl    { font-size: 12.5px; font-weight: 600; fill: rgb(var(--color-neutral-800)); }
    .sk1 .t-sub    { font-size: 12px; fill: rgb(var(--color-neutral-500)); }
    .sk1 .t-code   { font-size: 12px; font-weight: 600; font-family: ui-monospace, SFMono-Regular, Menlo, Consolas, "Noto Sans SC", sans-serif; fill: rgb(var(--color-neutral-800)); }
    .sk1 .t-g      { font-size: 12px; font-weight: 600; fill: #059669; }
    .sk1 .c-panel  { fill: rgba(var(--color-neutral-200), 0.25); stroke: rgb(var(--color-neutral-300)); stroke-width: 1.2; }
    .sk1 .c-blue   { fill: rgba(59, 130, 246, 0.14); stroke: #2563eb; stroke-width: 1.5; }
    .sk1 .c-green  { fill: rgba(16, 185, 129, 0.14); stroke: #059669; stroke-width: 1.5; }
    .sk1 .c-violet { fill: rgba(139, 92, 246, 0.14); stroke: #7c3aed; stroke-width: 1.5; }
    .sk1 .c-amber  { fill: rgba(245, 158, 11, 0.16); stroke: #d97706; stroke-width: 1.5; }
    .sk1 .c-idle   { fill: rgba(var(--color-neutral-300), 0.35); stroke: rgb(var(--color-neutral-400)); stroke-width: 1.2; stroke-dasharray: 4 3; }
    .sk1 .c-idx    { fill: rgba(var(--color-neutral-200), 0.72); stroke: rgb(var(--color-neutral-400)); stroke-width: 1.2; }
    .sk1 .line-g   { stroke: #059669; stroke-width: 1.8; fill: none; }
    .sk1 .line-v   { stroke: #7c3aed; stroke-width: 1.8; fill: none; }
    .sk1 .line-div { stroke: rgb(var(--color-neutral-400)); stroke-width: 1.4; stroke-dasharray: 5 4; fill: none; }
    html.dark .sk1 .t-title  { fill: rgb(var(--color-neutral-100)); }
    html.dark .sk1 .t-head   { fill: rgb(var(--color-neutral-100)); }
    html.dark .sk1 .t-lbl    { fill: rgb(var(--color-neutral-100)); }
    html.dark .sk1 .t-sub    { fill: rgb(var(--color-neutral-400)); }
    html.dark .sk1 .t-code   { fill: rgb(var(--color-neutral-100)); }
    html.dark .sk1 .t-g      { fill: #34d399; }
    html.dark .sk1 .c-panel  { fill: rgba(var(--color-neutral-800), 0.35); stroke: rgb(var(--color-neutral-700)); }
    html.dark .sk1 .c-blue   { fill: rgba(59, 130, 246, 0.22); stroke: #60a5fa; }
    html.dark .sk1 .c-green  { fill: rgba(16, 185, 129, 0.22); stroke: #34d399; }
    html.dark .sk1 .c-violet { fill: rgba(139, 92, 246, 0.24); stroke: #a78bfa; }
    html.dark .sk1 .c-amber  { fill: rgba(245, 158, 11, 0.22); stroke: #fbbf24; }
    html.dark .sk1 .c-idle   { fill: rgba(var(--color-neutral-700), 0.35); stroke: rgb(var(--color-neutral-600)); }
    html.dark .sk1 .c-idx    { fill: rgba(var(--color-neutral-700), 0.7); stroke: rgb(var(--color-neutral-500)); }
    html.dark .sk1 .line-g   { stroke: #34d399; }
    html.dark .sk1 .line-v   { stroke: #a78bfa; }
    html.dark .sk1 .line-div { stroke: rgb(var(--color-neutral-500)); }
  </style>
  <defs>
    <marker id="sk1-arr-g" viewBox="0 0 10 10" refX="8" refY="5" markerWidth="6" markerHeight="6" orient="auto"><path d="M1,1 L9,5 L1,9 z" fill="#10b981"/></marker>
    <marker id="sk1-arr-v" viewBox="0 0 10 10" refX="8" refY="5" markerWidth="6" markerHeight="6" orient="auto"><path d="M1,1 L9,5 L1,9 z" fill="#8b5cf6"/></marker>
  </defs>
  <g class="sk1">
    <text x="410" y="24" text-anchor="middle" class="t-title">Linux Socket 内核对象链路：从进程 FD 到协议栈缓冲区</text>
    <text x="91" y="46" text-anchor="middle" class="t-sub">用户态视角（整数索引）</text>
    <text x="498" y="46" text-anchor="middle" class="t-sub">Linux 内核空间（对象引用链与网络协议栈）</text>
    <line x1="181" y1="36" x2="181" y2="346" class="line-div"/>
    <rect x="16" y="56" width="150" height="284" rx="10" class="c-panel"/>
    <text x="91" y="80" text-anchor="middle" class="t-head">进程 FD 表</text>
    <text x="91" y="98" text-anchor="middle" class="t-sub">files_struct</text>
    <rect x="28" y="110" width="126" height="32" rx="6" class="c-idle"/>
    <text x="91" y="130" text-anchor="middle" class="t-code">0: stdin</text>
    <rect x="28" y="148" width="126" height="32" rx="6" class="c-idle"/>
    <text x="91" y="168" text-anchor="middle" class="t-code">1: stdout</text>
    <rect x="28" y="186" width="126" height="32" rx="6" class="c-idle"/>
    <text x="91" y="206" text-anchor="middle" class="t-code">2: stderr</text>
    <rect x="28" y="224" width="126" height="44" rx="6" class="c-blue"/>
    <text x="91" y="243" text-anchor="middle" class="t-code">3: listen_fd</text>
    <text x="91" y="260" text-anchor="middle" class="t-sub">监听套接字</text>
    <rect x="28" y="276" width="126" height="52" rx="6" class="c-green"/>
    <text x="91" y="298" text-anchor="middle" class="t-code">4: conn_fd</text>
    <text x="91" y="317" text-anchor="middle" class="t-sub">已连接套接字</text>
    <rect x="196" y="56" width="168" height="284" rx="10" class="c-panel"/>
    <text x="280" y="80" text-anchor="middle" class="t-head">VFS 文件层</text>
    <text x="280" y="98" text-anchor="middle" class="t-sub">struct file</text>
    <rect x="208" y="112" width="144" height="58" rx="8" class="c-idx"/>
    <text x="280" y="135" text-anchor="middle" class="t-lbl">统一文件语义</text>
    <text x="280" y="156" text-anchor="middle" class="t-sub">read / write / close</text>
    <rect x="208" y="186" width="144" height="142" rx="8" class="c-green"/>
    <text x="280" y="210" text-anchor="middle" class="t-code">socket_file_ops</text>
    <text x="280" y="236" text-anchor="middle" class="t-lbl">f_count 引用计数</text>
    <text x="280" y="262" text-anchor="middle" class="t-code">O_NONBLOCK 等标志</text>
    <text x="280" y="290" text-anchor="middle" class="t-g">private_data →</text>
    <text x="280" y="312" text-anchor="middle" class="t-sub">（fork 共享此对象）</text>
    <rect x="394" y="56" width="168" height="284" rx="10" class="c-panel"/>
    <text x="478" y="80" text-anchor="middle" class="t-head">BSD 通用层</text>
    <text x="478" y="98" text-anchor="middle" class="t-sub">struct socket</text>
    <rect x="406" y="112" width="144" height="216" rx="8" class="c-violet"/>
    <text x="478" y="142" text-anchor="middle" class="t-code">type: SOCK_STREAM</text>
    <text x="478" y="172" text-anchor="middle" class="t-lbl">state: 连接状态</text>
    <text x="478" y="202" text-anchor="middle" class="t-code">inet_stream_ops</text>
    <text x="478" y="236" text-anchor="middle" class="t-sub">屏蔽下层协议差异</text>
    <text x="478" y="266" text-anchor="middle" class="t-sub">关联 VFS 与协议层</text>
    <text x="478" y="302" text-anchor="middle" class="t-code">struct sock *sk</text>
    <rect x="592" y="56" width="212" height="284" rx="10" class="c-panel"/>
    <text x="698" y="80" text-anchor="middle" class="t-head">协议栈核心</text>
    <text x="698" y="98" text-anchor="middle" class="t-sub">struct sock（TCP/UDP）</text>
    <rect x="606" y="110" width="184" height="54" rx="8" class="c-blue"/>
    <text x="698" y="132" text-anchor="middle" class="t-code">sk_receive_queue</text>
    <text x="698" y="152" text-anchor="middle" class="t-sub">接收缓冲区（待 recv 读）</text>
    <rect x="606" y="172" width="184" height="54" rx="8" class="c-amber"/>
    <text x="698" y="194" text-anchor="middle" class="t-code">sk_write_queue</text>
    <text x="698" y="214" text-anchor="middle" class="t-sub">发送缓冲区（待网卡发）</text>
    <rect x="606" y="234" width="184" height="50" rx="8" class="c-violet"/>
    <text x="698" y="255" text-anchor="middle" class="t-lbl">TCP 状态机与五元组</text>
    <text x="698" y="274" text-anchor="middle" class="t-sub">LISTEN 态另挂连接队列</text>
    <rect x="606" y="292" width="184" height="36" rx="8" class="c-idx"/>
    <text x="698" y="314" text-anchor="middle" class="t-code">sk_wq 睡眠等待队列</text>
    <line x1="154" y1="302" x2="204" y2="302" class="line-g" marker-end="url(#sk1-arr-g)"/>
    <line x1="352" y1="286" x2="402" y2="286" class="line-g" marker-end="url(#sk1-arr-g)"/>
    <line x1="550" y1="298" x2="588" y2="298" class="line-v" marker-end="url(#sk1-arr-v)"/>
  </g>
</svg>
</figure>

正因为每个活跃连接都会占用一个文件描述符，高并发服务端往往会先撞上单进程打开文件数上限（`RLIMIT_NOFILE`，报错 `EMFILE` / `Too many open files`）。调整与核查进程文件描述符限制的方法，见 Linux 命令专栏：

{{< article link="/posts/linux-cmd-ulimit/" showSummary=true >}}

---

## 二、 字节序与套接字地址结构体

### 1. 为什么必须做字节序转换

x86-64 和大多数 ARM64 Linux 主机默认采用**小端序**（Little-Endian），而 TCP/IP 协议规定的**网络字节序**（Network Byte Order）统一为**大端序**（Big-Endian）。端口号和二进制 IP 地址在填入地址结构体前必须显式转换：

| 函数族                               | 作用                                              | 注意事项                                             |
| :----------------------------------- | :------------------------------------------------ | :--------------------------------------------------- |
| `htons()` / `ntohs()`                | 16 位无符号整数（端口号 `uint16_t`）主机 ↔ 网络序 | 即使在大端机器上也能编译成无开销空操作，应始终调用   |
| `htonl()` / `ntohl()`                | 32 位无符号整数（IPv4 地址或协议头长度字段）转换  | 跨平台二进制协议包头中的整数也应统一走网络字节序     |
| `inet_pton()` / `inet_ntop()`        | 文本 IP（`"127.0.0.1"` / `"::1"`）↔ 二进制地址    | **同时支持 IPv4/IPv6 且线程安全**，优先替代旧接口    |
| `inet_addr()` / `inet_ntoa()`（旧）  | 仅支持 IPv4 的历史接口                            | `inet_ntoa` 返回静态缓冲区非线程安全，新代码不要再用 |

### 2. 四种核心地址结构体的分工

POSIX Socket API 诞生早于 C 语言的 `void *` 规范，因此 `bind()`、`connect()`、`accept()` 都接收通用指针 `struct sockaddr *` 加长度 `socklen_t`。实际编码时通常先填充具体协议族的结构体，再强转传入：

- **`struct sockaddr`**：通用抽象头（仅含 `sa_family` + 14 字节裸数据），只用于函数签名强转，不直接实例化填值。
- **`struct sockaddr_in`**：IPv4 专用（`AF_INET`），字段清晰：`sin_family`、`sin_port`（网络序）、`sin_addr`（32 位网络序 IP）。
- **`struct sockaddr_in6`**：IPv6 专用（`AF_INET6`），除 `sin6_port` 和 128 位 `sin6_addr` 外，还带 `sin6_scope_id`（链路本地地址 `fe80::` 必用）。
- **`struct sockaddr_storage`**：尺寸和对齐保证能装下系统支持的任意地址族（IPv4 / IPv6 / Unix），在 `accept()` 或 `recvfrom()` 不确定对端是 IPv4 还是 IPv6 时，用它当接收缓冲区最稳妥。

日常学习看清字段时常用 `sockaddr_in`，写生产代码则更推荐用 `getaddrinfo()` 一次兼容 IPv4 与 IPv6：

{{< tabs >}}
{{< tab label="经典 IPv4（sockaddr_in）" >}}
```c
#include <arpa/inet.h>
#include <netinet/in.h>
#include <string.h>

struct sockaddr_in addr;
memset(&addr, 0, sizeof(addr));
addr.sin_family = AF_INET;
addr.sin_port = htons(8080); // 必须转为网络字节序

// 绑定指定网卡地址；若监听本机所有网卡则写 addr.sin_addr.s_addr = htonl(INADDR_ANY);
if (inet_pton(AF_INET, "127.0.0.1", &addr.sin_addr) != 1) {
    // 非法 IP 字符串处理
}
```
{{< /tab >}}
{{< tab label="协议无关双栈（getaddrinfo）" >}}
```c
#define _POSIX_C_SOURCE 200809L
#include <netdb.h>
#include <string.h>
#include <sys/socket.h>
#include <sys/types.h>

struct addrinfo hints, *res = NULL;
memset(&hints, 0, sizeof(hints));
hints.ai_family   = AF_UNSPEC;   // 自动适配 IPv4 或 IPv6
hints.ai_socktype = SOCK_STREAM; // TCP 流式套接字
hints.ai_flags    = AI_PASSIVE;  // 配合 node=NULL 用于服务端 bind 通配地址

int rc = getaddrinfo(NULL, "8080", &hints, &res);
if (rc != 0) {
    // 使用 gai_strerror(rc) 打印错误，而非 strerror(errno)
}
// 遍历 res 链表依次尝试 socket() + bind()，最后务必 freeaddrinfo(res)
```
{{< /tab >}}
{{< /tabs >}}

---

## 三、 TCP 套接字生命周期与核心系统调用

### 1. 服务端与客户端完整调用时序

把用户态系统调用与内核态的 TCP 三次握手、数据收发和四次挥手放在同一张时间轴上，就能清楚看到每一步到底发生在哪一层：

{{< mermaid >}}
sequenceDiagram
    autonumber
    participant S as 服务端进程
    participant SK as 服务端内核协议栈
    participant CK as 客户端内核协议栈
    participant C as 客户端进程

    Note over S,SK: 服务端启动准备阶段
    S->>SK: socket() → 返回 listen_fd
    S->>SK: setsockopt(SO_REUSEADDR)
    S->>SK: bind(IP:Port)
    S->>SK: listen(backlog) 进入 LISTEN 态
    S->>SK: accept() 阻塞等待全连接队列非空

    Note over C,SK: 连接建立阶段（内核自动完成三次握手）
    C->>CK: socket() → 返回 fd
    C->>CK: connect(Server IP:Port)
    CK->>SK: TCP SYN（服务端入半连接队列）
    SK-->>CK: TCP SYN + ACK
    CK->>SK: 发送 TCP ACK（发出后客户端即进入 ESTABLISHED）
    CK-->>C: connect() 立刻返回 0
    Note over SK: 服务端收到 ACK 后移入全连接队列
    SK-->>S: accept() 取出连接，返回新 conn_fd

    Note over S,C: 双向字节流收发阶段
    C->>CK: send() 写入发送缓冲区
    CK->>SK: TCP 数据段（PSH + ACK）
    SK-->>S: recv() 从接收缓冲区拷贝数据
    S->>SK: send() 写回响应
    SK->>CK: TCP 数据段（PSH + ACK）
    CK-->>C: recv() 读出响应

    Note over S,C: 优雅关闭与四次挥手
    C->>CK: shutdown(SHUT_WR) / close()
    CK->>SK: TCP FIN（客户端进入 FIN_WAIT_1）
    SK-->>CK: TCP ACK（客户端进入 FIN_WAIT_2）
    SK-->>S: recv() 返回 0（EOF）
    S->>SK: close(conn_fd)
    SK->>CK: TCP FIN（服务端进入 LAST_ACK）
    CK->>SK: TCP ACK（客户端进入 TIME_WAIT，持续 2 MSL）
{{< /mermaid >}}

把服务端一侧的主线再收拢成六个动作，写任何 TCP 服务骨架都离不开这几步：

{{< steps >}}
{{< step number="1" title="创建监听套接字 socket()" >}}
指定协议族与类型（如 `AF_INET` + `SOCK_STREAM | SOCK_CLOEXEC`），向内核申请一个尚未绑定地址的套接字 `listen_fd`。
{{< /step >}}
{{< step number="2" title="配置关键选项 setsockopt()" >}}
在 `bind()` 之前开启 `SO_REUSEADDR`（必要时配 `SO_REUSEPORT`），防止服务重启时因端口处于 `TIME_WAIT` 而绑定失败。
{{< /step >}}
{{< step number="3" title="绑定本地地址与端口 bind()" >}}
告诉内核这张网卡的这个端口归当前套接字负责，确定服务对外暴露的入口地址（如 `0.0.0.0:8080` 或 `127.0.0.1:8080`）。
{{< /step >}}
{{< step number="4" title="开启被动监听 listen()" >}}
将主动套接字切换为被动监听态（`LISTEN`），由内核初始化半连接队列与全连接队列，开始替进程响应客户端的 `SYN` 握手。
{{< /step >}}
{{< step number="5" title="取出连接并收发 accept() + recv()/send()" >}}
`accept()` 从全连接队列头摘出已建立的连接并返回全新的 `conn_fd`；所有业务数据收发都在 `conn_fd` 上完成，`listen_fd` 只负责继续接客。
{{< /step >}}
{{< step number="6" title="有序半关闭与释放 shutdown() / close()" >}}
按需用 `shutdown(SHUT_WR)` 通知对端发完数据，最终调用 `close(conn_fd)` 归还文件描述符，避免 `CLOSE_WAIT` 与 FD 泄漏。
{{< /step >}}
{{< /steps >}}

---

### 2. `socket()`：创建套接字

```c
#include <sys/socket.h>

int socket(int domain, int type, int protocol);
```

- **`domain`（地址族）**：常用 `AF_INET`（IPv4）、`AF_INET6`（IPv6）、`AF_UNIX` / `AF_LOCAL`（本机 Unix Domain Socket，不走网络协议栈，直接经内核内存拷贝，性能高于回环 TCP）。
- **`type`（套接字类型 + Linux 扩展标志）**：常用 `SOCK_STREAM`（面向连接、可靠有序字节流，默认配 TCP）与 `SOCK_DGRAM`（无连接、保留消息边界，默认配 UDP）。
- **`protocol`**：通常填 `0`，由内核根据前两项自动挑选默认协议（`IPPROTO_TCP` / `IPPROTO_UDP`）。

> [!TIP]
> **在 Linux 上创建套接字时，养成顺手带上 `SOCK_CLOEXEC` 的习惯：**
> `int fd = socket(AF_INET, SOCK_STREAM | SOCK_CLOEXEC, 0);`
> 如果先调用 `socket()` 再用 `fcntl(fd, F_SETFD, FD_CLOEXEC)` 补设，多线程程序在两步之间一旦有其他线程执行 `fork() + execve()`，这个套接字就会泄漏给子进程，导致父进程重启后端口一直被子进程占着不放。需要非阻塞模式时也可以一并按位或 `SOCK_NONBLOCK`。

---

### 3. `setsockopt()` 与 `getsockopt()`：控制套接字行为

```c
#include <sys/socket.h>

int setsockopt(int sockfd, int level, int optname, const void *optval, socklen_t optlen);
int getsockopt(int sockfd, int level, int optname, void *optval, socklen_t *optlen);
```

`level` 决定选项生效的协议层：通用套接字选项用 `SOL_SOCKET`，TCP 专属选项用 `IPPROTO_TCP`，IPv6 选项用 `IPPROTO_IPV6`。以下是服务端与客户端最常打交道的选项：

| 选项 (`level` / `optname`)       | 典型取值与作用                                                                 | 关键调用时机与注意点                                                                 |
| :------------------------------- | :----------------------------------------------------------------------------- | :----------------------------------------------------------------------------------- |
| `SOL_SOCKET` / **`SO_REUSEADDR`** | `int on = 1;` 允许重新绑定处于 **`TIME_WAIT`** 状态的本地地址和端口            | **必须在 `bind()` 前设置**；不能用来让两个活跃 `LISTEN` 进程同时抢同一个具体 `IP:Port` |
| `SOL_SOCKET` / **`SO_REUSEPORT`** | `int on = 1;` 允许同一用户的多个进程/线程同时 `bind` 同一 `IP:Port`，内核哈希分流 | 必须在 `bind()` 前设置，且所有绑定该端口的套接字都要开启；常用于多进程负载均衡       |
| `IPPROTO_TCP` / **`TCP_NODELAY`** | `int on = 1;` 禁用 Nagle 算法，小包写入内核后立刻发出不攒批                    | 低延迟 RPC、交互式协议必开；否则容易和 Linux 40ms 延迟确认（Delayed ACK）撞车        |
| `SOL_SOCKET` / **`SO_RCVTIMEO`** & **`SO_SNDTIMEO`** | `struct timeval` 设定阻塞 `recv`/`send`/`connect` 的超时时间                   | `recv`/`send` 超时返回 `-1` 且 `errno` 为 `EAGAIN`/`EWOULDBLOCK`（Linux 下同值）；`connect` 超时在 Linux 下置 `errno = EINPROGRESS`[^1] |
| `SOL_SOCKET` / **`SO_RCVBUF`** & **`SO_SNDBUF`** | 手动调整内核收发缓冲区字节上限                                                 | Linux 会把设定值翻倍（预留 `sk_buff` 元数据），且受 `rmem_max`/`wmem_max` 截断；影响窗口缩放因子，需在 `listen`/`connect` 前设置 |
| `SOL_SOCKET` / **`SO_KEEPALIVE`** | 开启 TCP 保活探测，清理对端断电或拔网线形成的僵尸半开连接                      | 默认首次空闲探测长达 7200 秒，通常需配合 `TCP_KEEPIDLE`/`TCP_KEEPINTVL`/`TCP_KEEPCNT` 缩短，或改用应用层心跳 |
| `IPPROTO_IPV6` / **`IPV6_V6ONLY`** | `int on = 1;` 让 `AF_INET6` 套接字仅接受 IPv6，不通过 IPv4-mapped 地址接管 IPv4 | 需要在 `bind()` 前设置；避免双栈环境下同时绑定 `0.0.0.0` 和 `::` 时冲突              |
| `SOL_SOCKET` / **`SO_LINGER`**   | 控制 `close()` 时发送缓冲区仍有残留数据的行为                                  | **慎用**：`l_onoff=1, l_linger=0` 会直接发 `RST` 强拆连接并丢弃未发数据，容易造成对端报 `ECONNRESET` |

> [!WARNING]
> **不要把 `SO_REUSEADDR` 和 `SO_REUSEPORT` 混为一谈。**
> `SO_REUSEADDR` 主要解决服务重启时旧连接残留 `TIME_WAIT` 导致重新 `bind` 失败的问题（同时也允许通配地址 `0.0.0.0` 与具体网卡 IP 在双方都开启该选项时分别绑定同一端口）。如果要让多个进程共同监听同一个 `IP:Port` 做负载均衡，需要开启的是 `SO_REUSEPORT`。

---

### 4. `bind()`：给套接字分配本地地址

```c
#include <sys/socket.h>

int bind(int sockfd, const struct sockaddr *addr, socklen_t addrlen);
```

- **监听地址的选择**：
  - `INADDR_ANY`（`0.0.0.0`）或 `in6addr_any`（`::`）：接受来自本机所有网卡（包括 `lo`、内网、公网）的连接；
  - `127.0.0.1` / `::1`：只允许本机进程访问，适合本地调试、反代后端或内部管理端口；
  - 指定某块网卡 IP：只在对应网络接口上对外服务。
- **临时端口与动态分配**：如果把端口号设为 `0`，内核会自动从 `net.ipv4.ip_local_port_range`（常见为 `32768 ~ 60999`）挑选一个空闲端口，随后可通过 `getsockname()` 查回实际拿到的端口号。
- **特权端口限制**：Linux 默认将小于 `1024` 的端口划为特权端口（受 `net.ipv4.ip_unprivileged_port_start` 控制），普通进程绑定会返回 `EACCES`，需要 `CAP_NET_BIND_SERVICE` 能力或由反代转发。
- **客户端一般不需要显式 `bind()`**：客户端直接调 `connect()` 时，内核会根据路由表自动选定出口 IP 和临时源端口。
- **Unix 域路径套接字与 `unlink()` 清理**：绑定路径型 `AF_UNIX` 套接字（如 `/tmp/app.sock`）时，若上次进程崩溃留下残留 `.sock` 文件，再次 `bind()` 会直接报 `EADDRINUSE`。工程上通常在确认无存活实例后先调用 `unlink(path)` 清理旧路径再绑定。`unlink()` 也是命令行 `rm` 删除文件的底层系统调用（删目录需用 `rmdir`）：它只把目录项抹掉并将文件硬链接数减 1，只有当**硬链接数归 0（`i_nlink == 0`）且所有指向该 inode 的打开文件描述全部关闭**时，内核才真正回收底层对象——这也是 `ls -l /proc/<pid>/fd` 或 `lsof` 中出现 `(deleted)` / `DEL` 标记的原因。

---

### 5. `listen()`：半连接队列与全连接队列（核心机制）

```c
#include <sys/socket.h>

int listen(int sockfd, int backlog);
```

调用 `listen()` 后，内核把该监听套接字 `sockfd` 的状态切换为 `TCP_LISTEN`，并开始为它维护两条独立的队列（现代 Linux 下，`backlog` 主要决定全连接队列上限，同时仍会对半连接队列的上限产生联动约束）：

1. **半连接队列（SYN Queue）**：内核收到客户端发来的第一次握手 `SYN`、回复 `SYN+ACK` 后，把半成品连接（`request_sock`）放进这条队列，状态为 `SYN_RECV`。在现代 Linux（4.4+）中，它的有效上限同时受 `min(backlog, net.core.somaxconn)` 与 `net.ipv4.tcp_max_syn_backlog` 约束[^2]；遭遇 SYN Flood 攻击打满队列时，开启 `net.ipv4.tcp_syncookies = 1` 可通过无状态 Cookie 兜底建连。
2. **全连接队列（Accept Queue）**：内核收到客户端第三次握手 `ACK` 后，把连接从半连接队列移出、升级为完整的 `ESTABLISHED` 套接字并放进全连接队列，等待进程调用 `accept()` 取走。队列最大长度取 **`min(backlog, net.core.somaxconn)`**（Linux 5.4 及以后内核默认 `somaxconn = 4096`，glibc 2.32+ `<sys/socket.h>` 中的 `SOMAXCONN` 常量同样为 `4096`，对应 `ss -lnt` 输出的 `Send-Q`；若用 `sysctl` 调大了 `somaxconn`，代码里应传入更大的配置值而非 `SOMAXCONN` 宏）。

> [!NOTE]- 历史沿革：为什么老资料常说 `backlog` 是半连接加全连接之和？
> 在 Linux 2.2 之前以及早期 BSD 实现里，未完成握手和已完成握手的连接确实共用一条队列，受同一个 `backlog` 限制；从 **Linux 2.2 起**（见 `man 2 listen`），`backlog` 的语义改为直接限定已完成三次握手、等待 `accept()` 取走的**全连接队列**长度。

<figure class="not-prose my-6">
<svg class="w-full h-auto" viewBox="0 0 820 374" role="img" aria-label="Linux listen 系统调用下的半连接队列 SYN Queue 与全连接队列 Accept Queue 联动、accept 出队消费以及队列满溢出处理示意图" xmlns="http://www.w3.org/2000/svg">
  <style>
    .sk2 { font-family: ui-sans-serif, system-ui, -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, "Noto Sans SC", sans-serif; }
    .sk2 .t-title  { font-size: 15px; font-weight: 700; fill: rgb(var(--color-neutral-800)); }
    .sk2 .t-head   { font-size: 13.5px; font-weight: 700; fill: rgb(var(--color-neutral-800)); }
    .sk2 .t-lbl    { font-size: 12.5px; font-weight: 600; fill: rgb(var(--color-neutral-800)); }
    .sk2 .t-sub    { font-size: 12px; fill: rgb(var(--color-neutral-500)); }
    .sk2 .t-code   { font-size: 12px; font-weight: 600; font-family: ui-monospace, SFMono-Regular, Menlo, Consolas, "Noto Sans SC", sans-serif; fill: rgb(var(--color-neutral-800)); }
    .sk2 .t-b      { font-size: 12px; font-weight: 600; fill: #2563eb; }
    .sk2 .t-g      { font-size: 12px; font-weight: 600; fill: #059669; }
    .sk2 .t-r      { font-size: 12.5px; font-weight: 700; fill: #dc2626; }
    .sk2 .c-panel  { fill: rgba(var(--color-neutral-200), 0.25); stroke: rgb(var(--color-neutral-300)); stroke-width: 1.2; }
    .sk2 .c-blue   { fill: rgba(59, 130, 246, 0.14); stroke: #2563eb; stroke-width: 1.5; }
    .sk2 .c-green  { fill: rgba(16, 185, 129, 0.14); stroke: #059669; stroke-width: 1.5; }
    .sk2 .c-red    { fill: rgba(239, 68, 68, 0.13);  stroke: #dc2626; stroke-width: 1.5; }
    .sk2 .c-amber  { fill: rgba(245, 158, 11, 0.16); stroke: #d97706; stroke-width: 1.5; }
    .sk2 .c-idle   { fill: rgba(var(--color-neutral-300), 0.35); stroke: rgb(var(--color-neutral-400)); stroke-width: 1.2; stroke-dasharray: 4 3; }
    .sk2 .c-idx    { fill: rgba(var(--color-neutral-200), 0.72); stroke: rgb(var(--color-neutral-400)); stroke-width: 1.2; }
    .sk2 .line-b   { stroke: #2563eb; stroke-width: 1.8; fill: none; }
    .sk2 .line-g   { stroke: #059669; stroke-width: 1.8; fill: none; }
    .sk2 .line-r   { stroke: #dc2626; stroke-width: 1.8; stroke-dasharray: 5 4; fill: none; }
    .sk2 .line-n   { stroke: rgb(var(--color-neutral-500)); stroke-width: 1.6; fill: none; }
    html.dark .sk2 .t-title  { fill: rgb(var(--color-neutral-100)); }
    html.dark .sk2 .t-head   { fill: rgb(var(--color-neutral-100)); }
    html.dark .sk2 .t-lbl    { fill: rgb(var(--color-neutral-100)); }
    html.dark .sk2 .t-sub    { fill: rgb(var(--color-neutral-400)); }
    html.dark .sk2 .t-code   { fill: rgb(var(--color-neutral-100)); }
    html.dark .sk2 .t-b      { fill: #60a5fa; }
    html.dark .sk2 .t-g      { fill: #34d399; }
    html.dark .sk2 .t-r      { fill: #f87171; }
    html.dark .sk2 .c-panel  { fill: rgba(var(--color-neutral-800), 0.35); stroke: rgb(var(--color-neutral-700)); }
    html.dark .sk2 .c-blue   { fill: rgba(59, 130, 246, 0.22); stroke: #60a5fa; }
    html.dark .sk2 .c-green  { fill: rgba(16, 185, 129, 0.22); stroke: #34d399; }
    html.dark .sk2 .c-red    { fill: rgba(239, 68, 68, 0.22);  stroke: #f87171; }
    html.dark .sk2 .c-amber  { fill: rgba(245, 158, 11, 0.22); stroke: #fbbf24; }
    html.dark .sk2 .c-idle   { fill: rgba(var(--color-neutral-700), 0.35); stroke: rgb(var(--color-neutral-600)); }
    html.dark .sk2 .c-idx    { fill: rgba(var(--color-neutral-700), 0.7); stroke: rgb(var(--color-neutral-500)); }
    html.dark .sk2 .line-b   { stroke: #60a5fa; }
    html.dark .sk2 .line-g   { stroke: #34d399; }
    html.dark .sk2 .line-r   { stroke: #f87171; }
    html.dark .sk2 .line-n   { stroke: rgb(var(--color-neutral-400)); }
  </style>
  <defs>
    <marker id="sk2-arr-b" viewBox="0 0 10 10" refX="8" refY="5" markerWidth="6" markerHeight="6" orient="auto"><path d="M1,1 L9,5 L1,9 z" fill="#3b82f6"/></marker>
    <marker id="sk2-arr-g" viewBox="0 0 10 10" refX="8" refY="5" markerWidth="6" markerHeight="6" orient="auto"><path d="M1,1 L9,5 L1,9 z" fill="#10b981"/></marker>
    <marker id="sk2-arr-r" viewBox="0 0 10 10" refX="8" refY="5" markerWidth="6" markerHeight="6" orient="auto"><path d="M1,1 L9,5 L1,9 z" fill="#ef4444"/></marker>
    <marker id="sk2-arr-n" viewBox="0 0 10 10" refX="8" refY="5" markerWidth="6" markerHeight="6" orient="auto"><path d="M1,1 L9,5 L1,9 z" fill="rgb(var(--color-neutral-400))"/></marker>
  </defs>
  <g class="sk2">
    <text x="410" y="25" text-anchor="middle" class="t-title">listen() 双队列模型：三次握手进队、accept() 消费与队列溢出</text>
    <rect x="16" y="46" width="146" height="218" rx="10" class="c-panel"/>
    <text x="89" y="70" text-anchor="middle" class="t-head">客户端握手</text>
    <rect x="26" y="84" width="126" height="46" rx="8" class="c-blue"/>
    <text x="89" y="104" text-anchor="middle" class="t-lbl">① 发送 SYN</text>
    <text x="89" y="122" text-anchor="middle" class="t-sub">进入 SYN_SENT</text>
    <rect x="26" y="142" width="126" height="42" rx="8" class="c-idx"/>
    <text x="89" y="167" text-anchor="middle" class="t-lbl">② 收 SYN + ACK</text>
    <rect x="26" y="196" width="126" height="52" rx="8" class="c-green"/>
    <text x="89" y="218" text-anchor="middle" class="t-lbl">③ 回复 ACK</text>
    <text x="89" y="237" text-anchor="middle" class="t-sub">进入 ESTABLISHED</text>
    <rect x="196" y="46" width="192" height="218" rx="10" class="c-amber"/>
    <text x="292" y="70" text-anchor="middle" class="t-head">半连接队列 (SYN)</text>
    <text x="292" y="90" text-anchor="middle" class="t-sub">状态：SYN_RECV</text>
    <rect x="210" y="102" width="164" height="32" rx="6" class="c-blue"/>
    <text x="292" y="122" text-anchor="middle" class="t-code">req_sock #1</text>
    <rect x="210" y="140" width="164" height="32" rx="6" class="c-blue"/>
    <text x="292" y="160" text-anchor="middle" class="t-code">req_sock #2</text>
    <rect x="210" y="178" width="164" height="32" rx="6" class="c-idle"/>
    <text x="292" y="198" text-anchor="middle" class="t-sub">空闲槽位</text>
    <text x="292" y="232" text-anchor="middle" class="t-sub">受 syn_backlog 与 backlog 约束</text>
    <text x="292" y="250" text-anchor="middle" class="t-sub">满时由 tcp_syncookies 兜底</text>
    <rect x="436" y="46" width="194" height="218" rx="10" class="c-green"/>
    <text x="533" y="70" text-anchor="middle" class="t-head">全连接队列 (Accept)</text>
    <text x="533" y="90" text-anchor="middle" class="t-sub">状态：ESTABLISHED</text>
    <rect x="450" y="102" width="166" height="32" rx="6" class="c-green"/>
    <text x="533" y="122" text-anchor="middle" class="t-code">sock #1（队头）</text>
    <rect x="450" y="140" width="166" height="32" rx="6" class="c-green"/>
    <text x="533" y="160" text-anchor="middle" class="t-code">sock #2</text>
    <rect x="450" y="178" width="166" height="32" rx="6" class="c-idle"/>
    <text x="533" y="198" text-anchor="middle" class="t-sub">ss 查 Recv-Q / Send-Q</text>
    <text x="533" y="232" text-anchor="middle" class="t-sub">min(backlog, somaxconn)</text>
    <text x="533" y="250" text-anchor="middle" class="t-sub">握手完成由内核自动入队</text>
    <rect x="666" y="46" width="138" height="218" rx="10" class="c-panel"/>
    <text x="735" y="70" text-anchor="middle" class="t-head">服务端进程</text>
    <rect x="676" y="96" width="118" height="58" rx="8" class="c-blue"/>
    <text x="735" y="120" text-anchor="middle" class="t-code">accept()</text>
    <text x="735" y="140" text-anchor="middle" class="t-sub">从队头摘出连接</text>
    <line x1="735" y1="154" x2="735" y2="184" class="line-n" marker-end="url(#sk2-arr-n)"/>
    <rect x="676" y="188" width="118" height="58" rx="8" class="c-green"/>
    <text x="735" y="212" text-anchor="middle" class="t-code">新 conn_fd</text>
    <text x="735" y="232" text-anchor="middle" class="t-sub">listen_fd 不变</text>
    <line x1="152" y1="107" x2="192" y2="107" class="line-b" marker-end="url(#sk2-arr-b)"/>
    <text x="174" y="98" text-anchor="middle" class="t-b">SYN</text>
    <line x1="388" y1="155" x2="432" y2="155" class="line-g" marker-end="url(#sk2-arr-g)"/>
    <text x="412" y="145" text-anchor="middle" class="t-g">③ ACK</text>
    <line x1="630" y1="124" x2="672" y2="124" class="line-b" marker-end="url(#sk2-arr-b)"/>
    <line x1="533" y1="264" x2="533" y2="294" class="line-r" marker-end="url(#sk2-arr-r)"/>
    <text x="544" y="284" class="t-r">全连接队列满（溢出路径）</text>
    <rect x="16" y="298" width="164" height="62" rx="8" class="c-idx"/>
    <text x="98" y="322" text-anchor="middle" class="t-lbl">现场核查命令</text>
    <text x="98" y="344" text-anchor="middle" class="t-code">ss -lnt / nstat</text>
    <rect x="196" y="298" width="608" height="62" rx="8" class="c-red"/>
    <text x="500" y="322" text-anchor="middle" class="t-r">ListenOverflows / ListenDrops 计数递增</text>
    <text x="500" y="345" text-anchor="middle" class="t-lbl">tcp_abort_on_overflow=0（默认）：丢弃 ACK 触发重传；=1：直接回 RST 断开</text>
  </g>
</svg>
</figure>

要实时观察本机监听套接字的全连接队列积压（`Recv-Q`）与上限（`Send-Q`），直接用 `ss` 查最直观：

{{< article link="/posts/linux-cmd-ss/" showSummary=true >}}

---

### 6. `accept()` / `accept4()` 与 `connect()`

```c
#include <sys/socket.h>

int accept(int sockfd, struct sockaddr *addr, socklen_t *addrlen);
int accept4(int sockfd, struct sockaddr *addr, socklen_t *addrlen, int flags); // Linux 扩展，-std=c11 需加 #define _GNU_SOURCE
int connect(int sockfd, const struct sockaddr *addr, socklen_t addrlen);
```

- **`accept()` 不参与三次握手**：这是初学网络编程最容易混淆的一点。哪怕服务端进程正在执行慢计算、还没走到 `accept()`，只要 `listen()` 已经调用且队列没满，内核就会自动完成三次握手并把连接放进全连接队列。`accept()` 只负责从队头取出连接并分配一个新的 `conn_fd`。
- **优先使用 Linux 的 `accept4()`**：可以把 `SOCK_CLOEXEC | SOCK_NONBLOCK` 原子地设到新返回的 `conn_fd` 上，少一次 `fcntl()` 系统调用，也避免多线程 `fork + exec` 时的句柄泄漏。
- **`connect()` 的阻塞与非阻塞行为**：
  - 阻塞模式下，`connect()` 会一直等到三次握手完成返回 `0`，或失败返回 `-1`（例如目标端口没监听收到 `RST` 时报 `ECONNREFUSED`，中间路由丢包重传超时报 `ETIMEDOUT`）。
  - 非阻塞模式下，`connect()` 发出 `SYN` 后通常会立刻返回 `-1` 且 `errno == EINPROGRESS`。此时不要当成失败，而是把 `fd` 交给 `poll`/`epoll` 监听可写事件；可写就绪后，必须再调用 `getsockopt(fd, SOL_SOCKET, SO_ERROR, &err, &len)` 检查 `err == 0` 才能确认连接真正建立成功。

---

### 7. `send()` / `recv()` 与 TCP 字节流的短读短写

```c
#include <sys/socket.h>

ssize_t send(int sockfd, const void *buf, size_t len, int flags);
ssize_t recv(int sockfd, void *buf, size_t len, int flags);
```

相比通用 `write()` / `read()`，`send()` 和 `recv()` 多了一个 `flags` 参数（例如 `MSG_NOSIGNAL`、`MSG_PEEK`、`MSG_WAITALL`、`MSG_DONTWAIT`）。使用它们时有两个容易误判的细节：

1. **`send()` 返回成功，只代表数据拷贝进了本机内核发送缓冲区**：并不代表数据包已经发上网线，更不代表对端应用已经读到。如果对端接收缓慢导致发送缓冲区写满，阻塞模式下的 `send()` 会挂起等待，非阻塞模式下则返回 `-1` 且 `errno == EAGAIN` / `EWOULDBLOCK`。
2. **TCP 是没有消息边界的字节流（Stream）**：
   - 你调用一次 `send(fd, buf, 4096, 0)`，返回值完全可能是 `1448`（短写），剩余字节需要你继续循环发送；
   - 对端连续调用两次 `send("hello")` 和 `send("world")`，接收方一次 `recv()` 可能拿到 `"helloworld"`（俗称粘包），也可能先拿到 `"hel"` 再拿到 `"loworld"`（半包）。

因此工程上几乎不会裸调一次 `send()` 就认为发完了，而是封装循环收发辅助函数，并妥善处理 `EINTR`（被信号中断）和 `MSG_NOSIGNAL`（阻止向已关闭对端写入时触发默认杀进程的 `SIGPIPE`）：

```c
#include <errno.h>
#include <stddef.h>
#include <sys/socket.h>

// 循环写完 len 字节；成功返回 0，失败返回 -1（errno 保留）
int send_all(int fd, const void *buf, size_t len) {
    const unsigned char *p = (const unsigned char *)buf;
    size_t sent = 0;
    while (sent < len) {
        // MSG_NOSIGNAL 避免对端断开时触发 SIGPIPE 直接终止进程，改为返回 -1 并置 EPIPE
        ssize_t n = send(fd, p + sent, len - sent, MSG_NOSIGNAL);
        if (n < 0) {
            if (errno == EINTR) {
                continue; // 被信号打断，安全重试
            }
            return -1;
        }
        sent += (size_t)n;
    }
    return 0;
}

// 精确读满 len 字节；返回 len 表示读满，0 表示对端正常关闭（EOF），介于 1..len-1 表示半途断连截断，-1 表示出错
ssize_t recv_exact(int fd, void *buf, size_t len) {
    unsigned char *p = (unsigned char *)buf;
    size_t got = 0;
    while (got < len) {
        ssize_t n = recv(fd, p + got, len - got, 0);
        if (n < 0) {
            if (errno == EINTR) {
                continue;
            }
            return -1;
        }
        if (n == 0) {
            return (ssize_t)got; // 对端发送 FIN，如果 got < len 则属于半途断连
        }
        got += (size_t)n;
    }
    return (ssize_t)got;
}
```

要在无边界的 TCP 字节流上切出清晰的应用层消息，通常采用三种分帧约定之一：

| 分帧方式       | 做法示例                             | 适用场景                               |
| :------------- | :----------------------------------- | :------------------------------------- |
| **定长消息**   | 每条报文固定 64 字节，不足补零       | 极简内部控制指令、行情定长结构         |
| **分隔符定界** | 以 `\n` 或 `\r\n\r\n` 结尾           | HTTP/1.1 请求头、Redis RESP、文本协议  |
| **长度前缀**   | 固定 4 字节大端长度头 + 变长载荷体   | 自定义 RPC、Protobuf 传输（工程最常用） |

---

### 8. `close()` vs `shutdown()` 与 `TIME_WAIT` 的意义

```c
#include <unistd.h>
#include <sys/socket.h>

int close(int fd);
int shutdown(int sockfd, int how); // how: SHUT_RD / SHUT_WR / SHUT_RDWR
```

两者的核心差异体现在**引用计数**和**关闭方向**上：

- **`close(fd)`**：把对应 `struct file` 的引用计数 `f_count` 减 1。如果进程曾经 `fork()` 或 `dup()` 共享过该套接字，只要还有其他进程拿着这份引用，`close()` 就**不会**立刻发 `FIN`；直到引用计数归零，内核才会同时关闭读写两个方向并回收资源。
- **`shutdown(fd, SHUT_WR)`**：无视引用计数，立即向对端发送 `FIN` 触发 TCP 半关闭（Half-Close），告知对端本端不再写入，同时保留读通道继续接收对端剩余的响应数据。注意 `shutdown()` 不会释放文件描述符本身，读完后仍须调用 `close(fd)`。

在四次挥手中，**主动发起关闭（先发 `FIN`）的那一端**在收到对端 `FIN` 并回出最后一个 `ACK` 后，会进入 **`TIME_WAIT`** 状态并停留 **`2 MSL`**（Linux 内核将 `TCP_TIMEWAIT_LEN` 硬编码为固定 60 秒）。它解决两个真实网络问题：

1. **兜底最后一个 `ACK` 丢包**：如果最后一个 `ACK` 在路上丢了，对端超时重传 `FIN`，处于 `TIME_WAIT` 的本端还能再补回一次 `ACK`；若直接销毁连接，本端只能回 `RST`，导致对端收到异常报错。
2. **隔离网络中迟到的旧报文**：确保本条连接在路由器里迷路的延迟分组全部过期消亡，不至于被相同四元组（源 IP、源端口、目的 IP、目的端口）的新连接错误接收。

> [!NOTE]
> **`TIME_WAIT` 与 `CLOSE_WAIT` 的归属完全不同：**
> - **`TIME_WAIT`** 出现在主动关闭方，属于 TCP 正常机制；服务端通过 `SO_REUSEADDR` 允许重绑端口，客户端若短连接过高耗尽临时端口则优先考虑长连接池化或扩大 `ip_local_port_range`（不要再查老教程去开 `tcp_tw_recycle`，该参数在 Linux 4.12 已被彻底移除，且在 NAT 环境下会导致严重丢包）。
> - **`CLOSE_WAIT`** 出现在被动关闭方（收到对端 `FIN` 后回复了 `ACK`，但本端应用迟迟未调 `close()`）。只要看到 `CLOSE_WAIT` 持续累积，基本就是代码里漏掉了读到 EOF 后的关闭路径或发生死锁，需要直接修代码。

---

## 四、 TCP 与 UDP 套接字核心差异及后续演进

虽然本文以 TCP 为主线，但 Socket API 同样承载无连接的 UDP（`SOCK_DGRAM`）。两者在系统调用和语义上的主要区别如下：

| 对比维度         | TCP (`SOCK_STREAM`)                          | UDP (`SOCK_DGRAM`)                                        |
| :--------------- | :------------------------------------------- | :-------------------------------------------------------- |
| **连接与握手**   | 面向连接，服务端需 `listen()` + `accept()`   | 无连接，服务端 `bind()` 后直接 `recvfrom()` 收包          |
| **数据边界**     | **无消息边界（字节流）**，发两次可能合并读一次，需自行分帧 | **保留消息边界**，一次 `sendto()` 对应一次 `recvfrom()`（缓冲过小会截断） |
| **可靠性与顺序** | 保证不丢包、不重复、按序到达，带流控与拥塞控制 | 跨网络尽力交付，可能丢包或乱序（仅本机 `AF_UNIX` 内核队列下可靠有序） |
| **常用收发调用** | `send()` / `recv()` 或 `read()` / `write()`  | `sendto()` / `recvfrom()`（每次携带或取回对端地址）       |
| **典型适用场景** | 不能丢数据的场景：HTTP/HTTPS、数据库、SSH、文件传输、文本消息 | 低延迟、容忍丢包或单包问答：DNS 查询、音视频通话、实时游戏同步、监控上报、QUIC/HTTP3 |

下面用两段可直接编译运行的极简单次 Echo 服务端代码，把两者最核心的调用链差异放在一起对照（UDP 无需 `listen()` 和 `accept()`，直接收发带对端地址的整包；带循环与信号退出的完整服务端见第五节）：

{{< tabs >}}
{{< tab label="极简 TCP Echo（8080）" >}}
```c
#include <arpa/inet.h>
#include <netinet/in.h>
#include <stdio.h>
#include <sys/socket.h>
#include <unistd.h>

int main(void) {
    int lfd = socket(AF_INET, SOCK_STREAM | SOCK_CLOEXEC, 0);
    if (lfd < 0) { perror("socket"); return 1; }

    int opt = 1;
    setsockopt(lfd, SOL_SOCKET, SO_REUSEADDR, &opt, sizeof(opt));

    struct sockaddr_in addr = {
        .sin_family = AF_INET,
        .sin_port = htons(8080),
        .sin_addr = { .s_addr = htonl(INADDR_ANY) }
    };
    if (bind(lfd, (struct sockaddr *)&addr, sizeof(addr)) < 0 ||
        listen(lfd, SOMAXCONN) < 0) {
        perror("bind/listen");
        close(lfd);
        return 1;
    }

    // TCP 独有：从全连接队列取出一个已完成三次握手的连接 fd
    int cfd = accept(lfd, NULL, NULL);
    if (cfd >= 0) {
        char buf[1024];
        ssize_t n = recv(cfd, buf, sizeof(buf), 0);
        if (n > 0) {
            (void)send(cfd, buf, (size_t)n, MSG_NOSIGNAL); // 单次最小演示
        }
        close(cfd);
    }
    close(lfd);
    return 0;
}
```
{{< /tab >}}
{{< tab label="极简 UDP Echo（8081）" >}}
```c
#include <arpa/inet.h>
#include <netinet/in.h>
#include <stdio.h>
#include <sys/socket.h>
#include <unistd.h>

int main(void) {
    int ufd = socket(AF_INET, SOCK_DGRAM | SOCK_CLOEXEC, 0);
    if (ufd < 0) { perror("socket"); return 1; }

    struct sockaddr_in addr = {
        .sin_family = AF_INET,
        .sin_port = htons(8081),
        .sin_addr = { .s_addr = htonl(INADDR_ANY) }
    };
    if (bind(ufd, (struct sockaddr *)&addr, sizeof(addr)) < 0) {
        perror("bind");
        close(ufd);
        return 1;
    }
    // UDP 没有 listen()，也没有 accept()，绑定端口后直接收包

    char buf[1024];
    struct sockaddr_storage peer;
    socklen_t peer_len = sizeof(peer);
    ssize_t n = recvfrom(ufd, buf, sizeof(buf), 0,
                         (struct sockaddr *)&peer, &peer_len);
    if (n >= 0) {
        // UDP 允许合法的 0 字节数据报，n == 0 不代表连接关闭
        (void)sendto(ufd, buf, (size_t)n, 0,
                     (struct sockaddr *)&peer, peer_len); // 凭拿到的对端地址回包
    }
    close(ufd);
    return 0;
}
```
{{< /tab >}}
{{< /tabs >}}

快速命令行验证（分别编译运行后，用 `nc` 发送测试报文即可收到原样回显）：

```bash
gcc -std=c11 -Wall -Wextra -O2 tcp_min.c -o tcp_min && ./tcp_min   # 另一终端：nc 127.0.0.1 8080
gcc -std=c11 -Wall -Wextra -O2 udp_min.c -o udp_min && ./udp_min   # 另一终端：nc -u 127.0.0.1 8081
```

关于 `nc`（Ncat）用于本地 TCP/UDP 收发验证、半关闭与端口探测的详细用法，见 Linux 命令专栏：

{{< article link="/posts/linux-cmd-nc/" showSummary=true >}}

> [!TIP]
> **UDP 也可以调用 `connect()`**：对 UDP 套接字调用 `connect()` 不会触发任何网络握手，而是告诉内核“记住这个默认对端地址”。好处有两点：后续可直接用 `send()`/`recv()` 免去重复传地址，且内核会把对端返回的异步 ICMP 端口不可达错误通过 `ECONNREFUSED` 上报给进程（未 `connect` 的 UDP 套接字默认收不到这类错误）。

**关于并发模型的边界**：在默认阻塞模式下，单线程服务端如果依次执行 `accept()` 再循环 `recv()`，当前客户端断开前，其他新连接只能留在全连接队列里排队。要让单线程同时处理大量并发连接，通常需要把 Socket 设为非阻塞（`SOCK_NONBLOCK`）并交给 `epoll` 统一监听就绪事件，这部分留到「Linux 笔记」后续的 I/O 多路复用专题再展开。

---

## 五、 完整可编译运行的 POSIX C 实战示例

下面给出一套可直接用 `gcc` 编译验证的最小 TCP Echo 服务端与客户端，完整涵盖了 `getaddrinfo()`、`SOCK_CLOEXEC`、`SO_REUSEADDR`、`accept4()`、`send_all()`、`MSG_NOSIGNAL`、`SIGINT` 优雅退出以及 `shutdown(SHUT_WR)` 半关闭流程：

<details>
<summary>点击展开完整源码：tcp_echo_server.c（支持 IPv4/IPv6、优雅退出与短写保护）</summary>

```c
#define _GNU_SOURCE
#include <arpa/inet.h>
#include <errno.h>
#include <netdb.h>
#include <signal.h>
#include <stdio.h>
#include <stdlib.h>
#include <string.h>
#include <sys/socket.h>
#include <sys/types.h>
#include <unistd.h>

static volatile sig_atomic_t g_stop = 0;

static void handle_sigint(int signo) {
    (void)signo;
    g_stop = 1;
}

static int send_all(int fd, const void *buf, size_t len) {
    const unsigned char *p = (const unsigned char *)buf;
    size_t sent = 0;
    while (sent < len) {
        ssize_t n = send(fd, p + sent, len - sent, MSG_NOSIGNAL);
        if (n < 0) {
            if (errno == EINTR) {
                if (g_stop) {
                    return -1;
                }
                continue;
            }
            return -1;
        }
        sent += (size_t)n;
    }
    return 0;
}

static int create_listen_socket(const char *host, const char *port) {
    struct addrinfo hints, *res = NULL;
    memset(&hints, 0, sizeof(hints));
    hints.ai_family   = AF_UNSPEC; // 根据 host 自动兼容 IPv4（如 127.0.0.1）与 IPv6（如 ::1）
    hints.ai_socktype = SOCK_STREAM;
    hints.ai_flags    = AI_PASSIVE;

    int rc = getaddrinfo(host, port, &hints, &res);
    if (rc != 0) {
        fprintf(stderr, "getaddrinfo failed: %s\n", gai_strerror(rc));
        return -1;
    }

    int listen_fd = -1;
    for (struct addrinfo *p = res; p != NULL; p = p->ai_next) {
        int fd = socket(p->ai_family, p->ai_socktype | SOCK_CLOEXEC, p->ai_protocol);
        if (fd < 0) {
            continue;
        }
        int reuse = 1;
        if (setsockopt(fd, SOL_SOCKET, SO_REUSEADDR, &reuse, sizeof(reuse)) < 0) {
            perror("setsockopt(SO_REUSEADDR)");
            close(fd);
            continue;
        }
        if (bind(fd, p->ai_addr, p->ai_addrlen) < 0) {
            perror("bind");
            close(fd);
            continue;
        }
        if (listen(fd, SOMAXCONN) < 0) {
            perror("listen");
            close(fd);
            continue;
        }
        listen_fd = fd;
        break;
    }

    freeaddrinfo(res);
    return listen_fd;
}

static void format_peer(const struct sockaddr_storage *ss, char *out, size_t out_sz) {
    char ip[INET6_ADDRSTRLEN] = "unknown";
    uint16_t port = 0;
    if (ss->ss_family == AF_INET) {
        const struct sockaddr_in *in = (const struct sockaddr_in *)ss;
        inet_ntop(AF_INET, &in->sin_addr, ip, sizeof(ip));
        port = ntohs(in->sin_port);
        snprintf(out, out_sz, "%s:%u", ip, port);
    } else if (ss->ss_family == AF_INET6) {
        const struct sockaddr_in6 *in6 = (const struct sockaddr_in6 *)ss;
        inet_ntop(AF_INET6, &in6->sin6_addr, ip, sizeof(ip));
        port = ntohs(in6->sin6_port);
        snprintf(out, out_sz, "[%s]:%u", ip, port);
    } else {
        snprintf(out, out_sz, "%s:%u", ip, port);
    }
}

int main(int argc, char *argv[]) {
    const char *port = (argc >= 2) ? argv[1] : "8080";
    const char *host = (argc >= 3) ? argv[2] : "127.0.0.1";

    // 不设 SA_RESTART，确保 Ctrl+C 能立刻打断阻塞中的 accept4()
    struct sigaction sa;
    memset(&sa, 0, sizeof(sa));
    sa.sa_handler = handle_sigint;
    sigemptyset(&sa.sa_mask);
    if (sigaction(SIGINT, &sa, NULL) < 0) {
        perror("sigaction");
        return EXIT_FAILURE;
    }

    int listen_fd = create_listen_socket(host, port);
    if (listen_fd < 0) {
        fprintf(stderr, "failed to listen on %s:%s\n", host, port);
        return EXIT_FAILURE;
    }
    printf("listening on %s:%s (Ctrl+C to stop)\n", host, port);
    fflush(stdout);

    while (!g_stop) {
        struct sockaddr_storage peer;
        socklen_t peer_len = sizeof(peer);
        int conn_fd = accept4(listen_fd, (struct sockaddr *)&peer, &peer_len, SOCK_CLOEXEC);
        if (conn_fd < 0) {
            if (errno == EINTR) {
                continue;
            }
            perror("accept4");
            break;
        }

        char peer_str[INET6_ADDRSTRLEN + 16];
        format_peer(&peer, peer_str, sizeof(peer_str));
        printf("accepted %s (fd=%d)\n", peer_str, conn_fd);

        char buf[4096];
        for (;;) {
            ssize_t n = recv(conn_fd, buf, sizeof(buf), 0);
            if (n > 0) {
                if (send_all(conn_fd, buf, (size_t)n) < 0) {
                    perror("send_all");
                    break;
                }
            } else if (n == 0) {
                printf("peer %s closed connection\n", peer_str);
                break;
            } else {
                if (errno == EINTR) {
                    if (g_stop) {
                        break;
                    }
                    continue;
                }
                perror("recv");
                break;
            }
        }
        close(conn_fd);
    }

    close(listen_fd);
    printf("server exited cleanly\n");
    return EXIT_SUCCESS;
}
```

</details>

<details>
<summary>点击展开完整源码：tcp_echo_client.c（使用 getaddrinfo 与 shutdown 半关闭）</summary>

```c
#define _GNU_SOURCE
#include <errno.h>
#include <netdb.h>
#include <stdio.h>
#include <stdlib.h>
#include <string.h>
#include <sys/socket.h>
#include <sys/types.h>
#include <unistd.h>

static int send_all(int fd, const void *buf, size_t len) {
    const unsigned char *p = (const unsigned char *)buf;
    size_t sent = 0;
    while (sent < len) {
        ssize_t n = send(fd, p + sent, len - sent, MSG_NOSIGNAL);
        if (n < 0) {
            if (errno == EINTR) {
                continue;
            }
            return -1;
        }
        sent += (size_t)n;
    }
    return 0;
}

static int connect_tcp(const char *host, const char *port) {
    struct addrinfo hints, *res = NULL;
    memset(&hints, 0, sizeof(hints));
    hints.ai_family   = AF_UNSPEC;
    hints.ai_socktype = SOCK_STREAM;

    int rc = getaddrinfo(host, port, &hints, &res);
    if (rc != 0) {
        fprintf(stderr, "getaddrinfo failed: %s\n", gai_strerror(rc));
        return -1;
    }

    int sock_fd = -1;
    for (struct addrinfo *p = res; p != NULL; p = p->ai_next) {
        int fd = socket(p->ai_family, p->ai_socktype | SOCK_CLOEXEC, p->ai_protocol);
        if (fd < 0) {
            continue;
        }
        if (connect(fd, p->ai_addr, p->ai_addrlen) == 0) {
            sock_fd = fd;
            break;
        }
        close(fd);
    }

    freeaddrinfo(res);
    return sock_fd;
}

int main(int argc, char *argv[]) {
    const char *host = (argc >= 2) ? argv[1] : "127.0.0.1";
    const char *port = (argc >= 3) ? argv[2] : "8080";
    const char *msg  = (argc >= 4) ? argv[3] : "hello linux socket\n";

    int fd = connect_tcp(host, port);
    if (fd < 0) {
        fprintf(stderr, "connect %s:%s failed\n", host, port);
        return EXIT_FAILURE;
    }

    if (send_all(fd, msg, strlen(msg)) < 0) {
        perror("send_all");
        close(fd);
        return EXIT_FAILURE;
    }

    // 触发半关闭：发完请求后立刻发 FIN，但保留读通道接收服务端全部回显
    shutdown(fd, SHUT_WR);

    char buf[4096];
    for (;;) {
        ssize_t n = recv(fd, buf, sizeof(buf), 0);
        if (n > 0) {
            fwrite(buf, 1, (size_t)n, stdout);
        } else if (n == 0) {
            break;
        } else if (errno != EINTR) {
            perror("recv");
            close(fd);
            return EXIT_FAILURE;
        }
    }

    close(fd);
    return EXIT_SUCCESS;
}
```

</details>

编译并验证运行（可在另一个终端顺手挂上 `strace` 或 `tcpdump -i lo` 对照观察）：

```bash
gcc -std=c11 -Wall -Wextra -O2 tcp_echo_server.c -o tcp_echo_server
gcc -std=c11 -Wall -Wextra -O2 tcp_echo_client.c -o tcp_echo_client

# 终端 1 启动服务端（默认绑定 127.0.0.1，也可传第 2 个参数如 "::1" 测 IPv6）
./tcp_echo_server 8080

# 终端 2 发起测试请求（Bash 中使用 $'...' 让 \n 解析为换行符）
./tcp_echo_client 127.0.0.1 8080 $'hello linux socket\n'
```

> [!TIP]- 给 C++ 项目的 RAII 建议
> 上面的示例用纯 C 手动管理 `close(fd)`，每个出错分支都要补 `close()`。如果在 C++ 代码里调用 POSIX Socket API，可以写一个十几行的 `UniqueFd` 包装类（禁用拷贝、实现移动构造与移动赋值、析构自动 `close()`），避免提前返回或抛出异常时漏掉关闭导致的文件描述符泄漏。

---

## 六、 排障工具链与常见 `errno` 排坑

线上或本地调试 Socket 故障时，按“**看内核状态（`ss`）→ 看系统调用与 `errno`（`strace`）→ 看链路层真实报文（`tcpdump`）**”的顺序排查，通常能很快把故障定位到具体一层。配套命令指南见 Linux 命令专栏：

{{< article link="/posts/linux-cmd-strace/" showSummary=true >}}

{{< article link="/posts/linux-cmd-tcpdump/" showSummary=true >}}

下面是编写和运维 Linux Socket 程序时最常碰到的五个坑点速查：

{{< accordion mode="collapse" separated="true" >}}
{{< accordionItem title="1. bind() 失败报 EADDRINUSE（Address already in use）" open="true" >}}
先用 `sudo ss -tanp 'sport = :<端口>'` 区分两种情况：
- 如果端口上正有另一个活跃 `LISTEN` 进程，需停掉旧进程或更换端口（多进程共享端口则需双方都设 `SO_REUSEPORT`）；
- 如果端口上没有 `LISTEN` 进程，只有大量旧连接残留的 `TIME-WAIT`，检查服务端是否在 `bind()` **之前**正确设置了 `SO_REUSEADDR`。
{{< /accordionItem >}}
{{< accordionItem title="2. send() 导致进程直接退出，或报 EPIPE / ECONNRESET" >}}
对端已经关闭套接字并发送 `FIN` 后，本端第一次向该连接写入可能只拷贝进本地缓冲区就返回成功，但数据包到达对端后会触发对端回发 `RST`（此时本端若调用 `recv()` 通常会看到 `ECONNRESET`）；如果本端继续对已收到 `RST` 的套接字写入，内核默认会向当前进程发送 **`SIGPIPE`** 信号，而 `SIGPIPE` 的默认动作是直接终止进程。服务端应在 `send()` 时传入 `MSG_NOSIGNAL`，或在程序启动时统一 `signal(SIGPIPE, SIG_IGN)`，将异常转化为可处理的 `EPIPE` 返回值。
{{< /accordionItem >}}
{{< accordionItem title="3. accept() / recv() 在运行中被信号打断返回 EINTR" >}}
阻塞型系统调用在等待期间如果进程收到并处理了某个信号（如 `SIGINT`、`SIGCHLD`），在未设置 `SA_RESTART` 时会提前返回 `-1` 且 `errno == EINTR`。这不属于套接字损坏，检查退出标志后在循环里重试即可（注意 `connect()` 被打断后不能直接盲目重调，需改为等待套接字可写并用 `getsockopt(SO_ERROR)` 检查结果）。
{{< /accordionItem >}}
{{< accordionItem title="4. 高并发下 accept() 报 EMFILE（Too many open files）" >}}
单个进程的打开文件数触及 `RLIMIT_NOFILE` 上限。需要注意两点：一是核查 `/proc/<pid>/limits` 并调高 `LimitNOFILE` / `ulimit -n`；二是如果采用水平触发（LT）事件循环，持续不取走队头连接会导致事件不断空转占满 CPU，工程上常见的兜底做法是预先打开一个空闲占位 `fd`（如 `/dev/null`），触发 `EMFILE` 时先关闭占位 `fd`、把队头连接 `accept` 后立刻 `close` 掉，再重新占回该占位 `fd`。
{{< /accordionItem >}}
{{< accordionItem title="5. 小包请求/响应固定多出约 40ms 延迟" >}}
这是 **Nagle 算法**与 **TCP Delayed ACK（Linux 默认 40ms）** 撞车的经典现象：当发送方连续两次小包 `write()`（例如把协议头和消息体分两次写）且前一个包还没收到 ACK 时，Nagle 会扣住第二包等 ACK，而对端又在等后续数据一起捎带确认，双方互等直到 40ms 延迟确认超时。解决办法是合并成一次写入（或用 `writev()` 聚集写），并对延迟敏感的协议开启 `TCP_NODELAY`。
{{< /accordionItem >}}
{{< /accordion >}}

[^1]: 参见 Linux man-pages `socket(7)` 对 `SO_SNDTIMEO` 的说明：若阻塞 `connect()` 因 `SO_SNDTIMEO` 超时中止，系统调用返回 `-1` 并置 `errno` 为 `EINPROGRESS`，而非 `recv`/`send` 超时时的 `EAGAIN`/`EWOULDBLOCK`。
[^2]: 参见 Linux man-pages `listen(2)` 与内核实现：Linux 4.4 起请求队列挂在监听套接字上，半连接（SYN）请求数同时受 `min(backlog, net.core.somaxconn)` 与 `net.ipv4.tcp_max_syn_backlog` 约束，队列满时依据 `net.ipv4.tcp_syncookies` 决定是否启用 SYN Cookies。
