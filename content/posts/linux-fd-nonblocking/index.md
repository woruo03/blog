---
title: "Linux 文件描述符与非阻塞 I/O 专题"
date: 2026-12-07
lastmod: 2026-12-10
description: "整理 Linux 文件描述符（fd）两层标志归属与非阻塞 I/O 机制，涵盖 *_NONBLOCK|*_CLOEXEC 原子创建、fcntl 安全修改、MSG_DONTWAIT 单次非阻塞、EAGAIN/EINPROGRESS 与非阻塞 connect 三步曲、普通磁盘文件特例及 epoll ET 衔接，附可编译运行的 POSIX C11 示例与 /proc/pid/fdinfo 排查速查。"
summary: "Linux 笔记专栏第三篇：梳理 FD 私有标志与 struct file 共享状态标志的边界、开启非阻塞 I/O 的三种方式、非阻塞 connect 与 EAGAIN 排空逻辑，以及为何非阻塞是 epoll ET 的前提，附可运行 C11 示例。"
tags: ["Linux", "文件描述符", "非阻塞 I/O", "系统调用", "网络编程"]
categories: ["学习笔记"]
series: ["linux-notes"]
series_order: 3
slug: "linux-fd-nonblocking"
draft: false
showTableOfContents: true
showZenMode: true
---

本文是「Linux 笔记」专栏的第三篇，整理 Linux 下文件描述符（File Descriptor，`fd`）的标志分层与非阻塞 I/O（`O_NONBLOCK`）：先说明 `FD_CLOEXEC` 和 `O_NONBLOCK` 在内核里分别存在哪一层，再对比设置非阻塞的三种方式，拆解各类系统调用在非阻塞模式下的真实行为（包括 `EAGAIN`、非阻塞 `connect()` 与普通磁盘文件特例），最后说明它与 `epoll` 的衔接，文末附可直接编译运行的 POSIX C11 示例与排查速查。

{{< badge >}}POSIX.1-2008 / 2024{{< /badge >}} {{< badge >}}Linux 2.6.28+{{< /badge >}}

---

## 一、 内核里的两层标志：为什么改 `O_NONBLOCK` 可能波及其他进程

在 Linux 里，进程手上的整数 `fd` 并不是内核对象的本体。从进程到具体的文件或套接字，内核至少经过三层结构：

1. **进程文件描述符表（`files_struct`）**：以整数 `fd` 为下标，保存指向内核 `struct file` 的指针以及该 `fd` 槽位私有的**描述符标志（File Descriptor Flags）**。目前 POSIX 定义的描述符标志只有 **`FD_CLOEXEC`**（`execve()` 执行新程序时自动关闭该 `fd`）。
2. **打开文件描述（Open File Description，`struct file`）**：每次调用 `open()`、`socket()`、`pipe2()` 等都会创建一条新的 `struct file`，存放读写偏移 `f_pos`、引用计数 `f_count` 和**文件状态标志（File Status Flags，`f_flags`）**——`O_NONBLOCK`、`O_APPEND`、`O_ASYNC` 等就存在这一层。
3. **底层对象（`inode` / `struct sock`）**：真正承载磁盘文件数据块、管道缓冲区或网络套接字收发队列。

两层标志最容易踩坑的地方在于：**通过 `dup()` / `dup2()` 复制，或者 `fork()` 继承得到的两个 `fd`，会指向同一份 `struct file`**。因此：

- 用 `fcntl(fd, F_SETFD, FD_CLOEXEC)` 修改的是本槽位私有的 `FD_CLOEXEC`，**不会影响**另一个指向同一 `struct file` 的 `fd`。
- 用 `fcntl(fd, F_SETFL, flags | O_NONBLOCK)` 修改的是共享 `struct file` 上的 `f_flags`，**所有共享该 `struct file` 的 `fd`（甚至父子进程）会同时变成非阻塞**。

<figure class="not-prose my-6">
<svg class="w-full h-auto" viewBox="0 0 820 364" role="img" aria-label="Linux 文件描述符表私有 FD_CLOEXEC 标志与共享 struct file 上 O_NONBLOCK 文件状态标志的分层归属示意图" xmlns="http://www.w3.org/2000/svg">
  <style>
    .nb1 { font-family: ui-sans-serif, system-ui, -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, "Noto Sans SC", sans-serif; }
    .nb1 .t-title { font-size: 15px; font-weight: 700; fill: rgb(var(--color-neutral-800)); }
    .nb1 .t-head  { font-size: 13.5px; font-weight: 700; fill: rgb(var(--color-neutral-800)); }
    .nb1 .t-lbl   { font-size: 12.5px; font-weight: 600; fill: rgb(var(--color-neutral-800)); }
    .nb1 .t-sub   { font-size: 12px; fill: rgb(var(--color-neutral-500)); }
    .nb1 .t-code  { font-size: 12px; font-weight: 600; font-family: ui-monospace, SFMono-Regular, Menlo, Consolas, "Noto Sans SC", sans-serif; fill: rgb(var(--color-neutral-800)); }
    .nb1 .t-b     { font-size: 12px; font-weight: 600; fill: #2563eb; }
    .nb1 .t-r     { font-size: 12px; font-weight: 600; fill: #dc2626; }
    .nb1 .t-a     { font-size: 12px; font-weight: 600; fill: #d97706; }
    .nb1 .c-panel  { fill: rgba(var(--color-neutral-200), 0.25); stroke: rgb(var(--color-neutral-300)); stroke-width: 1.2; }
    .nb1 .c-blue   { fill: rgba(59, 130, 246, 0.14); stroke: #2563eb; stroke-width: 1.5; }
    .nb1 .c-green  { fill: rgba(16, 185, 129, 0.14); stroke: #059669; stroke-width: 1.5; }
    .nb1 .c-violet { fill: rgba(139, 92, 246, 0.14); stroke: #7c3aed; stroke-width: 1.5; }
    .nb1 .c-red    { fill: rgba(239, 68, 68, 0.13);  stroke: #dc2626; stroke-width: 1.5; }
    .nb1 .c-amber  { fill: rgba(245, 158, 11, 0.16); stroke: #d97706; stroke-width: 1.5; }
    .nb1 .line-b   { stroke: #2563eb; stroke-width: 1.8; fill: none; }
    .nb1 .line-g   { stroke: #059669; stroke-width: 1.8; fill: none; }
    .nb1 .line-v   { stroke: #7c3aed; stroke-width: 1.8; fill: none; }
    html.dark .nb1 .t-title { fill: rgb(var(--color-neutral-100)); }
    html.dark .nb1 .t-head  { fill: rgb(var(--color-neutral-100)); }
    html.dark .nb1 .t-lbl   { fill: rgb(var(--color-neutral-100)); }
    html.dark .nb1 .t-sub   { fill: rgb(var(--color-neutral-400)); }
    html.dark .nb1 .t-code  { fill: rgb(var(--color-neutral-100)); }
    html.dark .nb1 .t-b     { fill: #60a5fa; }
    html.dark .nb1 .t-r     { fill: #f87171; }
    html.dark .nb1 .t-a     { fill: #fbbf24; }
    html.dark .nb1 .c-panel  { fill: rgba(var(--color-neutral-800), 0.35); stroke: rgb(var(--color-neutral-700)); }
    html.dark .nb1 .c-blue   { fill: rgba(59, 130, 246, 0.22); stroke: #60a5fa; }
    html.dark .nb1 .c-green  { fill: rgba(16, 185, 129, 0.22); stroke: #34d399; }
    html.dark .nb1 .c-violet { fill: rgba(139, 92, 246, 0.24); stroke: #a78bfa; }
    html.dark .nb1 .c-red    { fill: rgba(239, 68, 68, 0.22);  stroke: #f87171; }
    html.dark .nb1 .c-amber  { fill: rgba(245, 158, 11, 0.22); stroke: #fbbf24; }
    html.dark .nb1 .line-b   { stroke: #60a5fa; }
    html.dark .nb1 .line-g   { stroke: #34d399; }
    html.dark .nb1 .line-v   { stroke: #a78bfa; }
  </style>
  <defs>
    <marker id="nb1-arr-b" viewBox="0 0 10 10" refX="8" refY="5" markerWidth="6" markerHeight="6" orient="auto"><path d="M1,1 L9,5 L1,9 z" fill="#3b82f6"/></marker>
    <marker id="nb1-arr-g" viewBox="0 0 10 10" refX="8" refY="5" markerWidth="6" markerHeight="6" orient="auto"><path d="M1,1 L9,5 L1,9 z" fill="#10b981"/></marker>
    <marker id="nb1-arr-v" viewBox="0 0 10 10" refX="8" refY="5" markerWidth="6" markerHeight="6" orient="auto"><path d="M1,1 L9,5 L1,9 z" fill="#8b5cf6"/></marker>
  </defs>
  <g class="nb1">
    <text x="410" y="25" text-anchor="middle" class="t-title">Linux FD 两层标志归属：F_SETFD（私有）vs F_SETFL（跨 dup / fork 共享）</text>
    <rect x="16" y="44" width="234" height="236" rx="10" class="c-panel"/>
    <text x="133" y="68" text-anchor="middle" class="t-head">进程 FD 表（files_struct）</text>
    <rect x="30" y="84" width="206" height="78" rx="8" class="c-blue"/>
    <text x="133" y="106" text-anchor="middle" class="t-lbl">fd = 3（原句柄）</text>
    <text x="133" y="127" text-anchor="middle" class="t-b">FD_CLOEXEC = 1</text>
    <text x="133" y="148" text-anchor="middle" class="t-sub">F_SETFD 仅作用于本槽</text>
    <rect x="30" y="182" width="206" height="78" rx="8" class="c-violet"/>
    <text x="133" y="204" text-anchor="middle" class="t-lbl">fd = 4（dup / fork）</text>
    <text x="133" y="225" text-anchor="middle" class="t-lbl">FD_CLOEXEC = 0</text>
    <text x="133" y="246" text-anchor="middle" class="t-sub">私有标志与 fd=3 互不干扰</text>
    <rect x="304" y="44" width="268" height="236" rx="10" class="c-panel"/>
    <text x="438" y="68" text-anchor="middle" class="t-head">打开文件描述（struct file）</text>
    <rect x="318" y="84" width="240" height="176" rx="8" class="c-amber"/>
    <text x="438" y="106" text-anchor="middle" class="t-lbl">共享同一内核 struct file</text>
    <rect x="330" y="118" width="216" height="58" rx="6" class="c-red"/>
    <text x="438" y="139" text-anchor="middle" class="t-code">f_flags: O_NONBLOCK</text>
    <text x="438" y="160" text-anchor="middle" class="t-r">F_SETFL 改动对双方同时生效</text>
    <text x="438" y="200" text-anchor="middle" class="t-lbl">f_pos（共享偏移）</text>
    <text x="438" y="223" text-anchor="middle" class="t-code">f_count = 2</text>
    <text x="438" y="246" text-anchor="middle" class="t-sub">O_APPEND / O_ASYNC 也在此层</text>
    <rect x="626" y="44" width="178" height="236" rx="10" class="c-panel"/>
    <text x="715" y="68" text-anchor="middle" class="t-head">底层内核对象</text>
    <rect x="640" y="108" width="150" height="128" rx="8" class="c-green"/>
    <text x="715" y="140" text-anchor="middle" class="t-code">inode / sock</text>
    <text x="715" y="166" text-anchor="middle" class="t-sub">磁盘文件、管道环</text>
    <text x="715" y="188" text-anchor="middle" class="t-sub">或 Socket 缓冲区</text>
    <text x="715" y="214" text-anchor="middle" class="t-sub">（独立于 fd 标志）</text>
    <path d="M236,123 C272,123 280,148 314,148" class="line-b" marker-end="url(#nb1-arr-b)"/>
    <path d="M236,221 C272,221 280,196 314,196" class="line-v" marker-end="url(#nb1-arr-v)"/>
    <line x1="558" y1="172" x2="636" y2="172" class="line-g" marker-end="url(#nb1-arr-g)"/>
    <rect x="16" y="294" width="788" height="56" rx="8" class="c-amber"/>
    <text x="410" y="317" text-anchor="middle" class="t-a">对共享 fd（如终端 STDIN_FILENO 或 fork 继承的句柄）做 F_SETFL(O_NONBLOCK)，会波及所有共享进程</text>
    <text x="410" y="338" text-anchor="middle" class="t-sub">只改单次 Socket 调用而不动 struct file 时，可改用 recv / send 的 MSG_DONTWAIT 标志</text>
  </g>
</svg>
</figure>

> [!WARNING]
> **别随手把 `STDIN_FILENO`（`fd=0`）改成非阻塞后不还原：**
> 终端程序启动时，标准输入通常继承自父 shell 的同一份终端 `struct file`。如果在程序里把 `fd=0` 设成 `O_NONBLOCK` 且退出前没有还原，父 shell 读终端也可能立刻收到 `EAGAIN`，严重时直接把当前终端会话踢退出去。

---

## 二、 把 FD 设为非阻塞的三种方式

在 Linux 上把文件描述符切到非阻塞模式，工程上按场景分为三种做法：

### 1. 推荐：创建 FD 时一步到位（原子生效、零额外系统调用）

凡是自己创建的新 `fd`，都应该在创建系统调用里直接传入对应的 `*_NONBLOCK`（并顺手按位或 `*_CLOEXEC`）：

| 系统调用 | 非阻塞 + CLOEXEC 标志组合 | 说明与注意事项 |
| :-- | :-- | :-- |
| `socket()` | `SOCK_STREAM \| SOCK_NONBLOCK \| SOCK_CLOEXEC` | 同样适用于 `SOCK_DGRAM`、`SOCK_SEQPACKET` 与 `AF_UNIX` |
| `accept4()` | `SOCK_NONBLOCK \| SOCK_CLOEXEC` | 需 `#define _GNU_SOURCE`；**Linux 下 `accept()` 不继承 `listen_fd` 的 `O_NONBLOCK`**[^2] |
| `eventfd()` | `EFD_NONBLOCK \| EFD_CLOEXEC` | 配合共享内存唤醒 `epoll` 的标准写法 |
| `timerfd_create()` | `TFD_NONBLOCK \| TFD_CLOEXEC` | 将定时超时事件接入 `epoll` |
| `signalfd()` | `SFD_NONBLOCK \| SFD_CLOEXEC` | 将屏蔽后的异步信号转为同步可读 `fd` |
| `pipe2()` | `O_NONBLOCK \| O_CLOEXEC` | 需 `#define _GNU_SOURCE`；同时作用于读端 `fd[0]` 与写端 `fd[1]` |
| `open()` / `openat()` | `O_NONBLOCK \| O_CLOEXEC` | 对 FIFO、串口/终端有效；普通磁盘文件会忽略 `O_NONBLOCK` |

这样写有两个实际收益：

1. **省去额外系统调用**：创建时一步到位只需要 1 次系统调用；如果创建后再用 `fcntl` 补设 `O_NONBLOCK` 和 `FD_CLOEXEC`，总共要多出 3～4 次 `fcntl` 往返。
2. **消除多线程 `fork + exec` 竞态窗口**：如果线程 A 刚调完 `socket()` 还没来得及调 `fcntl(fd, F_SETFD, FD_CLOEXEC)`，线程 B 恰好执行了 `fork() + execve()`，这个本该关闭的 `fd` 就会意外泄漏给子进程。传 `*_CLOEXEC` 由内核原子设置，消除这个竞态窗口。

### 2. 通用：对已存在的 FD 用 `fcntl` 修改（POSIX 通用写法）

如果拿到的是已经创建好的 `fd`（比如外部库返回的 `fd`、标准输入输出，或老式未用 `accept4` / `pipe2` 创建的句柄），则用 `fcntl()` 按“先读后改再写回”的固定套路修改：

{{< tabs >}}
{{< tab label="POSIX C11 封装（推荐）" >}}
```c
#define _POSIX_C_SOURCE 200809L
#include <fcntl.h>

// 修改文件状态标志（struct file::f_flags）：必须先 F_GETFL 再按位或
int set_nonblocking(int fd) {
    int flags = fcntl(fd, F_GETFL, 0);
    if (flags < 0) {
        return -1;
    }
    if (flags & O_NONBLOCK) {
        return 0; // 已是非阻塞，省去一次 F_SETFL
    }
    return fcntl(fd, F_SETFL, flags | O_NONBLOCK);
}

// 修改描述符标志（files_struct 私有）：走 F_GETFD / F_SETFD
int set_cloexec(int fd) {
    int flags = fcntl(fd, F_GETFD, 0);
    if (flags < 0) {
        return -1;
    }
    return fcntl(fd, F_SETFD, flags | FD_CLOEXEC);
}
```
{{< /tab >}}
{{< tab label="C++ 写法对照" >}}
```cpp
#include <fcntl.h>

inline bool set_nonblocking(int fd) noexcept {
    int flags = ::fcntl(fd, F_GETFL, 0);
    if (flags < 0) {
        return false;
    }
    if ((flags & O_NONBLOCK) != 0) {
        return true;
    }
    return ::fcntl(fd, F_SETFL, flags | O_NONBLOCK) == 0;
}
```
{{< /tab >}}
{{< /tabs >}}

> [!IMPORTANT]
> **千万别省略 `F_GETFL` 直接写 `fcntl(fd, F_SETFL, O_NONBLOCK)`：**
> `F_SETFL` 会把可写的状态标志整体覆盖为传入值。省略 `F_GETFL` 会把该 `fd` 原先的 `O_APPEND`、`O_DIRECT`、`O_ASYNC` 等标志直接清空。另外，别把 `O_CLOEXEC` 传给 `F_SETFL`——Linux 内核会静默忽略它，设 close-on-exec 必须走 `F_SETFD` + `FD_CLOEXEC`。

关于 `fcntl` 的全部命令族（`F_DUPFD_CLOEXEC`、POSIX 记录锁与 OFD 锁、调整管道容量 `F_SETPIPE_SZ`、`memfd` 密封 `F_ADD_SEALS` 等），见专栏下一篇独立专题：

{{< article link="/posts/linux-fcntl/" showSummary=true >}}

### 3. 单次调用级非阻塞：`MSG_DONTWAIT`

对于套接字，如果你只想让**这一次** `recv()` / `send()` / `recvfrom()` / `sendto()` 不阻塞，又不想修改底层共享 `struct file` 的 `O_NONBLOCK` 标志，可以直接在 `flags` 参数里传入 **`MSG_DONTWAIT`**（在 POSIX.1-2008 中属 Linux 与 BSD 常见扩展，已于 POSIX.1-2024 纳入标准[^1]）：

```c
#include <sys/socket.h>

// 仅本次 recv() 按非阻塞执行，不修改 fd 本身的文件状态标志
ssize_t n = recv(sock_fd, buf, sizeof(buf), MSG_DONTWAIT);
```

顺带一提，部分老代码会用 `ioctl(fd, FIONBIO, &on)` 开启非阻塞；虽然 Linux 仍支持它，但它不属于 POSIX 标准接口，现代 Linux 代码统一优先“原子标志创建”或“POSIX `fcntl`”。

用一张决策图收拢选型：

{{< mermaid >}}
flowchart TB
    Start(["需要非阻塞 I/O"]) --> Own{"fd 由当前代码创建？"}
    Own -->|是| Atomic["创建时直接传 *_NONBLOCK | *_CLOEXEC<br/>（socket / accept4 / pipe2 / eventfd / open）"]
    Own -->|否：外部传入或已有 fd| Scope{"只影响单次 Socket 收发？"}
    Scope -->|是| DontWait["recv() / send() 传 MSG_DONTWAIT<br/>（不改 struct file 共享标志）"]
    Scope -->|否：需长期非阻塞| Shared{"是否与其他进程共享 struct file？"}
    Shared -->|否| Fcntl["fcntl(F_GETFL) → flags | O_NONBLOCK → F_SETFL"]
    Shared -->|是：如终端 STDIN_FILENO| Restore["修改前保存旧 flags，退出前务必还原<br/>（或避免改共享 fd）"]

    classDef hw stroke:#f59e0b,stroke-width:2px
    classDef idx stroke:#2563eb,stroke-width:2px
    classDef ok stroke:#10b981,stroke-width:2px
    class Start,Own,Scope,Shared hw
    class DontWait,Restore idx
    class Atomic,Fcntl ok
{{< /mermaid >}}

---

## 三、 非阻塞模式在不同调用和 FD 类型上的真实表现

把 `fd` 设成非阻塞后，并不会让数据“变快”，改变的是**条件不满足时系统调用不再让出 CPU 睡眠等待，而是立刻返回错误让调用方自行决策**。

### 1. 常见系统调用在非阻塞模式下的返回值

| 系统调用 | 条件不满足时的返回值与 `errno` | 正确处理方式 |
| :-- | :-- | :-- |
| `read()` / `recv()` | 返回 `-1`，`errno` 为 **`EAGAIN`** 或 **`EWOULDBLOCK`** | 说明内核接收缓冲区已空，退出本次读循环，等待下次可读事件（**不是连接断开**；返回 `0` 才是 EOF） |
| `write()` / `send()` | 缓冲区满时返回 `-1`（`EAGAIN`/`EWOULDBLOCK`）；仅剩部分空间时返回**短写字节数**（`0 < n < len`） | 把未发完的剩余字节缓存在用户态发送队列，注册 `EPOLLOUT` 等待可写后再续发 |
| `accept4()` | 全连接队列为空时返回 `-1`（`EAGAIN`/`EWOULDBLOCK`）；连接刚被对端重置时可能报 `ECONNABORTED` | 在循环里持续 `accept4()` 直到遇到 `EAGAIN` 再退出；忽略单次 `ECONNABORTED` 继续接下一个 |
| `connect()`（TCP） | 无法立刻完成握手时返回 `-1`，`errno == EINPROGRESS`（本机回环可能直接返回 `0`） | 交给 `poll`/`epoll` 等待可写，再通过 `getsockopt(SOL_SOCKET, SO_ERROR)` 核验是否真连上 |
| `connect()`（`AF_UNIX`） | 对端监听队列满时返回 `-1`，`errno == EAGAIN`（注意不是 `EINPROGRESS`） | 退避重试或等待后再连 |
| `open()`（命名管道 FIFO） | 只读打开立刻返回；无读端时只写打开直接报 **`ENXIO`** | 确认对端先打开读端，或按业务语义捕获 `ENXIO` |
| `read()` / `write()`（普通磁盘文件） | **忽略 `O_NONBLOCK`**，缺页读盘依然阻塞 | 见下文第 3 节 |

> [!NOTE]
> **`EAGAIN` 与 `EWOULDBLOCK`：**
> 在 Linux（x86-64、ARM64 等主流架构）上，`EAGAIN` 和 `EWOULDBLOCK` 是同一个数值（`11`），但 POSIX 标准允许二者在不同系统上取不同值。为了可移植性，判断条件统一写成 `errno == EAGAIN || errno == EWOULDBLOCK`。

### 2. 非阻塞 TCP `connect()` 标准三步曲

阻塞式 `connect()` 在对端丢包或网络黑洞下可能卡住几十秒到上百秒。做可控超时的客户端或异步框架时，标准做法是先将套接字设为非阻塞，再按三步推进：

{{< steps >}}
{{< step number="1" title="发起非阻塞 connect()" >}}
如果返回 `0`（常见于本机回环 `127.0.0.1`），连接已经建立，直接跳过等待；如果返回 `-1` 且 `errno == EINPROGRESS`，说明内核已在后台发出 `SYN` 推进三次握手；其他错误直接失败关闭。
{{< /step >}}
{{< step number="2" title="用 poll() / epoll_wait() 等待可写事件（带超时）" >}}
监控该 `fd` 的 `POLLOUT` / `EPOLLOUT` 事件并传入业务超时（如 3000 ms）。如果超时返回 `0`，直接 `close(fd)` 按 `ETIMEDOUT` 处理。
{{< /step >}}
{{< step number="3" title="必须用 getsockopt(SO_ERROR) 核验真假成功" >}}
**建连成功和建连失败（如收到对端 `RST`）都会让套接字变成可写！** 所以拿到可写事件后，必须调用 `getsockopt(fd, SOL_SOCKET, SO_ERROR, &err, &len)`：只有 `err == 0` 才表示连接真正建立，否则 `err` 就是真实失败原因（如 `ECONNREFUSED`、`EHOSTUNREACH`）。
{{< /step >}}
{{< /steps >}}

<figure class="not-prose my-6">
<svg class="w-full h-auto" viewBox="0 0 820 356" role="img" aria-label="Linux 非阻塞 TCP connect 经 EINPROGRESS、poll 或 epoll 等待可写与 getsockopt SO_ERROR 校验的三步状态流转图" xmlns="http://www.w3.org/2000/svg">
  <style>
    .nb2 { font-family: ui-sans-serif, system-ui, -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, "Noto Sans SC", sans-serif; }
    .nb2 .t-title { font-size: 15px; font-weight: 700; fill: rgb(var(--color-neutral-800)); }
    .nb2 .t-lbl   { font-size: 12.5px; font-weight: 600; fill: rgb(var(--color-neutral-800)); }
    .nb2 .t-sub   { font-size: 12px; fill: rgb(var(--color-neutral-500)); }
    .nb2 .t-code  { font-size: 12px; font-weight: 600; font-family: ui-monospace, SFMono-Regular, Menlo, Consolas, "Noto Sans SC", sans-serif; fill: rgb(var(--color-neutral-800)); }
    .nb2 .t-g     { font-size: 12px; font-weight: 600; fill: #059669; }
    .nb2 .t-r     { font-size: 12px; font-weight: 600; fill: #dc2626; }
    .nb2 .t-a     { font-size: 12px; font-weight: 600; fill: #d97706; }
    .nb2 .c-blue   { fill: rgba(59, 130, 246, 0.14); stroke: #2563eb; stroke-width: 1.5; }
    .nb2 .c-green  { fill: rgba(16, 185, 129, 0.14); stroke: #059669; stroke-width: 1.5; }
    .nb2 .c-violet { fill: rgba(139, 92, 246, 0.14); stroke: #7c3aed; stroke-width: 1.5; }
    .nb2 .c-red    { fill: rgba(239, 68, 68, 0.13);  stroke: #dc2626; stroke-width: 1.5; }
    .nb2 .c-amber  { fill: rgba(245, 158, 11, 0.16); stroke: #d97706; stroke-width: 1.5; }
    .nb2 .c-idx    { fill: rgba(var(--color-neutral-200), 0.72); stroke: rgb(var(--color-neutral-400)); stroke-width: 1.2; }
    .nb2 .line-b   { stroke: #2563eb; stroke-width: 1.8; fill: none; }
    .nb2 .line-g   { stroke: #059669; stroke-width: 1.8; fill: none; }
    .nb2 .line-v   { stroke: #7c3aed; stroke-width: 1.8; fill: none; }
    .nb2 .line-r   { stroke: #dc2626; stroke-width: 1.8; stroke-dasharray: 5 3; fill: none; }
    .nb2 .line-a   { stroke: #d97706; stroke-width: 1.8; fill: none; }
    html.dark .nb2 .t-title { fill: rgb(var(--color-neutral-100)); }
    html.dark .nb2 .t-lbl   { fill: rgb(var(--color-neutral-100)); }
    html.dark .nb2 .t-sub   { fill: rgb(var(--color-neutral-400)); }
    html.dark .nb2 .t-code  { fill: rgb(var(--color-neutral-100)); }
    html.dark .nb2 .t-g     { fill: #34d399; }
    html.dark .nb2 .t-r     { fill: #f87171; }
    html.dark .nb2 .t-a     { fill: #fbbf24; }
    html.dark .nb2 .c-blue   { fill: rgba(59, 130, 246, 0.22); stroke: #60a5fa; }
    html.dark .nb2 .c-green  { fill: rgba(16, 185, 129, 0.22); stroke: #34d399; }
    html.dark .nb2 .c-violet { fill: rgba(139, 92, 246, 0.24); stroke: #a78bfa; }
    html.dark .nb2 .c-red    { fill: rgba(239, 68, 68, 0.22);  stroke: #f87171; }
    html.dark .nb2 .c-amber  { fill: rgba(245, 158, 11, 0.22); stroke: #fbbf24; }
    html.dark .nb2 .c-idx    { fill: rgba(var(--color-neutral-700), 0.7); stroke: rgb(var(--color-neutral-500)); }
    html.dark .nb2 .line-b   { stroke: #60a5fa; }
    html.dark .nb2 .line-g   { stroke: #34d399; }
    html.dark .nb2 .line-v   { stroke: #a78bfa; }
    html.dark .nb2 .line-r   { stroke: #f87171; }
    html.dark .nb2 .line-a   { stroke: #fbbf24; }
  </style>
  <defs>
    <marker id="nb2-arr-b" viewBox="0 0 10 10" refX="8" refY="5" markerWidth="6" markerHeight="6" orient="auto"><path d="M1,1 L9,5 L1,9 z" fill="#3b82f6"/></marker>
    <marker id="nb2-arr-g" viewBox="0 0 10 10" refX="8" refY="5" markerWidth="6" markerHeight="6" orient="auto"><path d="M1,1 L9,5 L1,9 z" fill="#10b981"/></marker>
    <marker id="nb2-arr-v" viewBox="0 0 10 10" refX="8" refY="5" markerWidth="6" markerHeight="6" orient="auto"><path d="M1,1 L9,5 L1,9 z" fill="#8b5cf6"/></marker>
    <marker id="nb2-arr-r" viewBox="0 0 10 10" refX="8" refY="5" markerWidth="6" markerHeight="6" orient="auto"><path d="M1,1 L9,5 L1,9 z" fill="#ef4444"/></marker>
    <marker id="nb2-arr-a" viewBox="0 0 10 10" refX="8" refY="5" markerWidth="6" markerHeight="6" orient="auto"><path d="M1,1 L9,5 L1,9 z" fill="#f59e0b"/></marker>
  </defs>
  <g class="nb2">
    <text x="410" y="25" text-anchor="middle" class="t-title">非阻塞 TCP connect() 标准三步流转（EINPROGRESS → poll/epoll → SO_ERROR）</text>
    <rect x="16" y="48" width="234" height="72" rx="8" class="c-blue"/>
    <text x="133" y="74" text-anchor="middle" class="t-lbl">前提：创建非阻塞 Socket</text>
    <text x="133" y="96" text-anchor="middle" class="t-code">SOCK_NONBLOCK | SOCK_CLOEXEC</text>
    <line x1="250" y1="84" x2="274" y2="84" class="line-b" marker-end="url(#nb2-arr-b)"/>
    <rect x="278" y="48" width="208" height="72" rx="8" class="c-blue"/>
    <text x="382" y="74" text-anchor="middle" class="t-lbl">1. 调用 connect()</text>
    <text x="382" y="96" text-anchor="middle" class="t-sub">不卡线程，立刻返回结果</text>
    <line x1="486" y1="84" x2="588" y2="84" class="line-g" marker-end="url(#nb2-arr-g)"/>
    <text x="537" y="74" text-anchor="middle" class="t-g">返回 0</text>
    <text x="537" y="102" text-anchor="middle" class="t-sub">回环可能直连</text>
    <rect x="592" y="54" width="208" height="60" rx="8" class="c-green"/>
    <text x="696" y="79" text-anchor="middle" class="t-lbl">建连直接完成</text>
    <text x="696" y="100" text-anchor="middle" class="t-sub">立刻进入收发阶段</text>
    <path d="M430,120 L430,156 L140,156 L140,182" class="line-a" marker-end="url(#nb2-arr-a)"/>
    <text x="278" y="147" text-anchor="middle" class="t-a">-1 且 errno == EINPROGRESS（后台三次握手）</text>
    <rect x="20" y="186" width="240" height="86" rx="8" class="c-amber"/>
    <text x="140" y="210" text-anchor="middle" class="t-lbl">2. poll / epoll 等待可写</text>
    <text x="140" y="232" text-anchor="middle" class="t-code">POLLOUT / EPOLLOUT + 超时</text>
    <text x="140" y="254" text-anchor="middle" class="t-sub">可写仅代表握手结束，不等于成功</text>
    <line x1="260" y1="229" x2="310" y2="229" class="line-v" marker-end="url(#nb2-arr-v)"/>
    <rect x="314" y="186" width="218" height="86" rx="8" class="c-violet"/>
    <text x="423" y="210" text-anchor="middle" class="t-lbl">3. 核验 SO_ERROR</text>
    <text x="423" y="232" text-anchor="middle" class="t-code">getsockopt(..., SO_ERROR)</text>
    <text x="423" y="254" text-anchor="middle" class="t-sub">取出真实的异步建连状态码</text>
    <line x1="532" y1="208" x2="604" y2="208" class="line-g" marker-end="url(#nb2-arr-g)"/>
    <text x="568" y="198" text-anchor="middle" class="t-g">err == 0</text>
    <rect x="608" y="184" width="192" height="44" rx="8" class="c-green"/>
    <text x="704" y="211" text-anchor="middle" class="t-lbl">TCP 建连成功</text>
    <line x1="532" y1="252" x2="604" y2="252" class="line-r" marker-end="url(#nb2-arr-r)"/>
    <text x="568" y="242" text-anchor="middle" class="t-r">err != 0</text>
    <rect x="608" y="234" width="192" height="44" rx="8" class="c-red"/>
    <text x="704" y="261" text-anchor="middle" class="t-lbl">失败（如 ECONNREFUSED）</text>
    <rect x="20" y="296" width="780" height="44" rx="8" class="c-idx"/>
    <text x="410" y="323" text-anchor="middle" class="t-sub">超时未就绪（poll 返回 0）直接 close(fd) 按 ETIMEDOUT 处理；AF_UNIX 队列满时报 EAGAIN 而非 EINPROGRESS</text>
  </g>
</svg>
</figure>

### 3. 常见误区：普通磁盘文件在 Linux 上忽略 `O_NONBLOCK`

很多人会把 `open("/data/app.log", O_RDONLY | O_NONBLOCK)` 当成异步文件 I/O，这在 Linux 上并不成立。POSIX 规定 `O_NONBLOCK` 主要面向“可能无限期等待外部事件的慢速设备”（套接字、管道、FIFO、终端、字符设备）；对于本地文件系统（`ext4`、`xfs`、`btrfs` 等）上的**普通磁盘文件**，Linux 内核会忽略 `O_NONBLOCK`：

- `read()` 没命中页缓存（Page Cache）时，进程照样阻塞等待磁盘 I/O 完成；
- `epoll` 也不允许把普通磁盘文件 `fd` 加入监听集合（`epoll_ctl(EPOLL_CTL_ADD)` 直接返回 `EPERM`）；
- 如果需要真正的异步磁盘文件读写，现代 Linux 应使用 **`io_uring`**，或者把磁盘 I/O 卸载到独立线程池。

---

## 四、 为什么非阻塞 FD 是 `epoll`（尤其 ET 模式）的必备前提

在事件驱动网络服务（Reactor 模型）里，把监听套接字和所有连接套接字设为非阻塞不是“可选优化”，而是防止事件循环卡死的必要前提：

1. **ET（Edge-Triggered，边缘触发）模式必须配非阻塞 + 循环排空**：ET 只在缓冲区状态从“无到有”变化时通知一次。假设内核收到了 8 KB 数据，而你只 `read()` 了 4 KB 就回去等 `epoll_wait()`，剩下的 4 KB 在下次新数据到来前都不会再触发通知。因此 ET 模式下必须在循环里连续 `read()` / `accept4()`，**直到返回 `-1` 且 `errno == EAGAIN`**。一旦 `fd` 是阻塞的，排空之后的最后一次探底 `read()` 就会直接把整个事件循环线程永久挂死。
2. **LT（Level-Triggered，水平触发）模式下也强烈建议配非阻塞**：比如多个进程监听同一个 `listen_fd` 时，事件同时唤醒多个进程，后抢到锁的进程调阻塞 `accept()` 会卡住；或者单个连接大块 `write()` 遇到发送缓冲区满时，阻塞写会拖慢同线程里其他上万个活跃连接。

关于 TCP 套接字缓冲区、双连接队列与基础调用链，见专栏第一篇（完整的 `select` / `poll` / `epoll` 内核机制与 Reactor 模型将在后续专题单独展开）：

{{< article link="/posts/linux-socket/" showSummary=true >}}

---

## 五、 完整可编译运行的 POSIX C11 示例

下面这个单文件示例 `nonblock_demo.c` 无需 root 权限、不依赖外部端口，直接串联演示三件事：
1. 用 `socketpair(..., SOCK_NONBLOCK | SOCK_CLOEXEC)` 原子创建非阻塞连接，通过读取 `/proc/self/fdinfo/<fd>` 核对内核八进制 `flags`，并演示空读返回 `EAGAIN` 及循环排空；
2. 对普通阻塞 `pipe()` 调用 `set_nonblocking()` + `set_cloexec()`，前后对比 `/proc/self/fdinfo/<fd>` 的标志变化；
3. 绑定本地临时端口（端口 `0` 由内核分配），完整走通非阻塞 TCP `connect()` + `poll()` + `getsockopt(SOL_SOCKET, SO_ERROR)` 与 `accept4(..., SOCK_NONBLOCK | SOCK_CLOEXEC)` 握手流程。

<details>
<summary>点击展开完整源码：nonblock_demo.c（原子创建 + fcntl 修改 + 非阻塞 connect 三步曲）</summary>

```c
#define _GNU_SOURCE
#include <arpa/inet.h>
#include <errno.h>
#include <fcntl.h>
#include <netinet/in.h>
#include <poll.h>
#include <stdio.h>
#include <stdlib.h>
#include <string.h>
#include <sys/socket.h>
#include <unistd.h>

static int set_nonblocking(int fd) {
    int flags = fcntl(fd, F_GETFL, 0);
    if (flags < 0) {
        return -1;
    }
    if (flags & O_NONBLOCK) {
        return 0;
    }
    return fcntl(fd, F_SETFL, flags | O_NONBLOCK);
}

static int set_cloexec(int fd) {
    int flags = fcntl(fd, F_GETFD, 0);
    if (flags < 0) {
        return -1;
    }
    return fcntl(fd, F_SETFD, flags | FD_CLOEXEC);
}

// 从 /proc/self/fdinfo/<fd> 读取内核展示的八进制 flags
static void print_fdinfo_flags(const char *label, int fd) {
    char path[64];
    snprintf(path, sizeof(path), "/proc/self/fdinfo/%d", fd);
    FILE *fp = fopen(path, "r");
    if (!fp) {
        perror("fopen(fdinfo)");
        return;
    }
    char line[128];
    while (fgets(line, sizeof(line), fp) != NULL) {
        if (strncmp(line, "flags:", 6) == 0) {
            line[strcspn(line, "\n")] = '\0';
            int fl = fcntl(fd, F_GETFL, 0);
            int fdfl = fcntl(fd, F_GETFD, 0);
            printf("[fdinfo] %-22s fd=%d  %-16s (O_NONBLOCK=%d, FD_CLOEXEC=%d)\n",
                   label, fd, line,
                   (fl >= 0 && (fl & O_NONBLOCK) != 0) ? 1 : 0,
                   (fdfl >= 0 && (fdfl & FD_CLOEXEC) != 0) ? 1 : 0);
            break;
        }
    }
    fclose(fp);
}

static int demo_socketpair_drain(void) {
    printf("=== 1. 原子创建非阻塞 socketpair 与 EAGAIN 排空 ===\n");
    int sv[2];
    if (socketpair(AF_UNIX, SOCK_STREAM | SOCK_NONBLOCK | SOCK_CLOEXEC, 0, sv) < 0) {
        perror("socketpair");
        return -1;
    }
    print_fdinfo_flags("socketpair[0]", sv[0]);

    // 空缓冲区上非阻塞读：立刻返回 -1 且 errno == EAGAIN
    char buf[16];
    ssize_t n = recv(sv[0], buf, sizeof(buf), 0);
    if (n < 0 && (errno == EAGAIN || errno == EWOULDBLOCK)) {
        printf("[recv] empty socket returned -1 (EAGAIN as expected)\n");
    }

    const char msg[] = "nonblocking drain loop works!";
    if (send(sv[1], msg, sizeof(msg) - 1, MSG_NOSIGNAL) < 0) {
        perror("send");
        close(sv[0]);
        close(sv[1]);
        return -1;
    }

    // 模拟 epoll ET 风格：循环读到 EAGAIN 才停止（同时区分对端 EOF 与 EINTR）
    size_t total = 0;
    for (;;) {
        n = recv(sv[0], buf, sizeof(buf) - 1, 0);
        if (n > 0) {
            buf[n] = '\0';
            total += (size_t)n;
            printf("[recv] chunk (%zd B): \"%s\"\n", n, buf);
        } else if (n == 0) {
            printf("[recv] peer closed (EOF) after %zu bytes\n", total);
            break;
        } else if (errno == EINTR) {
            continue;
        } else if (errno == EAGAIN || errno == EWOULDBLOCK) {
            printf("[recv] drained %zu bytes, hit EAGAIN and stop\n", total);
            break;
        } else {
            perror("recv");
            close(sv[0]);
            close(sv[1]);
            return -1;
        }
    }

    close(sv[0]);
    close(sv[1]);
    return 0;
}

static int demo_fcntl_upgrade(void) {
    printf("\n=== 2. 对已有阻塞 pipe 用 fcntl 升级标志 ===\n");
    int pfd[2];
    if (pipe(pfd) < 0) {
        perror("pipe");
        return -1;
    }
    print_fdinfo_flags("pipe[0] before", pfd[0]);
    if (set_nonblocking(pfd[0]) < 0 || set_cloexec(pfd[0]) < 0) {
        perror("fcntl upgrade");
        close(pfd[0]);
        close(pfd[1]);
        return -1;
    }
    print_fdinfo_flags("pipe[0] after", pfd[0]);
    close(pfd[0]);
    close(pfd[1]);
    return 0;
}

static int demo_nonblocking_connect(void) {
    printf("\n=== 3. 非阻塞 TCP connect() + poll() + SO_ERROR + accept4() ===\n");
    int lfd = socket(AF_INET, SOCK_STREAM | SOCK_NONBLOCK | SOCK_CLOEXEC, 0);
    if (lfd < 0) {
        perror("socket(listen)");
        return -1;
    }

    struct sockaddr_in addr;
    memset(&addr, 0, sizeof(addr));
    addr.sin_family = AF_INET;
    addr.sin_addr.s_addr = htonl(INADDR_LOOPBACK);
    addr.sin_port = htons(0); // 由内核分配可用临时端口

    if (bind(lfd, (struct sockaddr *)&addr, sizeof(addr)) < 0 || listen(lfd, 8) < 0) {
        perror("bind/listen");
        close(lfd);
        return -1;
    }

    socklen_t alen = sizeof(addr);
    if (getsockname(lfd, (struct sockaddr *)&addr, &alen) < 0) {
        perror("getsockname");
        close(lfd);
        return -1;
    }
    printf("[server] listening on 127.0.0.1:%u\n", (unsigned)ntohs(addr.sin_port));

    int cfd = socket(AF_INET, SOCK_STREAM | SOCK_NONBLOCK | SOCK_CLOEXEC, 0);
    if (cfd < 0) {
        perror("socket(client)");
        close(lfd);
        return -1;
    }

    int rc = connect(cfd, (struct sockaddr *)&addr, sizeof(addr));
    if (rc == 0) {
        printf("[client] connect() succeeded immediately on loopback\n");
    } else if (errno == EINPROGRESS) {
        printf("[client] connect() returned EINPROGRESS, waiting via poll(POLLOUT)...\n");
        struct pollfd pfd = { .fd = cfd, .events = POLLOUT, .revents = 0 };
        int pr = poll(&pfd, 1, 2000);
        if (pr <= 0) {
            fprintf(stderr, "[client] poll %s\n", pr == 0 ? "timed out" : strerror(errno));
            close(cfd);
            close(lfd);
            return -1;
        }
        int so_err = 0;
        socklen_t elen = sizeof(so_err);
        if (getsockopt(cfd, SOL_SOCKET, SO_ERROR, &so_err, &elen) < 0) {
            perror("getsockopt(SO_ERROR)");
            close(cfd);
            close(lfd);
            return -1;
        }
        if (so_err != 0) {
            fprintf(stderr, "[client] async connect failed: %s\n", strerror(so_err));
            close(cfd);
            close(lfd);
            return -1;
        }
        printf("[client] SO_ERROR == 0, nonblocking connect verified!\n");
    } else {
        perror("connect");
        close(cfd);
        close(lfd);
        return -1;
    }

    // 服务端用 accept4 原子给新连接也加上 SOCK_NONBLOCK | SOCK_CLOEXEC
    struct pollfd lpfd = { .fd = lfd, .events = POLLIN, .revents = 0 };
    int lpr = poll(&lpfd, 1, 2000);
    if (lpr <= 0) {
        fprintf(stderr, "[server] poll %s\n", lpr == 0 ? "timed out" : strerror(errno));
        close(cfd);
        close(lfd);
        return -1;
    }
    int sfd = accept4(lfd, NULL, NULL, SOCK_NONBLOCK | SOCK_CLOEXEC);
    if (sfd < 0) {
        perror("accept4");
        close(cfd);
        close(lfd);
        return -1;
    }
    print_fdinfo_flags("accepted conn_fd", sfd);
    close(sfd);

    close(cfd);
    close(lfd);
    return 0;
}

int main(void) {
    if (demo_socketpair_drain() < 0) return EXIT_FAILURE;
    if (demo_fcntl_upgrade() < 0) return EXIT_FAILURE;
    if (demo_nonblocking_connect() < 0) return EXIT_FAILURE;
    return EXIT_SUCCESS;
}
```

</details>

编译并运行：

```bash
gcc -std=c11 -Wall -Wextra -O2 nonblock_demo.c -o nonblock_demo
./nonblock_demo
```

> [!TIP]- 给 C++ 项目的实践建议
> 在 C++ 项目中操作原生 `fd` 时，推荐配合一个轻量 `UniqueFd` RAII 类（禁拷贝、支持移动、析构自动 `::close()`），并在创建系统调用里直接使用 `::socket(..., SOCK_NONBLOCK | SOCK_CLOEXEC)` / `::accept4(...)` 原子开启标志；若必须封装 `set_nonblocking(int fd)`，记得始终先 `::fcntl(fd, F_GETFL, 0)` 再按位或 `O_NONBLOCK`。

---

## 六、 现场核查与高频排坑备忘

### 1. 不重启服务核查运行中进程的 FD 标志

| 排查目标 | 常用命令 | 说明 |
| :-- | :-- | :-- |
| **查看某进程指定 fd 的非阻塞与 CLOEXEC 状态** | `cat /proc/<pid>/fdinfo/<fd>` | 看 `flags:` 八进制值（x86-64 / ARM64 Linux 下 `04000` 位为 `O_NONBLOCK`，`02000000` 位为 `O_CLOEXEC`，`02000` 位为 `O_APPEND`） |
| **批量列出进程打开的所有 fd** | `ls -l /proc/<pid>/fd` | 核对每个编号指向的 socket inode、pipe 或文件路径 |
| **确认代码是否真的传入了非阻塞标志** | `strace -f -e trace=%desc,%network ./app` | 直接看 `socket`、`accept4`、`openat`、`fcntl(F_SETFL)` 的真实参数与 `EAGAIN`/`EINPROGRESS` 返回 |

关于 `strace` 过滤技巧与进程最大打开文件数（`RLIMIT_NOFILE`）的排查方法，可配套查阅 Linux 命令专栏：

{{< article link="/posts/linux-cmd-strace/" showSummary=true >}}

{{< article link="/posts/linux-cmd-ulimit/" showSummary=true >}}

### 2. 高频排坑备忘

{{< accordion mode="collapse" separated="true" >}}
{{< accordionItem title="1. 直接 fcntl(fd, F_SETFL, O_NONBLOCK) 清掉了原有标志" open="true" >}}
`F_SETFL` 不会做增量合并，而是把可修改的文件状态标志整体替换成你传入的新值。漏掉 `F_GETFL` 会直接把日志文件原有的 `O_APPEND` 或 `O_DIRECT` 清零，导致并发追加日志互相覆盖。务必严格写成 `flags = fcntl(fd, F_GETFL, 0); fcntl(fd, F_SETFL, flags | O_NONBLOCK);`。
{{< /accordionItem >}}
{{< accordionItem title="2. 把 STDIN_FILENO 设成非阻塞后退出，导致父 shell 异常退出" >}}
`O_NONBLOCK` 存在共享的内核 `struct file` 上。命令行工具启动时，`fd=0` 通常与父 shell 指向同一份终端 `struct file`。若程序里将其改为 `O_NONBLOCK` 却未在退出前还原，控制权交回父 shell 后，shell 的阻塞读可能直接收到 `EAGAIN` 并误判结束。更稳妥的做法是尽量不要改动 `STDIN_FILENO`（改用 `poll()`/`epoll_wait()` 监听可读）；若确需修改，必须在正常退出路径与 `SIGINT`/`SIGTERM` 信号处理流程中显式恢复原标志（仅靠 `atexit` 回调在收到终止信号或崩溃时不会执行）。
{{< /accordionItem >}}
{{< accordionItem title="3. Linux 下监听套接字设了 SOCK_NONBLOCK，却忘了给 accept 返回的新连接设非阻塞" >}}
在 BSD / macOS 上，`accept()` 返回的已连接套接字会继承 `listen_fd` 的 `O_NONBLOCK` 标志，但 **Linux 明确不继承**（见 `man 2 accept`）。结果程序跑在 Linux 的 `epoll` ET 循环里，新连接在最后一次 `read()` 时直接卡死整个线程。在 Linux 上应统一改用 `accept4(lfd, addr, len, SOCK_NONBLOCK | SOCK_CLOEXEC)`。
{{< /accordionItem >}}
{{< accordionItem title="4. 给普通磁盘文件加 O_NONBLOCK 以为能防止磁盘 I/O 卡线程" >}}
Linux 对普通磁盘文件忽略 `O_NONBLOCK`，遇到页缓存未命中或刷盘拥塞时 `read()` / `write()` 仍会阻塞当前线程，且普通文件无法放进 `epoll`。高并发网络服务若需读写本地大文件，应将磁盘操作交给独立线程池或改用 `io_uring`。
{{< /accordionItem >}}
{{< accordionItem title="5. 非阻塞 connect() 只看 poll/epoll 返回可写，漏查 SO_ERROR" >}}
当对端端口未监听回复 `RST`，或路由不可达时，内核同样会唤醒该套接字的可写（及错误）事件。不调用 `getsockopt(fd, SOL_SOCKET, SO_ERROR, ...)` 校验就盲目认为建连成功，会把错误延迟到后续第一次 `send()` / `recv()` 才暴露，排查困难。
{{< /accordionItem >}}
{{< /accordion >}}

[^1]: `MSG_DONTWAIT` 长期作为 Linux 与 BSD 扩展广泛存在，并已正式纳入 POSIX.1-2024（IEEE Std 1003.1-2024）。
[^2]: 参见 Linux man-pages `accept(2)`：Linux 上 `accept()` 返回的新连接套接字不继承监听套接字的 `O_NONBLOCK` 等文件状态标志，这与部分 BSD 实现不同。
