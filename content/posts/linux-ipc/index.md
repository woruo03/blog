---
title: "Linux IPC 进程间通信专题"
date: 2026-12-07
lastmod: 2026-12-10
description: "整理 Linux 进程间通信（IPC）核心机制，涵盖虚拟地址空间隔离与数据拷贝路径、管道与 FIFO、共享内存与跨进程同步、POSIX/System V 消息队列、信号与 signalfd/eventfd，以及 Unix Domain Socket 与 SCM_RIGHTS 跨进程传递 fd，附可编译运行的 POSIX C11 实战代码与排查速查。"
summary: "Linux 笔记专栏第二篇：梳理 6 类经典 IPC 与现代 fd 化通知机制的底层原理、数据拷贝次数、POSIX 与 System V 差异及工程选型，附共享内存+信号量与 AF_UNIX 传 fd 完整可运行 C11 示例。"
tags: ["Linux", "IPC", "共享内存", "Unix Domain Socket", "系统编程"]
categories: ["学习笔记"]
series: ["linux-notes"]
series_order: 2
slug: "linux-ipc"
draft: false
showTableOfContents: true
showZenMode: true
---

本文是「Linux 笔记」专栏的第二篇，整理 Linux 下常见的进程间通信（IPC，Inter-Process Communication）机制：先从虚拟内存隔离说明跨进程传数据的两条路径，再逐一拆解管道、共享内存与跨进程同步、消息队列、信号（含 `signalfd` / `eventfd`）以及 Unix Domain Socket（含 `SCM_RIGHTS` 传递文件描述符），文末附两组可直接编译运行的 POSIX C11 示例程序与排坑清单。

{{< badge >}}POSIX.1-2008{{< /badge >}} {{< badge >}}Linux 3.17+{{< /badge >}}

---

## 一、 为什么需要 IPC：地址隔离与 6 种机制总览

Linux 为每个进程分配了独立的虚拟地址空间和私有页表。进程 A 里的指针 `0x7f100000` 经自己的页表翻译后落到某块物理页上；把同一个地址值原样传给进程 B，进程 B 的页表要么没有映射该地址（触发 `SIGSEGV`），要么指向的是进程 B 自己的其他数据。

因此，跨进程交换数据基本只有两条路：

1. **经由内核缓冲区中转（2 次拷贝）**：发送方把数据从用户态拷进内核公共数据结构（如管道缓冲区、消息队列链表、Socket `sk_buff`），接收方再从内核拷到自己的用户态缓冲区。管道、消息队列、Unix Domain Socket 都走这条路。
2. **双页表映射同一组物理页（0 次内核拷贝）**：由内核把同一组物理内存页分别挂进进程 A 和进程 B 的虚拟地址空间（共享内存）。数据写入和读出直接发生在共享物理页上，不经过内核缓冲区中转。

关于虚拟地址空间、多级页表与按需分页的底层原理，可对照同站另一篇笔记：

{{< article link="/posts/cpp-memory-management/" showSummary=true >}}

<figure class="not-prose my-6">
<svg class="w-full h-auto" viewBox="0 0 820 390" role="img" aria-label="Linux IPC 经内核缓冲区中转产生 2 次数据拷贝与共享内存经双页表映射同一物理页实现 0 次内核拷贝的对比图" xmlns="http://www.w3.org/2000/svg">
  <style>
    .ipc1 { font-family: ui-sans-serif, system-ui, -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, "Noto Sans SC", sans-serif; }
    .ipc1 .t-title { font-size: 15px; font-weight: 700; fill: rgb(var(--color-neutral-800)); }
    .ipc1 .t-head  { font-size: 13.5px; font-weight: 700; fill: rgb(var(--color-neutral-800)); }
    .ipc1 .t-lbl   { font-size: 12.5px; font-weight: 600; fill: rgb(var(--color-neutral-800)); }
    .ipc1 .t-sub   { font-size: 12px; fill: rgb(var(--color-neutral-500)); }
    .ipc1 .t-code  { font-size: 12px; font-weight: 600; font-family: ui-monospace, SFMono-Regular, Menlo, Consolas, "Noto Sans SC", sans-serif; fill: rgb(var(--color-neutral-800)); }
    .ipc1 .t-r     { font-size: 12px; font-weight: 600; fill: #dc2626; }
    .ipc1 .t-g     { font-size: 12px; font-weight: 600; fill: #059669; }
    .ipc1 .t-a     { font-size: 12px; font-weight: 600; fill: #d97706; }
    .ipc1 .c-panel  { fill: rgba(var(--color-neutral-200), 0.25); stroke: rgb(var(--color-neutral-300)); stroke-width: 1.2; }
    .ipc1 .c-blue   { fill: rgba(59, 130, 246, 0.14); stroke: #2563eb; stroke-width: 1.5; }
    .ipc1 .c-green  { fill: rgba(16, 185, 129, 0.14); stroke: #059669; stroke-width: 1.5; }
    .ipc1 .c-violet { fill: rgba(139, 92, 246, 0.14); stroke: #7c3aed; stroke-width: 1.5; }
    .ipc1 .c-amber  { fill: rgba(245, 158, 11, 0.16); stroke: #d97706; stroke-width: 1.5; }
    .ipc1 .line-r   { stroke: #dc2626; stroke-width: 1.8; fill: none; }
    .ipc1 .line-g   { stroke: #059669; stroke-width: 1.8; fill: none; }
    html.dark .ipc1 .t-title { fill: rgb(var(--color-neutral-100)); }
    html.dark .ipc1 .t-head  { fill: rgb(var(--color-neutral-100)); }
    html.dark .ipc1 .t-lbl   { fill: rgb(var(--color-neutral-100)); }
    html.dark .ipc1 .t-sub   { fill: rgb(var(--color-neutral-400)); }
    html.dark .ipc1 .t-code  { fill: rgb(var(--color-neutral-100)); }
    html.dark .ipc1 .t-r     { fill: #f87171; }
    html.dark .ipc1 .t-g     { fill: #34d399; }
    html.dark .ipc1 .t-a     { fill: #fbbf24; }
    html.dark .ipc1 .c-panel  { fill: rgba(var(--color-neutral-800), 0.35); stroke: rgb(var(--color-neutral-700)); }
    html.dark .ipc1 .c-blue   { fill: rgba(59, 130, 246, 0.22); stroke: #60a5fa; }
    html.dark .ipc1 .c-green  { fill: rgba(16, 185, 129, 0.22); stroke: #34d399; }
    html.dark .ipc1 .c-violet { fill: rgba(139, 92, 246, 0.24); stroke: #a78bfa; }
    html.dark .ipc1 .c-amber  { fill: rgba(245, 158, 11, 0.22); stroke: #fbbf24; }
    html.dark .ipc1 .line-r   { stroke: #f87171; }
    html.dark .ipc1 .line-g   { stroke: #34d399; }
  </style>
  <defs>
    <marker id="ipc1-arr-r" viewBox="0 0 10 10" refX="8" refY="5" markerWidth="6" markerHeight="6" orient="auto"><path d="M1,1 L9,5 L1,9 z" fill="#ef4444"/></marker>
    <marker id="ipc1-arr-g" viewBox="0 0 10 10" refX="8" refY="5" markerWidth="6" markerHeight="6" orient="auto"><path d="M1,1 L9,5 L1,9 z" fill="#10b981"/></marker>
  </defs>
  <g class="ipc1">
    <text x="410" y="25" text-anchor="middle" class="t-title">IPC 数据路径对比：内核中转（2 次拷贝）vs 共享内存（0 次内核拷贝）</text>
    <rect x="16" y="44" width="788" height="156" rx="10" class="c-panel"/>
    <text x="34" y="67" class="t-head">路径 A：Pipe / FIFO / 消息队列 / Unix Domain Socket（经内核中转，2 次拷贝）</text>
    <rect x="32" y="84" width="174" height="66" rx="8" class="c-blue"/>
    <text x="119" y="110" text-anchor="middle" class="t-lbl">进程 A 用户态</text>
    <text x="119" y="131" text-anchor="middle" class="t-code">write() / send()</text>
    <line x1="206" y1="117" x2="294" y2="117" class="line-r" marker-end="url(#ipc1-arr-r)"/>
    <text x="250" y="106" text-anchor="middle" class="t-r">第 1 次拷贝</text>
    <text x="250" y="135" text-anchor="middle" class="t-sub">user → kernel</text>
    <rect x="298" y="80" width="224" height="74" rx="8" class="c-amber"/>
    <text x="410" y="104" text-anchor="middle" class="t-lbl">Linux 内核缓冲区</text>
    <text x="410" y="124" text-anchor="middle" class="t-sub">管道环 / sk_buff / 消息链表</text>
    <text x="410" y="142" text-anchor="middle" class="t-sub">内核代管阻塞同步与隔离边界</text>
    <line x1="522" y1="117" x2="610" y2="117" class="line-r" marker-end="url(#ipc1-arr-r)"/>
    <text x="566" y="106" text-anchor="middle" class="t-r">第 2 次拷贝</text>
    <text x="566" y="135" text-anchor="middle" class="t-sub">kernel → user</text>
    <rect x="614" y="84" width="174" height="66" rx="8" class="c-violet"/>
    <text x="701" y="110" text-anchor="middle" class="t-lbl">进程 B 用户态</text>
    <text x="701" y="131" text-anchor="middle" class="t-code">read() / recv()</text>
    <text x="410" y="183" text-anchor="middle" class="t-sub">每次收发伴随系统调用与态切换，优点是接口简单、隔离边界清晰（Pipe / UDS / POSIX MQ 可接 epoll）</text>
    <rect x="16" y="214" width="788" height="164" rx="10" class="c-panel"/>
    <text x="34" y="237" class="t-head">路径 B：共享内存 shm_open + mmap（不同进程页表指向同一物理页，0 次内核拷贝）</text>
    <rect x="32" y="252" width="176" height="68" rx="8" class="c-blue"/>
    <text x="120" y="274" text-anchor="middle" class="t-lbl">进程 A 虚拟空间</text>
    <text x="120" y="293" text-anchor="middle" class="t-code">0x7f10... 直接写</text>
    <text x="120" y="311" text-anchor="middle" class="t-sub">页表 A → 物理页框 P</text>
    <line x1="208" y1="286" x2="304" y2="286" class="line-g" marker-end="url(#ipc1-arr-g)"/>
    <text x="256" y="276" text-anchor="middle" class="t-g">直接写入</text>
    <text x="256" y="304" text-anchor="middle" class="t-sub">0 次系统调用</text>
    <rect x="308" y="252" width="204" height="68" rx="8" class="c-green"/>
    <text x="410" y="274" text-anchor="middle" class="t-lbl">同一组物理内存页框 P</text>
    <text x="410" y="293" text-anchor="middle" class="t-code">/dev/shm (tmpfs)</text>
    <text x="410" y="311" text-anchor="middle" class="t-sub">A 写完，B 指针立刻可见</text>
    <line x1="512" y1="286" x2="608" y2="286" class="line-g" marker-end="url(#ipc1-arr-g)"/>
    <text x="560" y="276" text-anchor="middle" class="t-g">直接读取</text>
    <text x="560" y="304" text-anchor="middle" class="t-sub">0 次内核拷贝</text>
    <rect x="612" y="252" width="176" height="68" rx="8" class="c-violet"/>
    <text x="700" y="274" text-anchor="middle" class="t-lbl">进程 B 虚拟空间</text>
    <text x="700" y="293" text-anchor="middle" class="t-code">0x7f88... 直接读</text>
    <text x="700" y="311" text-anchor="middle" class="t-sub">页表 B → 物理页框 P</text>
    <rect x="32" y="334" width="756" height="32" rx="6" class="c-amber"/>
    <text x="410" y="354" text-anchor="middle" class="t-a">共享内存本身不提供并发同步，必须搭配信号量、跨进程互斥锁或无锁环形队列防止数据撕裂</text>
  </g>
</svg>
</figure>

先把 Linux 常见的 6 类 IPC 机制放在同一张表里对照：

| IPC 方式 | 底层原理 | 内核数据拷贝 | 通信方向 | 是否支持 `epoll` | 核心特点 | 典型场景 |
| :-- | :-- | :--: | :--: | :--: | :-- | :-- |
| **管道（Pipe / FIFO）** | 内核环形缓冲区（默认 64 KB） | 2 次 | 半双工（单向） | 是 | 接口简单、自带阻塞同步；纯字节流无消息边界、容量有限 | Shell 管道 `\|`、父子进程单向流 |
| **共享内存（`shm_open` + `mmap`）** | 多进程页表映射到同一组物理页 | **0 次** | 双向 | 否（常配 `eventfd`） | 吞吐最高、延迟最低；本身无并发同步，必须自配锁或信号量 | 高频行情、音视频帧、浏览器进程间传大图 |
| **消息队列（POSIX / SysV）** | 内核维护的消息链表 / 队列 | 2 次 | 双向 | POSIX 是（Linux）；SysV 否 | 有天然消息边界；POSIX 按最高优先级出队，SysV 按 `mtype` 筛选 | 进程解耦、轻量级定界小消息异步投递 |
| **信号量（Semaphore）** | 内核或共享内存中的原子 P/V 计数器 | 不传业务数据 | 同步原语 | 否 | 专管同步与限流，不负责传输业务载荷 | 配合共享内存协调生产者-消费者 |
| **信号（Signal）** | 内核投递的异步软件中断 | 仅编号（`sigqueue` 可带 1 个 `sigval`） | 单向控制通知 | 配 `signalfd` 后是 | 轻量控制事件；传统处理函数受异步信号安全限制 | 优雅停服（`SIGTERM`）、配置重载（`SIGHUP`） |
| **Unix 域套接字（`AF_UNIX`）** | 本地内核 socket 接收队列（`sk_buff`） | 2 次 | **全双工** | 是 | 通用性强：绕过 TCP/IP 协议栈、支持 `SOCK_SEQPACKET`、可传 `fd` 与对端凭证 | Docker、MySQL 本地连接、多进程网关热重启 |

---

## 二、 管道：匿名管道 `pipe2` 与命名管道 `FIFO`

管道是最早也最轻量的字节流 IPC，分为面向亲缘进程的匿名管道和面向任意进程的命名管道（FIFO）。

### 1. 匿名管道与命名管道的分工

- **匿名管道（`pipe()` / `pipe2()`）**：在内核分配一块环形缓冲区（4 KB 页系统默认 16 页，共 **64 KB**，可通过 `fcntl(fd, F_SETPIPE_SZ, size)` 调整，上限受 `/proc/sys/fs/pipe-max-size` 约束），返回读端 `fd[0]` 和写端 `fd[1]`。因为没有路径名，它只能靠 `fork()` 让子进程继承这两个 `fd`，随后父子各自 `close()` 掉不需要的那一端。在 Linux 上应优先使用 `pipe2(fd, O_CLOEXEC)`（可同时按位或 `O_NONBLOCK`），避免多线程 `fork + exec` 造成句柄泄漏。
- **命名管道（`mkfifo()`）**：在文件系统里创建一个 `p` 类型的特殊节点（如 `/tmp/my.fifo`）作为名字入口，让没有亲缘关系的两个进程通过 `open()` 汇合到同一块内核管道缓冲区。数据仍在内核内存里流转，**不会写入磁盘**。

### 2. 阻塞同步、`PIPE_BUF` 原子写与常见边界

1. **自带阻塞与 EOF 语义**：管道满时 `write()` 阻塞，管道空时 `read()` 阻塞；所有写端关闭后，读端消费完剩余数据再调 `read()` 会返回 `0`（EOF）；反之，如果所有读端都关闭了，继续 `write()` 会触发内核发送 **`SIGPIPE`**（默认动作是终止进程；忽略或屏蔽 `SIGPIPE` 后，`write()` 返回 `-1` 且 `errno == EPIPE`）。
2. **字节流与 `PIPE_BUF` 原子写边界**：和 TCP 一样，管道没有消息边界，多次 `write()` 可能被一次 `read()` 合并读出。但如果多个写进程同时写同一根管道，POSIX 保证单次写入字节数 **≤ `PIPE_BUF`**（Linux 下为 **4096 字节**）时写入是原子的，不会与其他写者的数据交错；超过 `PIPE_BUF` 则可能被打散交织。
3. **半双工限制**：单根管道只能单向流动；若父子进程需要双向通信，要么建两根管道，要么直接改用全双工的 `socketpair(AF_UNIX, SOCK_STREAM | SOCK_CLOEXEC, 0, sv)`。

{{< tabs >}}
{{< tab label="匿名管道：pipe2 + fork 经典骨架" >}}
```c
#define _GNU_SOURCE
#include <fcntl.h>
#include <stdio.h>
#include <unistd.h>

int pfd[2];
if (pipe2(pfd, O_CLOEXEC) < 0) {
    perror("pipe2");
    return 1; // 失败必须直接返回，避免继续 fork() 操作未初始化的 pfd
}
pid_t pid = fork();
if (pid == 0) {
    close(pfd[1]); // 子进程只读：立刻关闭写端，否则永远等不到 EOF
    char buf[128];
    ssize_t n = read(pfd[0], buf, sizeof(buf));
    // ... 处理 n 字节数据 ...
    close(pfd[0]);
    _exit(0);
} else if (pid > 0) {
    close(pfd[0]); // 父进程只写：立刻关闭读端
    const char msg[] = "hello pipe\n";
    (void)write(pfd[1], msg, sizeof(msg) - 1);
    close(pfd[1]); // 关闭所有写端后，子进程 read() 才会返回 0
}
```
{{< /tab >}}
{{< tab label="命名管道：mkfifo 跨无关进程" >}}
```c
#define _POSIX_C_SOURCE 200809L
#include <errno.h>
#include <fcntl.h>
#include <sys/stat.h>
#include <unistd.h>

// 路径文件只作名字索引，数据不落盘
if (mkfifo("/tmp/demo.fifo", 0600) < 0 && errno != EEXIST) {
    // 处理创建失败
}

// 阻塞模式陷阱：open(O_RDONLY) 会一直阻塞到另一进程以 O_WRONLY 打开同一 FIFO
int rfd = open("/tmp/demo.fifo", O_RDONLY | O_CLOEXEC);
// 若不希望在 open 阶段卡死，可加 O_NONBLOCK（但只写端在无读端时会报 ENXIO）
```
{{< /tab >}}
{{< /tabs >}}

---

## 三、 共享内存与跨进程同步：零拷贝的代价与解法

跨进程传输高频行情、视频帧、大体积图片或共享缓存时，用户态与内核态之间来回拷贝两遍的开销很容易成为瓶颈。共享内存让多个进程的虚拟地址直接落到同一组物理页上，读写阶段不经过内核拷贝和系统调用，是几种 IPC 里吞吐最高、延迟最低的方案（日常用 `lsof` 或 `ls /dev/shm` 看到的浏览器临时文件，就是 Chromium 在用共享内存传递渲染图像）。

### 1. 三种共享内存接口对比

| 接口族 | 核心系统调用 | 底层载体与可见性 | 清理方式与特点 |
| :-- | :-- | :-- | :-- |
| **POSIX 共享内存**（推荐） | `shm_open()` + `ftruncate()` + `mmap()` | Linux 下映射到 `/dev/shm/<name>`（tmpfs） | 符合标准文件 `fd` 语义；需显式 `shm_unlink()` 清理，否则残留至重启 |
| **System V 共享内存**（传统） | `shmget()` + `shmat()` + `shmctl()` | 内核独立 IPC 对象（`ipcs -m` 可见） | 无需路径文件，但接口较繁琐、不是 `fd`；需 `shmctl(IPC_RMID)` 或 `ipcrm` 清理 |
| **匿名内存文件 `memfd_create`**（Linux 现代方案） | `memfd_create()` + `ftruncate()` + `mmap()` | 纯匿名内核内存文件，不暴露路径名 | 配合 UDS `SCM_RIGHTS` 把 `fd` 传给对端；所有引用关闭后自动回收；创建时加 `MFD_ALLOW_SEALING` 后还可用 `fcntl(F_ADD_SEALS)` 锁定防篡改 |

### 2. POSIX 共享内存的标准四步生命周期

{{< steps >}}
{{< step number="1" title="创建或打开共享对象 shm_open()" >}}
以 `/` 开头的短名称（不含额外斜杠，如 `"/blog_ipc_shm"`）调用 `shm_open()`，Linux 会在 `/dev/shm/` 下生成对应 tmpfs 文件并返回 `fd`。
{{< /step >}}
{{< step number="2" title="设定容量 ftruncate()" >}}
新创建的共享对象初始长度为 **0 字节**，创建方必须调用 `ftruncate(fd, size)` 扩容。漏掉这一步时 `mmap()` 可能仍返回成功，但首次读写映射地址会直接收到 **`SIGBUS`** 崩溃。
{{< /step >}}
{{< step number="3" title="建立共享映射 mmap(..., MAP_SHARED, ...)" >}}
使用 `MAP_SHARED` 将共享对象映射到当前进程虚拟地址空间（不要误写成 `MAP_PRIVATE`，否则会变成写时复制，对端看不到改动）。`mmap()` 成功后即可 `close(shm_fd)`，映射关系不受影响。
{{< /step >}}
{{< step number="4" title="解除映射与释放名称 munmap() + shm_unlink()" >}}
进程退出前用 `munmap()` 解除本进程映射；负责生命周期的一方应调用 `shm_unlink()` 删除 `/dev/shm/` 下的名字（底层物理页会在所有打开的 `fd` 和 `mmap` 映射都释放后回收），避免长期占满内存盘。
{{< /step >}}
{{< /steps >}}

### 3. 并发问题与跨进程同步原语选型

共享内存不负责并发顺序与可见性协调：如果进程 A 刚把结构体的前半段写进物理页，进程 B 此时来读，就会读到新旧混杂的撕裂数据。工程上共享内存必须与同步机制配对使用：

| 跨进程同步方式 | 原理与机制 | 进程崩溃时的行为 | 适用场景 |
| :-- | :-- | :-- | :-- |
| **POSIX 命名信号量**（`sem_open`） | 位于 `/dev/shm/sem.<name>` 的原子 P（`sem_wait`）/ V（`sem_post`）计数器 | 无自动回滚（持锁崩溃会永久扣减计数） | 无亲缘进程的生产者-消费者空/满槽位计数 |
| **POSIX 匿名信号量**（`sem_init(&s, 1, val)`） | 直接把 `sem_t` 放进共享内存，第 2 参数 `pshared=1` | 无自动回滚 | 与共享内存绑定在同一块结构体中，少维护外部名字 |
| **System V 信号量**（`semget`/`semop`） | 支持对一组信号量做原子批量增减 | 支持 `SEM_UNDO`，进程异常退出时内核自动撤销修改 | 需要多信号量原子操作或内核兜底防死锁的传统服务 |
| **跨进程互斥锁**（`pthread_mutex_t`） | 放进共享内存，初始化设 `PTHREAD_PROCESS_SHARED` + `PTHREAD_MUTEX_ROBUST` | 持锁进程崩溃时，下一抢锁方返回 `EOWNERDEAD`（此时已拿到锁），检查修复共享状态后调用 `pthread_mutex_consistent()` 即可恢复 | 需要互斥保护共享数据结构且防持锁崩溃死锁 |
| **无锁环形队列 + `eventfd`** | 共享内存放 SPSC/MPMC 原子头尾指针（`acquire`/`release` 内存序），有数据时写 `eventfd` | 无内核锁死风险，需自行保证单次写一致性 | 低延迟场景，且消费端跑在 `epoll` 事件循环里 |

> [!NOTE]
> **别把二值信号量和互斥锁混为一谈：**
> 互斥锁有 **所有权（Ownership）** 概念：谁加锁就由谁解锁，因此支持 `PTHREAD_MUTEX_ROBUST` 崩溃恢复和优先级继承。信号量没有所有权：进程 A 可以 `sem_wait()`，进程 B 可以 `sem_post()`，更适合“生产完通知消费”的时序同步。

<figure class="not-prose my-6">
<svg class="w-full h-auto" viewBox="0 0 820 356" role="img" aria-label="共享内存与 POSIX 空满信号量配合防止数据撕裂以及高并发下无锁队列搭配 eventfd 的协作模型图" xmlns="http://www.w3.org/2000/svg">
  <style>
    .ipc2 { font-family: ui-sans-serif, system-ui, -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, "Noto Sans SC", sans-serif; }
    .ipc2 .t-title { font-size: 15px; font-weight: 700; fill: rgb(var(--color-neutral-800)); }
    .ipc2 .t-head  { font-size: 13.5px; font-weight: 700; fill: rgb(var(--color-neutral-800)); }
    .ipc2 .t-lbl   { font-size: 12.5px; font-weight: 600; fill: rgb(var(--color-neutral-800)); }
    .ipc2 .t-sub   { font-size: 12px; fill: rgb(var(--color-neutral-500)); }
    .ipc2 .t-code  { font-size: 12px; font-weight: 600; font-family: ui-monospace, SFMono-Regular, Menlo, Consolas, "Noto Sans SC", sans-serif; fill: rgb(var(--color-neutral-800)); }
    .ipc2 .t-b     { font-size: 12px; font-weight: 600; fill: #2563eb; }
    .ipc2 .t-g     { font-size: 12px; font-weight: 600; fill: #059669; }
    .ipc2 .t-v     { font-size: 12px; font-weight: 600; fill: #7c3aed; }
    .ipc2 .t-a     { font-size: 12px; font-weight: 600; fill: #d97706; }
    .ipc2 .c-panel  { fill: rgba(var(--color-neutral-200), 0.25); stroke: rgb(var(--color-neutral-300)); stroke-width: 1.2; }
    .ipc2 .c-blue   { fill: rgba(59, 130, 246, 0.14); stroke: #2563eb; stroke-width: 1.5; }
    .ipc2 .c-green  { fill: rgba(16, 185, 129, 0.14); stroke: #059669; stroke-width: 1.5; }
    .ipc2 .c-violet { fill: rgba(139, 92, 246, 0.14); stroke: #7c3aed; stroke-width: 1.5; }
    .ipc2 .c-amber  { fill: rgba(245, 158, 11, 0.16); stroke: #d97706; stroke-width: 1.5; }
    .ipc2 .c-idx    { fill: rgba(var(--color-neutral-200), 0.72); stroke: rgb(var(--color-neutral-400)); stroke-width: 1.2; }
    .ipc2 .line-g   { stroke: #059669; stroke-width: 1.8; fill: none; }
    .ipc2 .line-b   { stroke: #2563eb; stroke-width: 1.8; fill: none; }
    .ipc2 .line-v   { stroke: #7c3aed; stroke-width: 1.8; fill: none; }
    html.dark .ipc2 .t-title { fill: rgb(var(--color-neutral-100)); }
    html.dark .ipc2 .t-head  { fill: rgb(var(--color-neutral-100)); }
    html.dark .ipc2 .t-lbl   { fill: rgb(var(--color-neutral-100)); }
    html.dark .ipc2 .t-sub   { fill: rgb(var(--color-neutral-400)); }
    html.dark .ipc2 .t-code  { fill: rgb(var(--color-neutral-100)); }
    html.dark .ipc2 .t-b     { fill: #60a5fa; }
    html.dark .ipc2 .t-g     { fill: #34d399; }
    html.dark .ipc2 .t-v     { fill: #a78bfa; }
    html.dark .ipc2 .t-a     { fill: #fbbf24; }
    html.dark .ipc2 .c-panel  { fill: rgba(var(--color-neutral-800), 0.35); stroke: rgb(var(--color-neutral-700)); }
    html.dark .ipc2 .c-blue   { fill: rgba(59, 130, 246, 0.22); stroke: #60a5fa; }
    html.dark .ipc2 .c-green  { fill: rgba(16, 185, 129, 0.22); stroke: #34d399; }
    html.dark .ipc2 .c-violet { fill: rgba(139, 92, 246, 0.24); stroke: #a78bfa; }
    html.dark .ipc2 .c-amber  { fill: rgba(245, 158, 11, 0.22); stroke: #fbbf24; }
    html.dark .ipc2 .c-idx    { fill: rgba(var(--color-neutral-700), 0.7); stroke: rgb(var(--color-neutral-500)); }
    html.dark .ipc2 .line-g   { stroke: #34d399; }
    html.dark .ipc2 .line-b   { stroke: #60a5fa; }
    html.dark .ipc2 .line-v   { stroke: #a78bfa; }
  </style>
  <defs>
    <marker id="ipc2-arr-g" viewBox="0 0 10 10" refX="8" refY="5" markerWidth="6" markerHeight="6" orient="auto"><path d="M1,1 L9,5 L1,9 z" fill="#10b981"/></marker>
    <marker id="ipc2-arr-b" viewBox="0 0 10 10" refX="8" refY="5" markerWidth="6" markerHeight="6" orient="auto"><path d="M1,1 L9,5 L1,9 z" fill="#3b82f6"/></marker>
    <marker id="ipc2-arr-b-l" viewBox="0 0 10 10" refX="2" refY="5" markerWidth="6" markerHeight="6" orient="auto"><path d="M9,1 L1,5 L9,9 z" fill="#3b82f6"/></marker>
    <marker id="ipc2-arr-v" viewBox="0 0 10 10" refX="8" refY="5" markerWidth="6" markerHeight="6" orient="auto"><path d="M1,1 L9,5 L1,9 z" fill="#8b5cf6"/></marker>
    <marker id="ipc2-arr-v-l" viewBox="0 0 10 10" refX="2" refY="5" markerWidth="6" markerHeight="6" orient="auto"><path d="M9,1 L1,5 L9,9 z" fill="#8b5cf6"/></marker>
  </defs>
  <g class="ipc2">
    <text x="410" y="25" text-anchor="middle" class="t-title">共享内存并发协作模型：空 / 满信号量防数据撕裂与 epoll 唤醒</text>
    <rect x="16" y="46" width="212" height="222" rx="10" class="c-panel"/>
    <text x="122" y="70" text-anchor="middle" class="t-head">生产者进程 A</text>
    <rect x="30" y="84" width="184" height="72" rx="8" class="c-green"/>
    <text x="122" y="106" text-anchor="middle" class="t-lbl">② 写入完整数据块</text>
    <text x="122" y="126" text-anchor="middle" class="t-code">seq / len / data</text>
    <text x="122" y="145" text-anchor="middle" class="t-sub">独占槽位期间零拷贝写</text>
    <rect x="30" y="176" width="184" height="76" rx="8" class="c-blue"/>
    <text x="122" y="198" text-anchor="middle" class="t-lbl">① 写前：sem_wait(empty)</text>
    <text x="122" y="218" text-anchor="middle" class="t-lbl">③ 写后：sem_post(full)</text>
    <text x="122" y="239" text-anchor="middle" class="t-sub">无空槽阻塞 · 写完唤醒对端</text>
    <rect x="266" y="46" width="288" height="222" rx="10" class="c-panel"/>
    <text x="410" y="70" text-anchor="middle" class="t-head">共享物理页与同步控制</text>
    <rect x="282" y="84" width="256" height="72" rx="8" class="c-amber"/>
    <text x="410" y="104" text-anchor="middle" class="t-lbl">共享物理页（struct SharedSlot）</text>
    <rect x="294" y="114" width="56" height="30" rx="4" class="c-blue"/>
    <text x="322" y="133" text-anchor="middle" class="t-code">seq</text>
    <rect x="356" y="114" width="56" height="30" rx="4" class="c-blue"/>
    <text x="384" y="133" text-anchor="middle" class="t-code">len</text>
    <rect x="418" y="114" width="108" height="30" rx="4" class="c-green"/>
    <text x="472" y="133" text-anchor="middle" class="t-code">data[256]</text>
    <rect x="282" y="176" width="256" height="76" rx="8" class="c-violet"/>
    <text x="410" y="198" text-anchor="middle" class="t-lbl">POSIX 信号量（同步读写顺序）</text>
    <text x="410" y="219" text-anchor="middle" class="t-code">sem_empty (单槽初值 = 1)</text>
    <text x="410" y="239" text-anchor="middle" class="t-code">sem_full  (初值 = 0)</text>
    <rect x="592" y="46" width="212" height="222" rx="10" class="c-panel"/>
    <text x="698" y="70" text-anchor="middle" class="t-head">消费者进程 B</text>
    <rect x="606" y="84" width="184" height="72" rx="8" class="c-green"/>
    <text x="698" y="106" text-anchor="middle" class="t-lbl">⑤ 读取完整数据块</text>
    <text x="698" y="126" text-anchor="middle" class="t-code">read seq / len / data</text>
    <text x="698" y="145" text-anchor="middle" class="t-sub">绝不读到写一半的脏数据</text>
    <rect x="606" y="176" width="184" height="76" rx="8" class="c-violet"/>
    <text x="698" y="198" text-anchor="middle" class="t-lbl">④ 读前：sem_wait(full)</text>
    <text x="698" y="218" text-anchor="middle" class="t-lbl">⑥ 读后：sem_post(empty)</text>
    <text x="698" y="239" text-anchor="middle" class="t-sub">有货才读 · 读完归还槽位</text>
    <line x1="214" y1="120" x2="278" y2="120" class="line-g" marker-end="url(#ipc2-arr-g)"/>
    <line x1="538" y1="120" x2="602" y2="120" class="line-g" marker-end="url(#ipc2-arr-g)"/>
    <line x1="218" y1="214" x2="278" y2="214" class="line-b" marker-start="url(#ipc2-arr-b-l)" marker-end="url(#ipc2-arr-b)"/>
    <line x1="542" y1="214" x2="602" y2="214" class="line-v" marker-start="url(#ipc2-arr-v-l)" marker-end="url(#ipc2-arr-v)"/>
    <rect x="16" y="284" width="788" height="58" rx="8" class="c-idx"/>
    <text x="410" y="307" text-anchor="middle" class="t-lbl">工程进阶：多写者互斥用 PTHREAD_MUTEX_ROBUST 防持锁崩溃死锁</text>
    <text x="410" y="328" text-anchor="middle" class="t-sub">消费端跑在 epoll 循环时，改用「共享内存无锁环形队列 + eventfd」替代阻塞式 sem_wait</text>
  </g>
</svg>
</figure>

---

## 四、 消息队列与信号：异步消息、控制通知与 fd 化演进

### 1. 消息队列：别把 POSIX 和 System V 混为一谈

与管道的纯字节流不同，消息队列按“独立包裹”收发数据，每条消息自带明确边界，且发送方写入后即使立即退出，消息仍保留在内核队列里等待接收方取走。日常资料经常把 POSIX 消息队列和 System V 消息队列的特性混在一起讲，两者在 Linux 上的行为其实有明显差别：

| 对比维度 | POSIX 消息队列（`mq_open` / `mq_send` / `mq_receive`） | System V 消息队列（`msgget` / `msgsnd` / `msgrcv`） |
| :-- | :-- | :-- |
| **出队顺序与筛选** | 严格按最高优先级（`msg_prio`）优先，同优先级 FIFO；**不能**按自定义类型挑着取 | 每条消息带 `long mtype`，`msgrcv()` 可按 `msgtyp` 指定类型定向取出 |
| **是否可接入 `epoll`** | Linux 下支持：`mqd_t` 底层是文件描述符，可直接放进 `epoll` / `poll`（属 Linux 扩展特性） | 不支持：`msqid` 不是文件描述符，无法直接和网络 I/O 统一放进 `epoll` |
| **异步到达通知** | 支持 `mq_notify()`（空队列变非空时触发信号或回调线程） | 不支持 |
| **内核上限与查看** | 受 `/proc/sys/fs/mqueue/msg_max`、`msgsize_max` 限制；挂载 `mqueue` 文件系统可见 | 受 `kernel.msgmax` / `kernel.msgmnb` 限制；用 `ipcs -q` 查看 |

在现代 Linux 服务端里，消息队列用得相对少：传大块数据追求低延迟不如共享内存，通用本机服务通信又不如 Unix Domain Socket 灵活（没有 `msgsize_max` 限制、天然全双工且能传 `fd`）。

### 2. 信号（Signal）与异步信号安全

信号是内核投递给进程的异步控制事件，适合表达“停服（`SIGTERM`）”“重读配置（`SIGHUP`）”“子进程退出（`SIGCHLD`）”等轻量控制意图：

- **标准信号（`1..31`）不排队、会合并**：同一标准信号在阻塞期间连续到来 5 次，解除阻塞后进程可能只收到 1 次，不能用来精确计数。
- **实时信号（`SIGRTMIN..SIGRTMAX`）可排队并携带小载荷**：配合 `sigqueue()` 和 `SA_SIGINFO`，可以在队列中保留每次投递并附带一个 `union sigval`（一个 `int` 或 `void*`，跨进程场景下只有整数值有意义），但仅限少量元数据，不适合传业务数据。

> [!WARNING]
> **异步信号安全（Async-Signal-Safe）红线：**
> 传统信号处理函数可能在主程序任意指令间隙打断执行——哪怕主线程正拿着 `malloc` 或 `printf` 的内部锁。因此在 `signal` / `sigaction` 回调里**严禁调用 `printf`、`malloc`、`free`、`std::cout`、`pthread_mutex_lock`**，只应做极简操作（如置位 `volatile sig_atomic_t` 标志或调用 `write()` 写 self-pipe）。

### 3. 现代 Linux 的 fd 化演进：`signalfd` 与 `eventfd`

为了避开异步信号回调的限制，也为了把共享内存等非 `fd` 事件接入统一的 `epoll` 事件循环，现代 Linux 提供了两个常用系统调用：

- **`signalfd()`**：先用 `pthread_sigmask()` 屏蔽目标信号[^1]，再用 `signalfd()` 把信号变成一个可读文件描述符。信号到来时内核唤醒 `epoll`，业务线程在主循环里同步 `read()` 出 `struct signalfd_siginfo`，随后就可以安全调用日志库、锁或清理逻辑。多线程程序里需要保证**所有线程**都屏蔽了目标信号（通常在创建子线程前于主线程调用 `pthread_sigmask()`），否则信号仍可能投递到未屏蔽的线程。
- **`eventfd()`**：在内核里维护一个 64 位无符号整数计数器。写端 `write()` 一个 `uint64_t` 数值会累加计数并唤醒监听它的 `epoll`；读端 `read()` 取出累加值并清零（可配 `EFD_SEMAPHORE` 改为每次减 1）。它开销很小，常与共享内存无锁队列搭配，用来唤醒 `epoll` 收数据。注意 `eventfd` 没有文件系统路径名：亲缘进程通过 `fork()` 继承共享，无亲缘进程则可通过后文的 `AF_UNIX` `SCM_RIGHTS` 传递该 `fd`。

{{< tabs >}}
{{< tab label="signalfd：把异步信号并入同步事件循环" >}}
```c
#define _POSIX_C_SOURCE 200809L
#include <signal.h>
#include <sys/signalfd.h>
#include <unistd.h>

sigset_t mask;
sigemptyset(&mask);
sigaddset(&mask, SIGINT);
sigaddset(&mask, SIGTERM);

// 1. 先阻塞默认异步投递，确保信号只走 signalfd（多线程程序需在建线程前调用 pthread_sigmask）
pthread_sigmask(SIG_BLOCK, &mask, NULL);

// 2. 创建可加入 epoll 的信号描述符
int sfd = signalfd(-1, &mask, SFD_NONBLOCK | SFD_CLOEXEC);

// 3. epoll 报可读后，在普通上下文里安全读取并处理
struct signalfd_siginfo fdsi;
if (read(sfd, &fdsi, sizeof(fdsi)) == (ssize_t)sizeof(fdsi)) {
    // 此时可放心打日志、释放连接、优雅退出
}
```
{{< /tab >}}
{{< tab label="eventfd：配合共享内存唤醒 epoll" >}}
```c
#include <stdint.h>
#include <sys/eventfd.h>
#include <unistd.h>

// 初值为 0，支持直接挂进 epoll
int efd = eventfd(0, EFD_NONBLOCK | EFD_CLOEXEC);

// 生产者写完共享内存后，累加计数唤醒消费端
uint64_t one = 1;
(void)write(efd, &one, sizeof(one));

// 消费者被 epoll 唤醒后读出累计通知次数并清零，再批量排空共享内存队列
uint64_t count = 0;
(void)read(efd, &count, sizeof(count));
```
{{< /tab >}}
{{< /tabs >}}

---

## 五、 Unix Domain Socket（`AF_UNIX`）：本机服务通信的通用选择

Unix Domain Socket（地址族 `AF_UNIX` / `AF_LOCAL`）沿用了与 TCP/UDP 一致的 Socket API，把通信范围限定在本机内核内，既有完整的 Socket 生态，也省掉了网络协议栈开销。Docker（`/var/run/docker.sock`）、MySQL、PostgreSQL、Redis、systemd 的本机通信普遍使用它。

关于 `socket()`、`bind()`、`listen()`、`accept4()`、`send()`、`recv()` 与字节流分帧的完整系统调用细节，见专栏第一篇：

{{< article link="/posts/linux-socket/" showSummary=true >}}

### 1. 为什么比走 `127.0.0.1` 的回环 TCP 更快

走 `127.0.0.1` 的回环 TCP 仍要完整走一遍 IP 与 TCP 协议栈：三次握手、TCP/IP 头部封装与解析、路由查表、校验和计算、滑动窗口、拥塞控制与 `TIME_WAIT` 状态维护。而 `AF_UNIX` 在内核里直接分配 `sk_buff`，把发送方用户态数据拷贝并挂进对端套接字的接收队列（`sk_receive_queue`），对端 `recv()` 时再拷回用户态。数据同样经过 2 次拷贝，但**省掉了整套网络协议栈的处理开销**。

### 2. 三种套接字类型与三种寻址方式

| 维度 | 可选形态 | 核心行为与适用场景 |
| :--: | :-- | :-- |
| 套接字类型 | **`SOCK_STREAM`** | 面向连接、可靠有序字节流（类似 TCP，需自行分帧防半包粘包） |
| 套接字类型 | **`SOCK_DGRAM`** | 无连接、保留消息边界；与网络 UDP 不同，本机内核里可靠不丢包、不乱序（缓冲满时写阻塞或报 `EAGAIN`） |
| 套接字类型 | **`SOCK_SEQPACKET`** | 面向连接 + 可靠有序 + 保留消息边界，兼得 `STREAM` 与 `DGRAM` 特点，适合做本机 RPC 或控制通道 |
| 寻址方式 | **路径套接字**（如 `/run/app.sock`） | 通过文件系统权限位（`chmod` / 目录权限）控制谁能连接；退出或重启前记得 `unlink()` 旧路径 |
| 寻址方式 | **抽象命名空间**（`sun_path[0] = '\0'`） | Linux 特有，不生成磁盘路径文件、进程关闭后由内核自动回收；但不受文件权限控制，需自行做对端鉴权 |
| 寻址方式 | **匿名对 `socketpair()`** | 一次返回一对已连接的全双工 `AF_UNIX` fd，亲缘进程间可直接替代两根单向 `pipe` |

### 3. 两个特有能力：`SCM_RIGHTS` 传 `fd` 与 `SO_PEERCRED` 鉴权

1. **跨进程传递文件描述符（`SCM_RIGHTS`）**：通过 `sendmsg()` / `recvmsg()` 的辅助控制数据（ancillary data，`cmsg_type = SCM_RIGHTS`），进程 A 可以把自己打开的文件、管道、`memfd` 或活跃的 TCP 连接 `conn_fd` 直接“过户”给没有亲缘关系的进程 B。传递的**不是整数值本身**，而是由内核在进程 B 的文件描述符表 `files_struct` 里分配一个新的空闲下标，指向同一个底层 `struct file` 并把引用计数 `f_count` 加 1。很多多进程网关的平滑热重启（旧进程把监听套接字或活跃连接移交给新进程）、沙箱权限隔离（高权限进程替低权限沙箱 `open()` 指定文件并过户 `fd`）都基于这套机制。
2. **内核级对端身份鉴权（`SO_PEERCRED`）**：对已连接的 `AF_UNIX` 套接字调用 `getsockopt(cfd, SOL_SOCKET, SO_PEERCRED, &cred, &len)`，内核会填入连接建立（`connect` / `listen` / `socketpair`）时对端进程的真实 `pid`、`uid`、`gid`（`struct ucred`，glibc 下需定义 `_GNU_SOURCE`）。该信息由内核核验写入、用户态无法伪造，适合服务端做本机权限校验。

<figure class="not-prose my-6">
<svg class="w-full h-auto" viewBox="0 0 820 356" role="img" aria-label="Unix Domain Socket 通过 SCM_RIGHTS 辅助数据在两个独立进程间过户同一内核 struct file 并递增引用计数的对象链路图" xmlns="http://www.w3.org/2000/svg">
  <style>
    .ipc3 { font-family: ui-sans-serif, system-ui, -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, "Noto Sans SC", sans-serif; }
    .ipc3 .t-title { font-size: 15px; font-weight: 700; fill: rgb(var(--color-neutral-800)); }
    .ipc3 .t-head  { font-size: 13.5px; font-weight: 700; fill: rgb(var(--color-neutral-800)); }
    .ipc3 .t-lbl   { font-size: 12.5px; font-weight: 600; fill: rgb(var(--color-neutral-800)); }
    .ipc3 .t-sub   { font-size: 12px; fill: rgb(var(--color-neutral-500)); }
    .ipc3 .t-code  { font-size: 12px; font-weight: 600; font-family: ui-monospace, SFMono-Regular, Menlo, Consolas, "Noto Sans SC", sans-serif; fill: rgb(var(--color-neutral-800)); }
    .ipc3 .t-g     { font-size: 12px; font-weight: 600; fill: #059669; }
    .ipc3 .t-v     { font-size: 12px; font-weight: 600; fill: #7c3aed; }
    .ipc3 .t-a     { font-size: 12px; font-weight: 600; fill: #d97706; }
    .ipc3 .c-panel  { fill: rgba(var(--color-neutral-200), 0.25); stroke: rgb(var(--color-neutral-300)); stroke-width: 1.2; }
    .ipc3 .c-blue   { fill: rgba(59, 130, 246, 0.14); stroke: #2563eb; stroke-width: 1.5; }
    .ipc3 .c-green  { fill: rgba(16, 185, 129, 0.14); stroke: #059669; stroke-width: 1.5; }
    .ipc3 .c-violet { fill: rgba(139, 92, 246, 0.14); stroke: #7c3aed; stroke-width: 1.5; }
    .ipc3 .c-amber  { fill: rgba(245, 158, 11, 0.16); stroke: #d97706; stroke-width: 1.5; }
    .ipc3 .c-idle   { fill: rgba(var(--color-neutral-300), 0.35); stroke: rgb(var(--color-neutral-400)); stroke-width: 1.2; stroke-dasharray: 4 3; }
    .ipc3 .line-g   { stroke: #059669; stroke-width: 1.8; fill: none; }
    .ipc3 .line-b   { stroke: #2563eb; stroke-width: 1.8; fill: none; }
    .ipc3 .line-v   { stroke: #7c3aed; stroke-width: 1.8; stroke-dasharray: 5 3; fill: none; }
    html.dark .ipc3 .t-title { fill: rgb(var(--color-neutral-100)); }
    html.dark .ipc3 .t-head  { fill: rgb(var(--color-neutral-100)); }
    html.dark .ipc3 .t-lbl   { fill: rgb(var(--color-neutral-100)); }
    html.dark .ipc3 .t-sub   { fill: rgb(var(--color-neutral-400)); }
    html.dark .ipc3 .t-code  { fill: rgb(var(--color-neutral-100)); }
    html.dark .ipc3 .t-g     { fill: #34d399; }
    html.dark .ipc3 .t-v     { fill: #a78bfa; }
    html.dark .ipc3 .t-a     { fill: #fbbf24; }
    html.dark .ipc3 .c-panel  { fill: rgba(var(--color-neutral-800), 0.35); stroke: rgb(var(--color-neutral-700)); }
    html.dark .ipc3 .c-blue   { fill: rgba(59, 130, 246, 0.22); stroke: #60a5fa; }
    html.dark .ipc3 .c-green  { fill: rgba(16, 185, 129, 0.22); stroke: #34d399; }
    html.dark .ipc3 .c-violet { fill: rgba(139, 92, 246, 0.24); stroke: #a78bfa; }
    html.dark .ipc3 .c-amber  { fill: rgba(245, 158, 11, 0.22); stroke: #fbbf24; }
    html.dark .ipc3 .c-idle   { fill: rgba(var(--color-neutral-700), 0.35); stroke: rgb(var(--color-neutral-600)); }
    html.dark .ipc3 .line-g   { stroke: #34d399; }
    html.dark .ipc3 .line-b   { stroke: #60a5fa; }
    html.dark .ipc3 .line-v   { stroke: #a78bfa; }
  </style>
  <defs>
    <marker id="ipc3-arr-g" viewBox="0 0 10 10" refX="8" refY="5" markerWidth="6" markerHeight="6" orient="auto"><path d="M1,1 L9,5 L1,9 z" fill="#10b981"/></marker>
    <marker id="ipc3-arr-b" viewBox="0 0 10 10" refX="8" refY="5" markerWidth="6" markerHeight="6" orient="auto"><path d="M1,1 L9,5 L1,9 z" fill="#3b82f6"/></marker>
    <marker id="ipc3-arr-v" viewBox="0 0 10 10" refX="8" refY="5" markerWidth="6" markerHeight="6" orient="auto"><path d="M1,1 L9,5 L1,9 z" fill="#8b5cf6"/></marker>
  </defs>
  <g class="ipc3">
    <text x="410" y="24" text-anchor="middle" class="t-title">AF_UNIX + SCM_RIGHTS 跨进程传递 fd：过户内核对象，而非传整数</text>
    <rect x="16" y="44" width="218" height="226" rx="10" class="c-panel"/>
    <text x="125" y="68" text-anchor="middle" class="t-head">发送进程 A（files_struct）</text>
    <rect x="28" y="80" width="194" height="28" rx="6" class="c-idle"/>
    <text x="125" y="99" text-anchor="middle" class="t-code">0..2: std I/O</text>
    <rect x="28" y="116" width="194" height="52" rx="8" class="c-green"/>
    <text x="125" y="137" text-anchor="middle" class="t-code">3: target_fd</text>
    <text x="125" y="156" text-anchor="middle" class="t-sub">open("sample.txt")</text>
    <rect x="28" y="182" width="194" height="52" rx="8" class="c-blue"/>
    <text x="125" y="203" text-anchor="middle" class="t-code">4: uds_fd</text>
    <text x="125" y="222" text-anchor="middle" class="t-sub">sendmsg(..., fd=3)</text>
    <text x="125" y="256" text-anchor="middle" class="t-sub">可随后 close(3)</text>
    <rect x="278" y="44" width="264" height="226" rx="10" class="c-panel"/>
    <text x="410" y="68" text-anchor="middle" class="t-head">Linux 内核空间（共享对象）</text>
    <rect x="292" y="88" width="236" height="82" rx="8" class="c-green"/>
    <text x="410" y="110" text-anchor="middle" class="t-code">struct file (sample.txt)</text>
    <text x="410" y="132" text-anchor="middle" class="t-g">引用计数 f_count：1 → 2</text>
    <text x="410" y="154" text-anchor="middle" class="t-sub">共享打开状态、f_pos 与 inode</text>
    <rect x="292" y="190" width="236" height="64" rx="8" class="c-violet"/>
    <text x="410" y="212" text-anchor="middle" class="t-lbl">AF_UNIX 辅助控制通道</text>
    <text x="410" y="232" text-anchor="middle" class="t-code">cmsg_type = SCM_RIGHTS</text>
    <line x1="410" y1="190" x2="410" y2="174" class="line-v" marker-end="url(#ipc3-arr-v)"/>
    <rect x="586" y="44" width="218" height="226" rx="10" class="c-panel"/>
    <text x="695" y="68" text-anchor="middle" class="t-head">接收进程 B（files_struct）</text>
    <rect x="598" y="80" width="194" height="28" rx="6" class="c-idle"/>
    <text x="695" y="99" text-anchor="middle" class="t-code">0..2 std, 3 listen_fd</text>
    <rect x="598" y="116" width="194" height="52" rx="8" class="c-green"/>
    <text x="695" y="137" text-anchor="middle" class="t-code">5: passed_fd</text>
    <text x="695" y="156" text-anchor="middle" class="t-sub">内核分配新号并绑定 file</text>
    <rect x="598" y="182" width="194" height="52" rx="8" class="c-blue"/>
    <text x="695" y="203" text-anchor="middle" class="t-code">4: conn_fd</text>
    <text x="695" y="222" text-anchor="middle" class="t-sub">recvmsg(MSG_CMSG_CLOEXEC)</text>
    <text x="695" y="256" text-anchor="middle" class="t-sub">read(5) 直接读出内容</text>
    <line x1="222" y1="142" x2="288" y2="142" class="line-g" marker-end="url(#ipc3-arr-g)"/>
    <line x1="598" y1="142" x2="532" y2="142" class="line-g" marker-end="url(#ipc3-arr-g)"/>
    <line x1="222" y1="214" x2="288" y2="214" class="line-b" marker-end="url(#ipc3-arr-b)"/>
    <line x1="528" y1="214" x2="594" y2="214" class="line-b" marker-end="url(#ipc3-arr-b)"/>
    <rect x="16" y="286" width="788" height="56" rx="8" class="c-amber"/>
    <text x="410" y="309" text-anchor="middle" class="t-a">进程 A 的 fd=3 与进程 B 拿到的新 fd=5 编号不同，却指向同一个 struct file</text>
    <text x="410" y="330" text-anchor="middle" class="t-sub">即使进程 A 立刻 close(3)，只要 f_count 仍大于 0，进程 B 照样能用 fd=5 读写或接管 TCP 连接</text>
  </g>
</svg>
</figure>

---

## 六、 工程选型决策树与完整可运行 C11 实战

### 1. 一张图做工程选型

{{< mermaid >}}
flowchart TB
    Start(["需要本机跨进程协作"]) --> Kind{"主要诉求是什么？"}
    Kind -->|仅控制通知 / 进程启停| Sig["信号 Signal<br/>（服务端推荐 signalfd 接入 epoll）"]
    Kind -->|需要传输业务数据| Perf{"追求极低延迟 / 大块零拷贝？"}
    Perf -->|是：行情 / 音视频 / 大图| Shm["共享内存 shm_open + mmap<br/>搭配信号量 / ROBUST 锁 / 无锁队列 + eventfd"]
    Perf -->|否：常规服务间通信| Flow{"只是简单单向父子字节流？"}
    Flow -->|是| Pipe["匿名管道 pipe2()<br/>（无亲缘关系用 mkfifo）"]
    Flow -->|否：全双工 / 多客户端 / 需接 epoll| Uds["Unix Domain Socket (AF_UNIX)<br/>支持 SOCK_SEQPACKET · SCM_RIGHTS 传 fd · SO_PEERCRED"]

    classDef hw stroke:#f59e0b,stroke-width:2px
    classDef idx stroke:#2563eb,stroke-width:2px
    classDef ok stroke:#10b981,stroke-width:2px
    class Start,Kind,Perf,Flow hw
    class Sig,Pipe idx
    class Shm,Uds ok
{{< /mermaid >}}

如果业务既不需要全双工连接、又希望内核帮忙持久化并按优先级排队处理定界小消息，则可以考虑 POSIX 消息队列 `mq_open()`。

### 2. 完整可编译运行的 POSIX C11 示例

下面提供两组完整 C11 示例程序，分别演示共享内存同步与 UDS 传递 `fd`，均已用 `gcc` 和 `clang`（`-std=c11 -pedantic-errors -Wall -Wextra -Werror`）编译运行通过。

#### Demo 1：共享内存 + POSIX 命名信号量（跨无关进程零拷贝）

`shm_sem_demo.c` 通过 `consumer` 和 `producer` 两个独立进程角色演示完整的 `shm_open` → `ftruncate` → `mmap` → `sem_wait`/`sem_post` → 清理 `/dev/shm` 流程：

<details>
<summary>点击展开完整源码：shm_sem_demo.c（POSIX 共享内存 + 双信号量生产者/消费者）</summary>

```c
#define _POSIX_C_SOURCE 200809L
#include <errno.h>
#include <fcntl.h>
#include <semaphore.h>
#include <signal.h>
#include <stdint.h>
#include <stdio.h>
#include <stdlib.h>
#include <string.h>
#include <sys/mman.h>
#include <sys/stat.h>
#include <unistd.h>

#define SHM_NAME       "/blog_ipc_shm_demo"
#define SEM_EMPTY_NAME "/blog_ipc_sem_empty"
#define SEM_FULL_NAME  "/blog_ipc_sem_full"
#define MSG_MAX        256

struct SharedSlot {
    uint32_t seq;
    uint32_t len;
    char     data[MSG_MAX];
};

static volatile sig_atomic_t g_stop = 0;

static void handle_sigint(int signo) {
    (void)signo;
    g_stop = 1;
}

static int run_consumer(void) {
    struct sigaction sa;
    memset(&sa, 0, sizeof(sa));
    sa.sa_handler = handle_sigint;
    sigemptyset(&sa.sa_mask);
    if (sigaction(SIGINT, &sa, NULL) < 0 || sigaction(SIGTERM, &sa, NULL) < 0) {
        perror("sigaction");
        return EXIT_FAILURE;
    }

    // 演示单实例启动：清理上次遗留对象（生产环境应配合 flock 锁文件避免并发启动竞争）
    shm_unlink(SHM_NAME);
    sem_unlink(SEM_EMPTY_NAME);
    sem_unlink(SEM_FULL_NAME);

    int shm_fd = shm_open(SHM_NAME, O_CREAT | O_EXCL | O_RDWR, 0600);
    if (shm_fd < 0) {
        perror("shm_open");
        return EXIT_FAILURE;
    }

    // 必须 ftruncate 设定容量，否则访问 mmap 区域会触发 SIGBUS
    if (ftruncate(shm_fd, (off_t)sizeof(struct SharedSlot)) < 0) {
        perror("ftruncate");
        close(shm_fd);
        shm_unlink(SHM_NAME);
        return EXIT_FAILURE;
    }

    struct SharedSlot *slot = mmap(NULL, sizeof(*slot),
                                   PROT_READ | PROT_WRITE, MAP_SHARED, shm_fd, 0);
    close(shm_fd); // mmap 成功后可立即关闭 fd，映射继续有效
    if (slot == MAP_FAILED) {
        perror("mmap");
        shm_unlink(SHM_NAME);
        return EXIT_FAILURE;
    }
    memset(slot, 0, sizeof(*slot));

    sem_t *sem_empty = sem_open(SEM_EMPTY_NAME, O_CREAT | O_EXCL, 0600, 1);
    sem_t *sem_full  = sem_open(SEM_FULL_NAME,  O_CREAT | O_EXCL, 0600, 0);
    if (sem_empty == SEM_FAILED || sem_full == SEM_FAILED) {
        perror("sem_open");
        if (sem_empty != SEM_FAILED) sem_close(sem_empty);
        if (sem_full != SEM_FAILED)  sem_close(sem_full);
        munmap(slot, sizeof(*slot));
        shm_unlink(SHM_NAME);
        sem_unlink(SEM_EMPTY_NAME);
        sem_unlink(SEM_FULL_NAME);
        return EXIT_FAILURE;
    }

    printf("[consumer pid=%ld] ready, waiting on %s (Ctrl+C to stop) ...\n",
           (long)getpid(), SHM_NAME);
    fflush(stdout);

    while (!g_stop) {
        if (sem_wait(sem_full) < 0) {
            if (errno == EINTR) continue;
            perror("sem_wait");
            break;
        }
        uint32_t n = slot->len < MSG_MAX ? slot->len : MSG_MAX - 1;
        printf("[consumer] seq=%u len=%u data=\"%.*s\"\n", slot->seq, n, (int)n, slot->data);
        fflush(stdout);
        int is_quit = (n == 4 && memcmp(slot->data, "quit", 4) == 0);

        if (sem_post(sem_empty) < 0) {
            perror("sem_post");
            break;
        }
        if (is_quit) break;
    }

    sem_close(sem_empty);
    sem_close(sem_full);
    sem_unlink(SEM_EMPTY_NAME);
    sem_unlink(SEM_FULL_NAME);
    munmap(slot, sizeof(*slot));
    shm_unlink(SHM_NAME);
    printf("[consumer] cleaned up /dev/shm and exited\n");
    return EXIT_SUCCESS;
}

static int run_producer(const char *msg, uint32_t seq) {
    int shm_fd = shm_open(SHM_NAME, O_RDWR, 0);
    if (shm_fd < 0) {
        perror("shm_open (start consumer first)");
        return EXIT_FAILURE;
    }

    struct SharedSlot *slot = mmap(NULL, sizeof(*slot),
                                   PROT_READ | PROT_WRITE, MAP_SHARED, shm_fd, 0);
    close(shm_fd);
    if (slot == MAP_FAILED) {
        perror("mmap");
        return EXIT_FAILURE;
    }

    sem_t *sem_empty = sem_open(SEM_EMPTY_NAME, 0);
    sem_t *sem_full  = sem_open(SEM_FULL_NAME, 0);
    if (sem_empty == SEM_FAILED || sem_full == SEM_FAILED) {
        perror("sem_open");
        if (sem_empty != SEM_FAILED) sem_close(sem_empty);
        if (sem_full != SEM_FAILED)  sem_close(sem_full);
        munmap(slot, sizeof(*slot));
        return EXIT_FAILURE;
    }

    int rc = EXIT_FAILURE;
    while (sem_wait(sem_empty) < 0) {
        if (errno != EINTR) {
            perror("sem_wait");
            goto cleanup;
        }
    }

    size_t len = strlen(msg);
    if (len >= MSG_MAX) len = MSG_MAX - 1;
    slot->seq = seq;
    slot->len = (uint32_t)len;
    memcpy(slot->data, msg, len);
    slot->data[len] = '\0';

    if (sem_post(sem_full) < 0) {
        perror("sem_post");
        goto cleanup;
    }
    printf("[producer pid=%ld] wrote seq=%u (%zu bytes)\n", (long)getpid(), seq, len);
    rc = EXIT_SUCCESS;

cleanup:
    sem_close(sem_empty);
    sem_close(sem_full);
    munmap(slot, sizeof(*slot));
    return rc;
}

int main(int argc, char *argv[]) {
    if (argc >= 2 && strcmp(argv[1], "consumer") == 0) {
        return run_consumer();
    }
    if (argc >= 3 && strcmp(argv[1], "producer") == 0) {
        uint32_t seq = (argc >= 4) ? (uint32_t)strtoul(argv[3], NULL, 10) : 1U;
        return run_producer(argv[2], seq);
    }
    fprintf(stderr, "Usage:\n  %s consumer\n  %s producer <message> [seq]\n", argv[0], argv[0]);
    return EXIT_FAILURE;
}
```

</details>

编译并双终端验证（老版本 glibc 需保留 `-pthread -lrt`，新版 glibc 也完全兼容）：

```bash
gcc -std=c11 -Wall -Wextra -O2 shm_sem_demo.c -o shm_sem_demo -pthread -lrt

# 终端 1：启动消费者创建共享内存并等待
./shm_sem_demo consumer

# 终端 2：独立生产者进程写入消息，最后发 quit 触发清理退出
./shm_sem_demo producer "hello shared memory zero-copy" 1
./shm_sem_demo producer "quit" 2
```

#### Demo 2：Unix Domain Socket + `SCM_RIGHTS` 跨进程传 `fd` + `SO_PEERCRED` 鉴权

`uds_passfd_demo.c` 演示客户端打开本地文件后，不传文件名、而是直接通过 `SCM_RIGHTS` 把 `fd` 过户给服务端；服务端先通过 `SO_PEERCRED` 校验客户端 PID/UID/GID，再用内核新分配的本地 `fd` 直接读出文件内容：

<details>
<summary>点击展开完整源码：uds_passfd_demo.c（AF_UNIX 跨进程过户 fd 与对端鉴权）</summary>

```c
#define _GNU_SOURCE
#include <errno.h>
#include <fcntl.h>
#include <stdio.h>
#include <stdlib.h>
#include <string.h>
#include <sys/socket.h>
#include <sys/un.h>
#include <unistd.h>

#define SOCK_PATH "/tmp/blog_ipc_passfd.sock"

static int send_fd(int sock, int fd_to_send) {
    char dummy = 'F'; // SCM_RIGHTS 至少需要附带 1 字节普通数据
    struct iovec iov = { .iov_base = &dummy, .iov_len = 1 };

    union {
        char           buf[CMSG_SPACE(sizeof(int))];
        struct cmsghdr align;
    } ctrl;
    memset(&ctrl, 0, sizeof(ctrl));

    struct msghdr msg;
    memset(&msg, 0, sizeof(msg));
    msg.msg_iov        = &iov;
    msg.msg_iovlen     = 1;
    msg.msg_control    = ctrl.buf;
    msg.msg_controllen = sizeof(ctrl.buf);

    struct cmsghdr *cmsg = CMSG_FIRSTHDR(&msg);
    cmsg->cmsg_level = SOL_SOCKET;
    cmsg->cmsg_type  = SCM_RIGHTS;
    cmsg->cmsg_len   = CMSG_LEN(sizeof(int));
    memcpy(CMSG_DATA(cmsg), &fd_to_send, sizeof(int));

    while (sendmsg(sock, &msg, MSG_NOSIGNAL) < 0) {
        if (errno == EINTR) continue;
        return -1;
    }
    return 0;
}

static int recv_fd(int sock) {
    char dummy = 0;
    struct iovec iov = { .iov_base = &dummy, .iov_len = 1 };

    union {
        char           buf[CMSG_SPACE(sizeof(int))];
        struct cmsghdr align;
    } ctrl;
    memset(&ctrl, 0, sizeof(ctrl));

    struct msghdr msg;
    memset(&msg, 0, sizeof(msg));
    msg.msg_iov        = &iov;
    msg.msg_iovlen     = 1;
    msg.msg_control    = ctrl.buf;
    msg.msg_controllen = sizeof(ctrl.buf);

    ssize_t n;
    do {
        n = recvmsg(sock, &msg, MSG_CMSG_CLOEXEC);
    } while (n < 0 && errno == EINTR);
    // 检查 MSG_CTRUNC：辅助控制缓冲区被截断（或触及 RLIMIT_NOFILE）时不可继续解包 fd
    if (n <= 0 || (msg.msg_flags & MSG_CTRUNC) != 0) return -1;

    for (struct cmsghdr *cmsg = CMSG_FIRSTHDR(&msg);
         cmsg != NULL;
         cmsg = CMSG_NXTHDR(&msg, cmsg)) {
        if (cmsg->cmsg_level == SOL_SOCKET &&
            cmsg->cmsg_type == SCM_RIGHTS &&
            cmsg->cmsg_len == CMSG_LEN(sizeof(int))) {
            int received_fd = -1;
            memcpy(&received_fd, CMSG_DATA(cmsg), sizeof(int));
            return received_fd;
        }
    }
    return -1;
}

static int run_server(void) {
    unlink(SOCK_PATH); // 清理上次可能遗留的套接字路径文件

    int lfd = socket(AF_UNIX, SOCK_STREAM | SOCK_CLOEXEC, 0);
    if (lfd < 0) {
        perror("socket");
        return EXIT_FAILURE;
    }

    struct sockaddr_un addr;
    memset(&addr, 0, sizeof(addr));
    addr.sun_family = AF_UNIX;
    strncpy(addr.sun_path, SOCK_PATH, sizeof(addr.sun_path) - 1);

    if (bind(lfd, (struct sockaddr *)&addr, sizeof(addr)) < 0) {
        perror("bind");
        close(lfd);
        return EXIT_FAILURE;
    }
    if (listen(lfd, 16) < 0) {
        perror("listen");
        close(lfd);
        unlink(SOCK_PATH);
        return EXIT_FAILURE;
    }

    printf("[server pid=%ld] listening on %s\n", (long)getpid(), SOCK_PATH);
    fflush(stdout);

    int cfd = accept4(lfd, NULL, NULL, SOCK_CLOEXEC);
    if (cfd < 0) {
        perror("accept4");
        close(lfd);
        unlink(SOCK_PATH);
        return EXIT_FAILURE;
    }

    // 通过内核 SO_PEERCRED 获取不可伪造的对端身份凭证
    struct ucred cred;
    socklen_t cred_len = sizeof(cred);
    if (getsockopt(cfd, SOL_SOCKET, SO_PEERCRED, &cred, &cred_len) == 0) {
        printf("[server] peer cred: pid=%ld uid=%u gid=%u\n",
               (long)cred.pid, (unsigned)cred.uid, (unsigned)cred.gid);
    }

    int rc = EXIT_SUCCESS;
    int passed_fd = recv_fd(cfd);
    if (passed_fd < 0) {
        fprintf(stderr, "[server] failed to receive fd\n");
        rc = EXIT_FAILURE;
    } else {
        printf("[server] received new local fd=%d, reading content:\n", passed_fd);
        char buf[512];
        for (;;) {
            ssize_t n = read(passed_fd, buf, sizeof(buf));
            if (n > 0) {
                fwrite(buf, 1, (size_t)n, stdout);
            } else if (n == 0) {
                break;
            } else if (errno == EINTR) {
                continue;
            } else {
                perror("read(passed_fd)");
                rc = EXIT_FAILURE;
                break;
            }
        }
        close(passed_fd);
    }

    close(cfd);
    close(lfd);
    unlink(SOCK_PATH);
    return rc;
}

static int run_client(const char *file_path) {
    int target_fd = open(file_path, O_RDONLY | O_CLOEXEC);
    if (target_fd < 0) {
        perror("open");
        return EXIT_FAILURE;
    }

    int sfd = socket(AF_UNIX, SOCK_STREAM | SOCK_CLOEXEC, 0);
    if (sfd < 0) {
        perror("socket");
        close(target_fd);
        return EXIT_FAILURE;
    }

    struct sockaddr_un addr;
    memset(&addr, 0, sizeof(addr));
    addr.sun_family = AF_UNIX;
    strncpy(addr.sun_path, SOCK_PATH, sizeof(addr.sun_path) - 1);

    if (connect(sfd, (struct sockaddr *)&addr, sizeof(addr)) < 0) {
        perror("connect");
        close(sfd);
        close(target_fd);
        return EXIT_FAILURE;
    }

    if (send_fd(sfd, target_fd) < 0) {
        perror("send_fd");
        close(sfd);
        close(target_fd);
        return EXIT_FAILURE;
    }

    printf("[client pid=%ld] passed fd=%d (%s) to server\n",
           (long)getpid(), target_fd, file_path);
    close(target_fd);
    close(sfd);
    return EXIT_SUCCESS;
}

int main(int argc, char *argv[]) {
    if (argc >= 2 && strcmp(argv[1], "server") == 0) {
        return run_server();
    }
    if (argc >= 3 && strcmp(argv[1], "client") == 0) {
        return run_client(argv[2]);
    }
    fprintf(stderr, "Usage:\n  %s server\n  %s client <file_path>\n", argv[0], argv[0]);
    return EXIT_FAILURE;
}
```

</details>

编译并验证运行（客户端传出的 `fd` 到了服务端会被内核重新分配一个本地空闲编号，实测通常从客户端的 `fd=3` 变成服务端的 `fd=5`）：

```bash
gcc -std=c11 -Wall -Wextra -O2 uds_passfd_demo.c -o uds_passfd_demo

# 终端 1：启动服务端等待接收 fd
./uds_passfd_demo server

# 终端 2：客户端打开文件并过户 fd 给服务端
echo "secret payload from sender fd!" > /tmp/sample.txt
./uds_passfd_demo client /tmp/sample.txt
```

> [!TIP]- 在 C++ 项目中使用 IPC 的两点实践建议
> 1. 用轻量 RAII 类封装 `mmap` 指针（析构调用 `munmap`）、`sem_t*`（析构调用 `sem_close`）与 `fd`（析构调用 `close`），避免异常或早退分支泄漏共享内存映射。
> 2. 往共享内存放结构体时，务必只存放**平凡可拷贝（trivially copyable）且不含进程私有指针的定长布局**（绝不能直接塞 `std::string`、`std::vector` 或裸指针）；做无锁单生产单消费队列时，使用 `std::atomic<uint32_t>`（确认 `is_always_lock_free`）并配 `memory_order_release` / `memory_order_acquire` 保证跨核可见性。

---

## 七、 现场排查命令与常见排坑备忘

### 1. 现场核查 IPC 资源速查表

| 排查目标 | 常用命令 | 说明 |
| :-- | :-- | :-- |
| **查看 POSIX 共享内存与命名信号量** | `ls -lh /dev/shm/` | 检查是否有进程异常退出遗留的大文件或 `sem.*` 占位 |
| **查看 System V IPC（共享内存 / 信号量 / 消息队列）** | `ipcs -a`（按类查 `-m` / `-s` / `-q`） | 发现泄漏的 System V 对象后用 `ipcrm -m <shmid>` 手动清理 |
| **查看监听与活跃中的 Unix Domain Socket** | `sudo ss -xanp`（只看监听用 `sudo ss -xlnp`） | 查看路径套接字、抽象命名空间 `@...`、队列积压与所属进程 |
| **追踪谁正占着共享内存或 UDS** | `sudo lsof /dev/shm`、`sudo lsof -U` | 定位哪个进程打开了某个 `/dev/shm` 文件或 `.sock` |
| **查看单进程的管道、eventfd 与 signalfd** | `ls -l /proc/<pid>/fd` | 直接看到 `pipe:[inode]`、`anon_inode:[eventfd]`、`anon_inode:[signalfd]` |
| **追踪进程真实发起的 IPC 系统调用** | `strace -f -yy -e trace=%ipc,%network,%desc ./app` | 核对 `openat("/dev/shm/...")`、`mmap`、`sendmsg`、`recvmsg` 等底层调用的参数与 `errno`（`shm_open` 在 glibc 下底层走 `openat`） |

关于 `/dev/shm` 空间差值排查、`lsof` 句柄与共享内存定位，以及 `ss` / `strace` 的完整过滤语法与实战组合，可配套查阅 Linux 命令专栏：

{{< article link="/posts/linux-cmd-df-du/" showSummary=true >}}

{{< article link="/posts/linux-cmd-lsof/" showSummary=true >}}

{{< article link="/posts/linux-cmd-ss/" showSummary=true >}}

{{< article link="/posts/linux-cmd-strace/" showSummary=true >}}

### 2. 高频排坑备忘

{{< accordion mode="collapse" separated="true" >}}
{{< accordionItem title="1. shm_open + mmap 之后一写入就崩溃（SIGBUS）" open="true" >}}
`shm_open(..., O_CREAT | O_RDWR, ...)` 创建出的共享内存对象初始长度是 **0 字节**。即使 `mmap()` 传了 4096 字节并成功返回指针，底层文件实际上没有任何物理页支撑；一旦解引用读写就会收到 `SIGBUS`（总线错误）。创建方必须在 `mmap()` 之前调用 `ftruncate(shm_fd, size)` 扩容。
{{< /accordionItem >}}
{{< accordionItem title="2. 进程被 kill -9 后，/dev/shm 文件和 .sock 路径残留导致重启失败" >}}
POSIX 共享内存、POSIX 命名信号量和路径型 Unix Domain Socket 都有**内核或文件系统级持久化生命周期**，进程崩溃后不会自动消失：
- 共享内存和信号量残留在 `/dev/shm/` 里会持续占用物理内存，甚至导致下次 `O_CREAT | O_EXCL` 报错；
- 路径型 `.sock` 残留会导致服务重启 `bind()` 报 `EADDRINUSE`。

工程上服务启动前应确认没有同实例存活（例如配合 `flock` 锁文件）后再安全 `unlink()` 清理旧路径，或在无权限隔离需求时采用 Linux 抽象命名空间套接字。
{{< /accordionItem >}}
{{< accordionItem title="3. 命名管道 mkfifo 在 open() 阶段直接卡死" >}}
在阻塞模式下，进程 A 调用 `open(fifo, O_RDONLY)` 会一直阻塞，直到进程 B 以 `O_WRONLY` 打开同一 FIFO（反之亦然）。如果单进程调试时先写 `open(O_RDONLY)` 再写 `open(O_WRONLY)`，会在第一行就永久死锁。解决方法是确认读写两端由独立进程分别打开，或在明确语义下使用 `O_NONBLOCK`（注意非阻塞模式下若无读端打开，只写打开会直接报 `ENXIO`）。
{{< /accordionItem >}}
{{< accordionItem title="4. 持锁进程异常崩溃导致跨进程永久死锁" >}}
POSIX 信号量与普通跨进程 `pthread_mutex_t` 都不支持崩溃自动释放：一旦持有者在临界区里收到 `SIGSEGV` 或 `SIGKILL`，其他进程会永远卡在等待队列上。对互斥场景，应把共享内存里的互斥锁设为 `PTHREAD_MUTEX_ROBUST`，下一抢锁方收到 `EOWNERDEAD` 后先检查修复共享状态，再调用 `pthread_mutex_consistent()` 恢复；或者改用进程退出时内核自动释放的文件锁（`flock` / `fcntl`）或带 `SEM_UNDO` 的 System V 信号量。
{{< /accordionItem >}}
{{< accordionItem title="5. 在传统信号处理函数里调用 printf / malloc 引发偶发死锁" >}}
`printf`、`malloc` 和 C++ `std::cout` 都持有内部互斥锁，并非异步信号安全（async-signal-safe）。当主程序刚好持有 `malloc` 锁时触发信号，信号回调里再次调 `malloc` 就会死锁。服务端更稳妥的做法是屏蔽目标信号，改用 `signalfd()` 在主事件循环里同步处理。
{{< /accordionItem >}}
{{< accordionItem title="6. AF_UNIX 的 SCM_RIGHTS 漏传普通数据或漏设 MSG_CMSG_CLOEXEC" >}}
在 `AF_UNIX` 的 `SOCK_STREAM` 套接字上使用 `sendmsg()` 传递 `SCM_RIGHTS` 时，Linux 要求 `msg_iov` 至少携带 **1 字节**普通数据，不能只发纯控制消息（`SOCK_DGRAM` 在 Linux 上虽不强制，但为了可移植性也建议附带 1 字节）；接收端调用 `recvmsg()` 时务必带上 **`MSG_CMSG_CLOEXEC`** 标志，让内核为新接收的 `fd` 原子设置 `FD_CLOEXEC`，并检查 `msg.msg_flags & MSG_CTRUNC` 确认辅助控制消息未被截断。
{{< /accordionItem >}}
{{< /accordion >}}

[^1]: POSIX.1-2008 明确规定在多线程进程中调用 `sigprocmask()` 属于未指定行为，统一使用 `pthread_sigmask()` 在单线程与多线程环境下均行为明确。
