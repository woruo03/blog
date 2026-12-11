---
title: "Linux fcntl 系统调用专题"
date: 2026-12-07
lastmod: 2026-12-10
description: "整理 Linux fcntl 系统调用的 6 大命令族与内核作用层级，涵盖 F_DUPFD_CLOEXEC、F_GETFD/F_SETFD 与 F_GETFL/F_SETFL 静默忽略坑点、POSIX 记录锁与 Linux OFD 锁（F_OFD_SETLK）及 flock 横向对比、F_SETPIPE_SZ 管道扩容与 memfd F_ADD_SEALS 密封防篡改，附可编译运行的 POSIX C11 示例与排查速查。"
summary: "Linux 笔记专栏第四篇：按内核作用层级拆解 fcntl 的 6 大命令族，梳理 F_SETFD 与 F_SETFL 的易错边界、POSIX 记录锁的 close 误释放陷阱与 Linux OFD 锁解法，以及管道容量与 memfd 密封机制。"
tags: ["Linux", "fcntl", "文件锁", "系统调用", "系统编程"]
categories: ["学习笔记"]
series: ["linux-notes"]
series_order: 4
slug: "linux-fcntl"
draft: false
showTableOfContents: true
showZenMode: true
---

本文是「Linux 笔记」专栏的第四篇，整理 Linux 下最常用来操作已打开文件描述符的通用系统调用 **`fcntl(2)`**（File Control）：先按内核作用层级理清它的 6 大命令族，再拆解最容易写错的 `F_SETFD` / `F_SETFL` 边界、传统 POSIX 记录锁与 Linux OFD 锁的差异，以及调整管道容量（`F_SETPIPE_SZ`）和共享内存密封（`F_ADD_SEALS`）两个高频 Linux 扩展，文末附可直接编译运行的 POSIX C11 示例与排查命令。

{{< badge >}}POSIX.1-2008{{< /badge >}} {{< badge >}}Linux 3.15+ / 3.17+{{< /badge >}}

---

## 一、 `fcntl` 定位与 6 大命令族总览

`fcntl` 声明在 `<fcntl.h>` 中，是一个按第二个参数 `op`（旧手册称 `cmd`）分发到不同内核路径的可变参数系统调用：

```c
#include <fcntl.h>

int fcntl(int fd, int op, ... /* arg */);
```

很多资料只提了用它改 `O_NONBLOCK`，其实在现代 Linux 上，它的常用命令按**内核作用层级**可以分为 6 类（历史上用于异步信号驱动 I/O 的 `F_SETOWN` / `F_SETSIG` 在现代服务端基本已被 `epoll` 替代，了解即可）：

| 命令族 | 代表操作码 | 作用层级 | 归属 | 典型用途 |
| :-- | :-- | :--: | :--: | :-- |
| **1. 复制描述符** | `F_DUPFD`、`F_DUPFD_CLOEXEC` | `files_struct` | POSIX | 分配不小于 `min_fd` 的最小空闲 fd，并原子设 `FD_CLOEXEC` |
| **2. FD 描述符标志** | `F_GETFD`、`F_SETFD` | `files_struct`（私有） | POSIX | 读取/设置该 fd 槽位私有的 `FD_CLOEXEC` |
| **3. 文件状态标志** | `F_GETFL`、`F_SETFL` | `struct file`（共享） | POSIX | 读取访问模式，修改 `O_NONBLOCK` / `O_APPEND` 等 5 个状态位 |
| **4. 劝告式文件锁** | `F_SETLK` / `F_SETLKW` / `F_GETLK`；`F_OFD_SETLK` / `F_OFD_SETLKW` / `F_OFD_GETLK` | `inode`（进程级）或 `struct file`（OFD 级） | POSIX / Linux 3.15+ | 跨进程或多线程字节范围读写互斥锁 |
| **5. 管道容量调整** | `F_GETPIPE_SZ`、`F_SETPIPE_SZ` | 管道缓冲区 | Linux 2.6.35+ | 查看或调大管道环形缓冲区（默认 64 KB） |
| **6. 文件密封（Sealing）** | `F_ADD_SEALS`、`F_GET_SEALS` | `inode`（`memfd`） | Linux 3.17+ | 锁定 `memfd` 禁止缩容/扩容/写入，防止跨进程 `mmap` 触发 `SIGBUS` |

把这 6 类操作落到 Linux 的三层内核对象上，就能一眼分清哪些改动只影响当前 `fd`、哪些会波及 `dup`/`fork` 共享方、哪些直接作用在底层对象上：

<figure class="not-prose my-6">
<svg class="w-full h-auto" viewBox="0 0 820 356" role="img" aria-label="Linux fcntl 六大命令族分别作用于进程 files_struct、打开文件描述 struct file 与底层 inode 三个内核层级的映射关系图" xmlns="http://www.w3.org/2000/svg">
  <style>
    .fc1 { font-family: ui-sans-serif, system-ui, -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, "Noto Sans SC", sans-serif; }
    .fc1 .t-title { font-size: 15px; font-weight: 700; fill: rgb(var(--color-neutral-800)); }
    .fc1 .t-head  { font-size: 13.5px; font-weight: 700; fill: rgb(var(--color-neutral-800)); }
    .fc1 .t-lbl   { font-size: 12.5px; font-weight: 600; fill: rgb(var(--color-neutral-800)); }
    .fc1 .t-sub   { font-size: 12px; fill: rgb(var(--color-neutral-500)); }
    .fc1 .t-code  { font-size: 12px; font-weight: 600; font-family: ui-monospace, SFMono-Regular, Menlo, Consolas, "Noto Sans SC", sans-serif; fill: rgb(var(--color-neutral-800)); }
    .fc1 .t-b     { font-size: 12px; font-weight: 600; fill: #2563eb; }
    .fc1 .t-a     { font-size: 12px; font-weight: 600; fill: #d97706; }
    .fc1 .t-g     { font-size: 12px; font-weight: 600; fill: #059669; }
    .fc1 .c-panel  { fill: rgba(var(--color-neutral-200), 0.25); stroke: rgb(var(--color-neutral-300)); stroke-width: 1.2; }
    .fc1 .c-blue   { fill: rgba(59, 130, 246, 0.14); stroke: #2563eb; stroke-width: 1.5; }
    .fc1 .c-green  { fill: rgba(16, 185, 129, 0.14); stroke: #059669; stroke-width: 1.5; }
    .fc1 .c-violet { fill: rgba(139, 92, 246, 0.14); stroke: #7c3aed; stroke-width: 1.5; }
    .fc1 .c-amber  { fill: rgba(245, 158, 11, 0.16); stroke: #d97706; stroke-width: 1.5; }
    .fc1 .line-b   { stroke: #2563eb; stroke-width: 1.8; fill: none; }
    .fc1 .line-a   { stroke: #d97706; stroke-width: 1.8; fill: none; }
    .fc1 .line-g   { stroke: #059669; stroke-width: 1.8; fill: none; }
    html.dark .fc1 .t-title { fill: rgb(var(--color-neutral-100)); }
    html.dark .fc1 .t-head  { fill: rgb(var(--color-neutral-100)); }
    html.dark .fc1 .t-lbl   { fill: rgb(var(--color-neutral-100)); }
    html.dark .fc1 .t-sub   { fill: rgb(var(--color-neutral-400)); }
    html.dark .fc1 .t-code  { fill: rgb(var(--color-neutral-100)); }
    html.dark .fc1 .t-b     { fill: #60a5fa; }
    html.dark .fc1 .t-a     { fill: #fbbf24; }
    html.dark .fc1 .t-g     { fill: #34d399; }
    html.dark .fc1 .c-panel  { fill: rgba(var(--color-neutral-800), 0.35); stroke: rgb(var(--color-neutral-700)); }
    html.dark .fc1 .c-blue   { fill: rgba(59, 130, 246, 0.22); stroke: #60a5fa; }
    html.dark .fc1 .c-green  { fill: rgba(16, 185, 129, 0.22); stroke: #34d399; }
    html.dark .fc1 .c-violet { fill: rgba(139, 92, 246, 0.24); stroke: #a78bfa; }
    html.dark .fc1 .c-amber  { fill: rgba(245, 158, 11, 0.22); stroke: #fbbf24; }
    html.dark .fc1 .line-b   { stroke: #60a5fa; }
    html.dark .fc1 .line-a   { stroke: #fbbf24; }
    html.dark .fc1 .line-g   { stroke: #34d399; }
  </style>
  <defs>
    <marker id="fc1-arr-b" viewBox="0 0 10 10" refX="8" refY="5" markerWidth="6" markerHeight="6" orient="auto"><path d="M1,1 L9,5 L1,9 z" fill="#3b82f6"/></marker>
    <marker id="fc1-arr-a" viewBox="0 0 10 10" refX="8" refY="5" markerWidth="6" markerHeight="6" orient="auto"><path d="M1,1 L9,5 L1,9 z" fill="#f59e0b"/></marker>
    <marker id="fc1-arr-g" viewBox="0 0 10 10" refX="8" refY="5" markerWidth="6" markerHeight="6" orient="auto"><path d="M1,1 L9,5 L1,9 z" fill="#10b981"/></marker>
  </defs>
  <g class="fc1">
    <text x="410" y="25" text-anchor="middle" class="t-title">fcntl(fd, op, arg) 命令分发：按内核对象分层</text>
    <rect x="16" y="136" width="166" height="96" rx="10" class="c-violet"/>
    <text x="99" y="168" text-anchor="middle" class="t-head">用户态入口</text>
    <text x="99" y="192" text-anchor="middle" class="t-code">fcntl(fd, op, ...)</text>
    <text x="99" y="214" text-anchor="middle" class="t-sub">按 op 分发到目标层</text>
    <rect x="236" y="44" width="568" height="86" rx="10" class="c-panel"/>
    <rect x="250" y="56" width="184" height="62" rx="8" class="c-blue"/>
    <text x="342" y="81" text-anchor="middle" class="t-lbl">进程 FD 表（私有）</text>
    <text x="342" y="102" text-anchor="middle" class="t-code">files_struct</text>
    <text x="454" y="76" class="t-code">F_DUPFD / F_DUPFD_CLOEXEC</text>
    <text x="454" y="96" class="t-code">F_GETFD / F_SETFD (FD_CLOEXEC)</text>
    <text x="454" y="115" class="t-b">仅影响当前 fd 槽位，不影响 dup / fork 对端</text>
    <rect x="236" y="142" width="568" height="94" rx="10" class="c-panel"/>
    <rect x="250" y="156" width="184" height="66" rx="8" class="c-amber"/>
    <text x="342" y="182" text-anchor="middle" class="t-lbl">打开文件描述（共享）</text>
    <text x="342" y="203" text-anchor="middle" class="t-code">struct file</text>
    <text x="454" y="174" class="t-lbl">F_GETFL / F_SETFL（仅 5 个可改位）</text>
    <text x="454" y="195" class="t-code">F_OFD_SETLK / F_OFD_SETLKW / F_OFD_GETLK</text>
    <text x="454" y="218" class="t-a">跨 dup / fork 共享状态；OFD 锁随 struct file 释放</text>
    <rect x="236" y="248" width="568" height="94" rx="10" class="c-panel"/>
    <rect x="250" y="262" width="184" height="66" rx="8" class="c-green"/>
    <text x="342" y="288" text-anchor="middle" class="t-lbl">底层对象层</text>
    <text x="342" y="309" text-anchor="middle" class="t-code">inode / pipe_inode_info</text>
    <text x="454" y="279" class="t-lbl">F_SETLK / F_SETLKW（POSIX 进程级记录锁）</text>
    <text x="454" y="300" class="t-lbl">F_GETPIPE_SZ / F_SETPIPE_SZ（管道容量）</text>
    <text x="454" y="321" class="t-g">F_ADD_SEALS / F_GET_SEALS（memfd 不可逆密封）</text>
    <path d="M182,162 C206,162 208,87 232,87" class="line-b" marker-end="url(#fc1-arr-b)"/>
    <line x1="182" y1="188" x2="232" y2="188" class="line-a" marker-end="url(#fc1-arr-a)"/>
    <path d="M182,212 C206,212 208,295 232,295" class="line-g" marker-end="url(#fc1-arr-g)"/>
  </g>
</svg>
</figure>

---

## 二、 描述符复制与两类标志的易错边界

### 1. `F_DUPFD_CLOEXEC` 与 `dup` / `dup2` / `dup3` 分工

`fcntl(fd, F_DUPFD, min_fd)` 会寻找一个**不小于 `min_fd` 的最小空闲编号**作为副本，并指向同一份 `struct file`。在多线程程序里，应优先使用 **`F_DUPFD_CLOEXEC`**（Linux 2.6.24+），由内核原子设好新 `fd` 的 `FD_CLOEXEC`：

| 接口 | 目标编号选择 | 是否原子设置 `FD_CLOEXEC` | 典型场景 |
| :-- | :-- | :--: | :-- |
| `dup(oldfd)` | 全局最小空闲 fd | 否 | 简单单线程脚本或快速测试 |
| `dup2(oldfd, newfd)` | 强制指定为 `newfd`（先静默关旧 `newfd`） | 否 | 重定向标准流 `0/1/2` |
| `dup3(oldfd, newfd, O_CLOEXEC)` | 强制指定为 `newfd`（`oldfd == newfd` 报 `EINVAL`） | 是 | 需 `#define _GNU_SOURCE`；多线程程序里安全重定向指定编号 |
| `fcntl(oldfd, F_DUPFD_CLOEXEC, min_fd)` | `>= min_fd` 的最小空闲 fd | 是 | 避开 `0/1/2` 保留低号，或把监听句柄搬到高位保留区 |

### 2. `F_GETFD`/`F_SETFD` 与 `F_GETFL`/`F_SETFL` 易混边界

这是日常用 `fcntl` 最容易踩空的一组接口：

- **`F_GETFD` / `F_SETFD`**：只操作当前 `fd` 槽位私有的描述符标志，唯一有效标志是 **`FD_CLOEXEC`**（值为 `1`）。
- **`F_GETFL` / `F_SETFL`**：操作共享 `struct file` 上的文件状态标志。读取时可通过 `flags & O_ACCMODE` 取出打开模式（`O_RDONLY`、`O_WRONLY` 或 `O_RDWR`）；**写入时，Linux 内核仅允许修改以下 5 个标志位**：
  - `O_NONBLOCK`（非阻塞模式，详见专栏第三篇 [Linux 文件描述符与非阻塞 I/O 专题](/posts/linux-fd-nonblocking/)）
  - `O_APPEND`（原子追加写）
  - `O_ASYNC`（信号驱动 I/O）
  - `O_DIRECT`（绕过页缓存直接 I/O）
  - `O_NOATIME`（读文件不更新 `atime`，需文件属主或 `CAP_FOWNER`）

> [!WARNING]
> **`F_SETFL` 对不支持的标志会“静默忽略”且返回 `0`：**
> 根据 `man 2 fcntl`，传入 `F_SETFL` 的访问模式（`O_RDONLY` / `O_WRONLY` / `O_RDWR`）、创建标志（`O_CREAT` / `O_EXCL` / `O_TRUNC`）以及 **`O_CLOEXEC`** 都会被内核直接忽略，**调用照样返回 `0`（成功）**。误把 `fcntl(fd, F_SETFL, flags | O_CLOEXEC)` 当成设 close-on-exec，编译不报错、运行不报错，但 `FD_CLOEXEC` 根本没生效。正确做法永远是 `fcntl(fd, F_SETFD, FD_CLOEXEC)`。

---

## 三、 文件锁深水区：POSIX 记录锁、Linux OFD 锁与 `flock`

Linux 上有三种常见的文件锁，它们默认都是**劝告锁（Advisory Lock）**：内核只负责在同样调用加锁接口的进程之间做冲突仲裁，并不拦住不守规矩的进程直接 `write()` 写文件。工程上踩坑最多的，是把传统 POSIX 记录锁当成普通互斥锁来用。

### 1. 传统 POSIX 记录锁（`F_SETLK` / `F_SETLKW` / `F_GETLK`）的两个大坑

POSIX 记录锁通过 `struct flock` 指定文件内的字节区间（`l_len = 0` 表示从 `l_start` 一直锁到文件尾），`F_SETLK` 非阻塞尝试加锁（冲突报 `EACCES` 或 `EAGAIN`），`F_SETLKW` 阻塞等待，`F_GETLK` 探测是谁占着锁。

但 POSIX 当年把这种锁的归属定义成了 **“(进程 PID, inode)”** 而不是 `struct file`，留下两个著名陷阱：

1. **同进程任意 `close()` 直接释放整把锁**：进程通过 `fd1` 锁住了 `/var/lib/app/state.db`；随后同进程里的某个公共库函数为了读配置，又 `open()` 了同一个文件拿到 `fd2`，读完随手 `close(fd2)`——内核一看“该进程关闭了指向此 `inode` 的一个 `fd`”，**立刻把 `fd1` 持有的锁全部释放掉**，而且 `fd1` 这边毫不知情。
2. **同进程多线程不互斥、`fork()` 后子进程不继承**：同一进程内的两个线程分别 `open()` 同一个文件并调 `F_SETLK`，因为 PID 相同，内核认为是“同一个人改自己的锁”，第二个线程不仅不会阻塞，还会直接覆盖第一个线程的锁范围。

### 2. Linux 3.15+ 的正确解法：OFD 锁（`F_OFD_SETLK` / `F_OFD_SETLKW`）

为了解决上述设计缺陷，Linux 3.15 引入了 **Open File Description Locks（OFD 锁）**，命令名把 `F_` 换成 `F_OFD_`（`F_OFD_SETLK`、`F_OFD_SETLKW`、`F_OFD_GETLK`，glibc 下需定义 `#define _GNU_SOURCE`）：

- 锁绑定到 **`struct file`（打开文件描述）** 而非进程 PID；
- 每次独立 `open()` 产生各自独立的 `struct file`，所以同进程多线程各自 `open()` 可以正常互斥，关闭 `fd2` **绝不会**释放 `fd1` 的锁；
- 经 `dup()` 或 `fork()` 继承共享同一 `struct file` 的 `fd` 共享同一把锁，只有指向该 `struct file` 的**最后一个 `fd` 关闭**时内核才自动释放；
- **必踩注意项**：调用 `F_OFD_*` 时，`struct flock` 里的 **`fl.l_pid` 必须显式清零（`= 0`）**，否则内核直接返回 `EINVAL`。

<figure class="not-prose my-6">
<svg class="w-full h-auto" viewBox="0 0 820 356" role="img" aria-label="POSIX 记录锁在同进程关闭另一 fd 时意外释放全进程锁与 Linux OFD 锁按 struct file 独立隔离的机制对比图" xmlns="http://www.w3.org/2000/svg">
  <style>
    .fc2 { font-family: ui-sans-serif, system-ui, -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, "Noto Sans SC", sans-serif; }
    .fc2 .t-title { font-size: 15px; font-weight: 700; fill: rgb(var(--color-neutral-800)); }
    .fc2 .t-head  { font-size: 13.5px; font-weight: 700; fill: rgb(var(--color-neutral-800)); }
    .fc2 .t-lbl   { font-size: 12.5px; font-weight: 600; fill: rgb(var(--color-neutral-800)); }
    .fc2 .t-sub   { font-size: 12px; fill: rgb(var(--color-neutral-500)); }
    .fc2 .t-code  { font-size: 12px; font-weight: 600; font-family: ui-monospace, SFMono-Regular, Menlo, Consolas, "Noto Sans SC", sans-serif; fill: rgb(var(--color-neutral-800)); }
    .fc2 .t-r     { font-size: 12px; font-weight: 600; fill: #dc2626; }
    .fc2 .t-g     { font-size: 12px; font-weight: 600; fill: #059669; }
    .fc2 .c-panel  { fill: rgba(var(--color-neutral-200), 0.25); stroke: rgb(var(--color-neutral-300)); stroke-width: 1.2; }
    .fc2 .c-blue   { fill: rgba(59, 130, 246, 0.14); stroke: #2563eb; stroke-width: 1.5; }
    .fc2 .c-green  { fill: rgba(16, 185, 129, 0.14); stroke: #059669; stroke-width: 1.5; }
    .fc2 .c-red    { fill: rgba(239, 68, 68, 0.13);  stroke: #dc2626; stroke-width: 1.5; }
    .fc2 .c-amber  { fill: rgba(245, 158, 11, 0.16); stroke: #d97706; stroke-width: 1.5; }
    .fc2 .line-r   { stroke: #dc2626; stroke-width: 1.8; fill: none; }
    .fc2 .line-g   { stroke: #059669; stroke-width: 1.8; fill: none; }
    .fc2 .line-b   { stroke: #2563eb; stroke-width: 1.8; fill: none; }
    html.dark .fc2 .t-title { fill: rgb(var(--color-neutral-100)); }
    html.dark .fc2 .t-head  { fill: rgb(var(--color-neutral-100)); }
    html.dark .fc2 .t-lbl   { fill: rgb(var(--color-neutral-100)); }
    html.dark .fc2 .t-sub   { fill: rgb(var(--color-neutral-400)); }
    html.dark .fc2 .t-code  { fill: rgb(var(--color-neutral-100)); }
    html.dark .fc2 .t-r     { fill: #f87171; }
    html.dark .fc2 .t-g     { fill: #34d399; }
    html.dark .fc2 .c-panel  { fill: rgba(var(--color-neutral-800), 0.35); stroke: rgb(var(--color-neutral-700)); }
    html.dark .fc2 .c-blue   { fill: rgba(59, 130, 246, 0.22); stroke: #60a5fa; }
    html.dark .fc2 .c-green  { fill: rgba(16, 185, 129, 0.22); stroke: #34d399; }
    html.dark .fc2 .c-red    { fill: rgba(239, 68, 68, 0.22);  stroke: #f87171; }
    html.dark .fc2 .c-amber  { fill: rgba(245, 158, 11, 0.22); stroke: #fbbf24; }
    html.dark .fc2 .line-r   { stroke: #f87171; }
    html.dark .fc2 .line-g   { stroke: #34d399; }
    html.dark .fc2 .line-b   { stroke: #60a5fa; }
  </style>
  <defs>
    <marker id="fc2-arr-r" viewBox="0 0 10 10" refX="8" refY="5" markerWidth="6" markerHeight="6" orient="auto"><path d="M1,1 L9,5 L1,9 z" fill="#ef4444"/></marker>
    <marker id="fc2-arr-g" viewBox="0 0 10 10" refX="8" refY="5" markerWidth="6" markerHeight="6" orient="auto"><path d="M1,1 L9,5 L1,9 z" fill="#10b981"/></marker>
    <marker id="fc2-arr-b" viewBox="0 0 10 10" refX="8" refY="5" markerWidth="6" markerHeight="6" orient="auto"><path d="M1,1 L9,5 L1,9 z" fill="#3b82f6"/></marker>
  </defs>
  <g class="fc2">
    <text x="410" y="25" text-anchor="middle" class="t-title">POSIX 记录锁（F_SETLK）误释放陷阱 vs Linux OFD 锁（F_OFD_SETLK）</text>
    <rect x="16" y="42" width="788" height="146" rx="10" class="c-panel"/>
    <text x="34" y="65" class="t-head">传统 POSIX 记录锁（F_SETLK）：锁挂在（PID, inode）上</text>
    <rect x="32" y="78" width="212" height="54" rx="8" class="c-blue"/>
    <text x="138" y="100" text-anchor="middle" class="t-code">fd1 = open("a.db")</text>
    <text x="138" y="120" text-anchor="middle" class="t-sub">F_SETLK 持有写锁</text>
    <line x1="244" y1="105" x2="294" y2="105" class="line-b" marker-end="url(#fc2-arr-b)"/>
    <rect x="298" y="78" width="218" height="54" rx="8" class="c-amber"/>
    <text x="407" y="100" text-anchor="middle" class="t-lbl">库函数 open("a.db") → fd2</text>
    <text x="407" y="120" text-anchor="middle" class="t-sub">读完后执行 close(fd2)</text>
    <line x1="516" y1="105" x2="566" y2="105" class="line-r" marker-end="url(#fc2-arr-r)"/>
    <rect x="570" y="78" width="218" height="54" rx="8" class="c-red"/>
    <text x="679" y="100" text-anchor="middle" class="t-r">fd1 的锁被一并释放！</text>
    <text x="679" y="120" text-anchor="middle" class="t-sub">内核清除该 PID 在 inode 的锁</text>
    <text x="410" y="168" text-anchor="middle" class="t-sub">隐患：同进程多线程各自 open() 也不互斥，后加锁会直接覆盖前锁，且 fork() 子进程不继承</text>
    <rect x="16" y="200" width="788" height="146" rx="10" class="c-panel"/>
    <text x="34" y="223" class="t-head">Linux OFD 锁（F_OFD_SETLK）：锁绑定到独立 struct file</text>
    <rect x="32" y="236" width="212" height="54" rx="8" class="c-green"/>
    <text x="138" y="258" text-anchor="middle" class="t-code">fd1 → struct file #1</text>
    <text x="138" y="278" text-anchor="middle" class="t-sub">F_OFD_SETLK 持有写锁</text>
    <line x1="244" y1="263" x2="294" y2="263" class="line-g" marker-end="url(#fc2-arr-g)"/>
    <rect x="298" y="236" width="218" height="54" rx="8" class="c-blue"/>
    <text x="407" y="258" text-anchor="middle" class="t-code">fd2 → struct file #2</text>
    <text x="407" y="278" text-anchor="middle" class="t-sub">读完后执行 close(fd2)</text>
    <line x1="516" y1="263" x2="566" y2="263" class="line-g" marker-end="url(#fc2-arr-g)"/>
    <rect x="570" y="236" width="218" height="54" rx="8" class="c-green"/>
    <text x="679" y="258" text-anchor="middle" class="t-g">fd1 的锁完全不受影响</text>
    <text x="679" y="278" text-anchor="middle" class="t-sub">仅 file #1 彻底关闭才解锁</text>
    <text x="410" y="326" text-anchor="middle" class="t-sub">优势：保留字节范围锁能力，多线程各自 open() 可正常互斥，调用时务必设置 fl.l_pid = 0</text>
  </g>
</svg>
</figure>

### 3. 三种 Linux 文件锁横向对比

| 对比维度 | POSIX 记录锁（`F_SETLK`） | Linux OFD 锁（`F_OFD_SETLK`） | BSD 文件锁（`flock(2)`） |
| :-- | :-- | :-- | :-- |
| **锁定粒度** | 任意字节范围 | 任意字节范围 | 仅限整个文件 |
| **归属对象** | `(进程 PID, inode)` | `struct file`（打开文件描述） | `struct file`（打开文件描述） |
| **同进程 `close(fd2)` 误释锁** | **会误释**（重大陷阱） | 不会 | 不会 |
| **同进程多线程各自 `open()` 互斥** | 不互斥（会覆盖） | 支持互斥 | 支持互斥 |
| **`fork()` 子进程继承** | 不继承 | 共享同一 `struct file` 锁 | 共享同一 `struct file` 锁 |
| **跨进程崩溃自动释放** | 是（内核兜底） | 是（内核兜底） | 是（内核兜底） |
| **选型建议** | 仅兼容老旧非 Linux POSIX 环境时用 | **Linux 上需要字节范围锁时首选** | **整文件单实例锁（如 PID / `.sock` 锁文件）最简洁** |

{{< mermaid >}}
flowchart TB
    Start(["需要 Linux 劝告式文件锁"]) --> Gran{"只需锁整个文件<br/>（如 PID / 单实例锁）？"}
    Gran -->|是| Flock["flock(fd, LOCK_EX | LOCK_NB)<br/>按 struct file 绑定 · 接口最简洁"]
    Gran -->|否：需要字节范围锁| Platform{"运行环境仅为 Linux 3.15+？"}
    Platform -->|是| Ofd["F_OFD_SETLK / F_OFD_SETLKW<br/>避开 close 误释锁 · 务必设 l_pid = 0"]
    Platform -->|否：需跨 POSIX / 老内核| Posix["F_SETLK / F_SETLKW<br/>严格隔离 open/close · 避免多线程混用"]

    classDef hw stroke:#f59e0b,stroke-width:2px
    classDef idx stroke:#2563eb,stroke-width:2px
    classDef ok stroke:#10b981,stroke-width:2px
    class Start,Gran,Platform hw
    class Posix idx
    class Flock,Ofd ok
{{< /mermaid >}}

> [!NOTE]- 生产环境两个必知边界：OFD 死锁检测与 `flock` 互不排斥[^1]
> 1. **`F_OFD_SETLKW` 不做内核级死锁检测**：与传统 `F_SETLKW` 会检测环路并返回 `EDEADLK` 不同，内核对 `F_OFD_SETLKW` 不执行死锁检测。多文件或分段加锁时，应用层必须统一加锁顺序，或改用非阻塞 `F_OFD_SETLK` 配合超时重试。
> 2. **`flock(2)` 与 `fcntl` 锁在 Linux 上彼此独立**：进程 A 用 `flock()` 锁住文件时，进程 B 用 `F_SETLK` 或 `F_OFD_SETLK` 加锁**不会发生冲突**。多个进程协同访问同一文件时，必须统一约定同一种锁机制。

---

## 四、 Linux 特色扩展：`F_SETPIPE_SZ` 与 `memfd` 密封

除了标志与文件锁，`fcntl` 还有两个在高性能 Linux 系统编程里很实用的扩展：

### 1. 动态调整管道缓冲区容量（`F_GETPIPE_SZ` / `F_SETPIPE_SZ`）

Linux 管道默认容量为 16 个内存页（4 KB 页系统下共 **64 KB**）。如果父子进程间有突发数据流希望减少写阻塞，可以用 `fcntl(pfd[1], F_SETPIPE_SZ, bytes)` 扩容：

- 内核会自动把请求大小向上取整到 2 的幂次页数，并返回实际分配的字节数；
- 普通用户可调整的上限受 `/proc/sys/fs/pipe-max-size` 限制（常见默认 1 MB），超过该值且没有 `CAP_SYS_RESOURCE` 会返回 **`EPERM`**；
- 如果尝试把容量缩得比管道当前尚未读走的字节数还小，会返回 **`EBUSY`**。

### 2. 防止共享内存被缩容篡改：`F_ADD_SEALS` / `F_GET_SEALS`

跨进程共享内存有一个隐蔽的安全隐患：进程 A 通过 `memfd_create()` 创建内存文件并借 `AF_UNIX` `SCM_RIGHTS` 过户给进程 B，如果进程 B `mmap()` 之后，恶意的进程 A 偷偷调用 `ftruncate(mfd, 0)` 把文件截断，进程 B 一访问映射地址就会当场收到 **`SIGBUS`** 崩溃。

Linux 3.17 引入的文件密封机制用于防范这类截断与篡改（要求创建时传入 **`MFD_ALLOW_SEALING`**）：

- **`F_SEAL_SHRINK`**：禁止缩小文件尺寸（防止对方截断引发 `SIGBUS`）；
- **`F_SEAL_GROW`**：禁止扩大文件尺寸；
- **`F_SEAL_WRITE`**：禁止继续修改内容（已有可写映射存在时会先拒绝，确保内容真正冻结）；
- **`F_SEAL_SEAL`**：封死“加密封”权限本身，此后任何人都不能再添加新密封。

跨进程传递只读共享数据时的标准四步流程如下：

{{< steps >}}
{{< step number="1" title="创建允许密封的内存文件 memfd_create()" >}}
发送方调用 `memfd_create("name", MFD_CLOEXEC | MFD_ALLOW_SEALING)` 创建匿名内存文件，并 `ftruncate()` 设定容量。
{{< /step >}}
{{< step number="2" title="写入数据并解除可写映射" >}}
发送方完成写入；若使用过 `MAP_SHARED` 可写映射，先调用 `munmap()` 释放所有可写映射，否则后续加 `F_SEAL_WRITE` 会报 `EBUSY`。
{{< /step >}}
{{< step number="3" title="一次性施加不可逆密封 F_ADD_SEALS" >}}
通过 `fcntl(mfd, F_ADD_SEALS, F_SEAL_SHRINK | F_SEAL_GROW | F_SEAL_WRITE | F_SEAL_SEAL)` 冻结尺寸、内容及密封位本身。
{{< /step >}}
{{< step number="4" title="过户给对端并先校验 F_GET_SEALS 再 mmap" >}}
经 `AF_UNIX` `SCM_RIGHTS` 把 `mfd` 传给接收方；接收方先调 `fcntl(fd, F_GET_SEALS)` 确认目标密封位齐全后再 `mmap(..., PROT_READ, ...)`，无需担心对端截断触发 `SIGBUS`。
{{< /step >}}
{{< /steps >}}

**密封一旦加上就不可撤销**，接收端只需在 `mmap()` 之前调一次 `fcntl(fd, F_GET_SEALS)` 检查所需密封位是否齐全，就能放心映射共享数据。关于 `memfd_create`、`shm_open` 与 `SCM_RIGHTS` 过户 `fd` 的完整协作流程，见专栏第二篇：

{{< article link="/posts/linux-ipc/" showSummary=true >}}

{{< tabs >}}
{{< tab label="F_OFD_SETLK 字节锁骨架" >}}
```c
#define _GNU_SOURCE
#include <fcntl.h>
#include <string.h>

int ofd_try_wrlock_all(int fd) {
    struct flock fl;
    memset(&fl, 0, sizeof(fl));
    fl.l_type   = F_WRLCK;  // 独占写锁（解锁时改为 F_UNLCK）
    fl.l_whence = SEEK_SET;
    fl.l_start  = 0;
    fl.l_len    = 0;        // 0 表示锁定从 l_start 到 EOF
    fl.l_pid    = 0;        // OFD 锁必须将 l_pid 置 0，否则报 EINVAL
    return fcntl(fd, F_OFD_SETLK, &fl);
}
```
{{< /tab >}}
{{< tab label="F_SETPIPE_SZ 与 F_DUPFD_CLOEXEC" >}}
```c
#define _GNU_SOURCE
#include <fcntl.h>

// 1. 复制到 >= 10 的最小空闲 fd，并原子设 FD_CLOEXEC
int dup_fd = fcntl(src_fd, F_DUPFD_CLOEXEC, 10);

// 2. 把管道缓冲区尝试扩到 256 KB（返回实际分配字节数，失败返回 -1）
int actual_sz = fcntl(pipe_fd, F_SETPIPE_SZ, 256 * 1024);
```
{{< /tab >}}
{{< /tabs >}}

---

## 五、 完整可编译运行的 POSIX C11 示例

下面的单文件示例 `fcntl_demo.c` 实机演示四项核心特性：
1. `F_DUPFD_CLOEXEC` 复制到 `>= 10` 的安全编号，并现场验证 `F_SETFL` 静默忽略 `O_CLOEXEC` 与 `F_SETFD(FD_CLOEXEC)` 真正生效的差别；
2. 用 `F_OFD_SETLK` 验证：同进程内对同一文件再次 `open()` 后 `close(fd2)` **不会**释放 `fd1` 的 OFD 锁，同时 `fork()` 出子进程独立 `open()` 验证非阻塞加锁冲突返回 `EAGAIN`、父进程解锁后独立 `open()` 抢锁成功；
3. 用 `F_GETPIPE_SZ` / `F_SETPIPE_SZ` 实测管道扩容；
4. 用 `memfd_create(..., MFD_ALLOW_SEALING)` + `F_ADD_SEALS` 锁定尺寸与写权限，验证后续非法 `ftruncate()` 被内核直接拦截并返回 `EPERM`。

<details>
<summary>点击展开完整源码：fcntl_demo.c（标志边界 + OFD 锁跨进程互斥 + 管道扩容 + memfd 密封）</summary>

```c
#define _GNU_SOURCE
#include <errno.h>
#include <fcntl.h>
#include <stdio.h>
#include <stdlib.h>
#include <string.h>
#include <sys/mman.h>
#include <sys/wait.h>
#include <unistd.h>

static int demo_dup_and_flags(void) {
    printf("=== 1. F_DUPFD_CLOEXEC 与 F_SETFL 静默忽略 O_CLOEXEC 验证 ===\n");
    int pfd[2];
    if (pipe(pfd) < 0) {
        perror("pipe");
        return -1;
    }

    // 错误示范：试图用 F_SETFL 设置 O_CLOEXEC，内核返回 0 但实际上什么也没改
    int fl = fcntl(pfd[0], F_GETFL, 0);
    if (fl < 0 || fcntl(pfd[0], F_SETFL, fl | O_CLOEXEC) < 0) {
        perror("F_SETFL");
        close(pfd[0]);
        close(pfd[1]);
        return -1;
    }
    int fdfl = fcntl(pfd[0], F_GETFD, 0);
    if (fdfl < 0) {
        perror("F_GETFD");
        close(pfd[0]);
        close(pfd[1]);
        return -1;
    }
    printf("[F_SETFL(O_CLOEXEC)] returned 0, but FD_CLOEXEC=%d (silently ignored!)\n",
           (fdfl & FD_CLOEXEC) ? 1 : 0);

    // 正确做法：走 F_SETFD 设 FD_CLOEXEC
    if (fcntl(pfd[0], F_SETFD, fdfl | FD_CLOEXEC) < 0) {
        perror("F_SETFD");
        close(pfd[0]);
        close(pfd[1]);
        return -1;
    }
    fdfl = fcntl(pfd[0], F_GETFD, 0);
    if (fdfl < 0) {
        perror("F_GETFD");
        close(pfd[0]);
        close(pfd[1]);
        return -1;
    }
    printf("[F_SETFD(FD_CLOEXEC)] now FD_CLOEXEC=%d\n", (fdfl & FD_CLOEXEC) ? 1 : 0);

    // F_DUPFD_CLOEXEC：复制到 >= 10 的最小空闲 fd 并原子设置 FD_CLOEXEC
    int high_fd = fcntl(pfd[0], F_DUPFD_CLOEXEC, 10);
    if (high_fd < 0) {
        perror("F_DUPFD_CLOEXEC");
        close(pfd[0]);
        close(pfd[1]);
        return -1;
    }
    int high_fdfl = fcntl(high_fd, F_GETFD, 0);
    if (high_fdfl < 0) {
        perror("F_GETFD(high_fd)");
        close(high_fd);
        close(pfd[0]);
        close(pfd[1]);
        return -1;
    }
    printf("[F_DUPFD_CLOEXEC] new fd=%d (>=10), FD_CLOEXEC=%d\n",
           high_fd, (high_fdfl & FD_CLOEXEC) ? 1 : 0);

    // 演示 F_GETPIPE_SZ / F_SETPIPE_SZ
    int old_sz = fcntl(pfd[1], F_GETPIPE_SZ);
    int new_sz = fcntl(pfd[1], F_SETPIPE_SZ, 128 * 1024);
    if (old_sz < 0 || new_sz < 0) {
        perror("F_GETPIPE_SZ/F_SETPIPE_SZ");
        close(high_fd);
        close(pfd[0]);
        close(pfd[1]);
        return -1;
    }
    printf("[F_SETPIPE_SZ] pipe capacity: %d -> %d bytes\n", old_sz, new_sz);

    close(high_fd);
    close(pfd[0]);
    close(pfd[1]);
    return 0;
}

static int ofd_lock_op(int fd, short type) {
    struct flock fl;
    memset(&fl, 0, sizeof(fl));
    fl.l_type   = type;
    fl.l_whence = SEEK_SET;
    fl.l_start  = 0;
    fl.l_len    = 0;
    fl.l_pid    = 0; // OFD 锁必须为 0
    return fcntl(fd, F_OFD_SETLK, &fl);
}

static int demo_ofd_lock(void) {
    printf("\n=== 2. F_OFD_SETLK：close(fd2) 不误释锁 + 子进程互斥验证 ===\n");
    char tmpl[] = "/tmp/blog_fcntl_ofd_XXXXXX";
    int fd1 = mkstemp(tmpl);
    if (fd1 < 0) {
        perror("mkstemp");
        return -1;
    }

    if (ofd_lock_op(fd1, F_WRLCK) < 0) {
        perror("F_OFD_SETLK(WRLCK)");
        close(fd1);
        unlink(tmpl);
        return -1;
    }
    printf("[parent] acquired F_OFD_SETLK write lock on %s\n", tmpl);

    // 模拟第三方库在同一进程内重新 open + close 同一文件：OFD 锁不受影响
    int fd2 = open(tmpl, O_RDONLY | O_CLOEXEC);
    if (fd2 < 0) {
        perror("open(fd2)");
        close(fd1);
        unlink(tmpl);
        return -1;
    }
    close(fd2);
    printf("[parent] opened & closed separate fd2 on same path\n");

    // fork 子进程独立 open 同一路径，验证父进程的 OFD 锁仍然生效
    fflush(stdout);
    pid_t pid = fork();
    if (pid < 0) {
        perror("fork");
        close(fd1);
        unlink(tmpl);
        return -1;
    }
    if (pid == 0) {
        int cfd = open(tmpl, O_RDWR | O_CLOEXEC);
        if (cfd < 0) _exit(2);
        int rc = ofd_lock_op(cfd, F_WRLCK);
        if (rc < 0 && (errno == EAGAIN || errno == EACCES)) {
            printf("[child]  try lock failed with EAGAIN -> parent OFD lock is STILL intact!\n");
            fflush(stdout);
            close(cfd);
            _exit(0);
        }
        printf("[child]  unexpectedly acquired lock!\n");
        fflush(stdout);
        close(cfd);
        _exit(1);
    }

    int status = 0;
    pid_t wp;
    do {
        wp = waitpid(pid, &status, 0);
    } while (wp < 0 && errno == EINTR);
    if (wp < 0 || !WIFEXITED(status) || WEXITSTATUS(status) != 0) {
        if (wp < 0) perror("waitpid");
        close(fd1);
        unlink(tmpl);
        return -1;
    }

    // 释放锁后再验证其他独立打开的 fd 可以成功抢到写锁
    if (ofd_lock_op(fd1, F_UNLCK) < 0) {
        perror("F_OFD_SETLK(UNLCK)");
        close(fd1);
        unlink(tmpl);
        return -1;
    }
    printf("[parent] unlocked OFD lock cleanly\n");

    int fd3 = open(tmpl, O_RDWR | O_CLOEXEC);
    if (fd3 < 0 || ofd_lock_op(fd3, F_WRLCK) < 0) {
        perror("re-acquire OFD write lock");
        if (fd3 >= 0) close(fd3);
        close(fd1);
        unlink(tmpl);
        return -1;
    }
    printf("[fd3]    acquired OFD write lock after parent unlock!\n");
    ofd_lock_op(fd3, F_UNLCK);
    close(fd3);

    close(fd1);
    unlink(tmpl);
    return 0;
}

static int demo_memfd_seals(void) {
    printf("\n=== 3. memfd_create + F_ADD_SEALS 拦截非法截断 ===\n");
    int mfd = memfd_create("blog_seal_demo", MFD_CLOEXEC | MFD_ALLOW_SEALING);
    if (mfd < 0) {
        perror("memfd_create");
        return -1;
    }
    if (ftruncate(mfd, 4096) < 0) {
        perror("ftruncate");
        close(mfd);
        return -1;
    }

    int seals = F_SEAL_SHRINK | F_SEAL_GROW | F_SEAL_WRITE | F_SEAL_SEAL;
    if (fcntl(mfd, F_ADD_SEALS, seals) < 0) {
        perror("F_ADD_SEALS");
        close(mfd);
        return -1;
    }

    int cur = fcntl(mfd, F_GET_SEALS);
    printf("[memfd] applied seals bitmask=0x%x\n", cur);

    if (ftruncate(mfd, 0) < 0 && errno == EPERM) {
        printf("[memfd] ftruncate(0) blocked with EPERM (safe from peer SIGBUS!)\n");
    } else {
        fprintf(stderr, "[memfd] expected EPERM on sealed ftruncate!\n");
        close(mfd);
        return -1;
    }

    close(mfd);
    return 0;
}

int main(void) {
    if (demo_dup_and_flags() < 0) return EXIT_FAILURE;
    if (demo_ofd_lock() < 0)      return EXIT_FAILURE;
    if (demo_memfd_seals() < 0)   return EXIT_FAILURE;
    return EXIT_SUCCESS;
}
```

</details>

编译并运行：

```bash
gcc -std=c11 -Wall -Wextra -O2 fcntl_demo.c -o fcntl_demo
./fcntl_demo
```

---

## 六、 现场核查命令与高频排坑备忘

### 1. 排查文件锁与管道上限速查表

| 排查目标 | 常用命令 | 说明 |
| :-- | :-- | :-- |
| **查看系统当前所有活跃文件锁** | `lslocks`（或 `lslocks -p <pid>`） | 直接列出 `POSIX`、`OFDLCK`、`FLOCK` 类型、持锁进程、模式与文件路径 |
| **查看内核原始锁表** | `cat /proc/locks` | 无需安装工具即可看到每把锁的 `POSIX` / `OFDLCK` / `FLOCK` 归属与起止偏移 |
| **查看普通用户管道扩容上限** | `cat /proc/sys/fs/pipe-max-size` | 超过该上限调 `F_SETPIPE_SZ` 且无 `CAP_SYS_RESOURCE` 会报 `EPERM` |
| **跟踪进程真实的 `fcntl` 调用参数** | `strace -f -e trace=fcntl ./app` | 核对 `F_SETFL`、`F_SETFD`、`F_OFD_SETLK`、`F_ADD_SEALS` 的入参与返回 `errno` |

关于 `strace` 的系统调用追踪与 `lsof` 的进程文件句柄定位，可配套查阅 Linux 命令专栏：

{{< article link="/posts/linux-cmd-strace/" showSummary=true >}}

{{< article link="/posts/linux-cmd-lsof/" showSummary=true >}}

### 2. 高频排坑备忘

{{< accordion mode="collapse" separated="true" >}}
{{< accordionItem title="1. 用 F_SETFL 传 O_CLOEXEC 导致 close-on-exec 静默失效" open="true" >}}
Linux 的 `F_SETFL` 只修改 `O_APPEND`、`O_ASYNC`、`O_DIRECT`、`O_NOATIME`、`O_NONBLOCK` 这五个位，其余标志（含 `O_CLOEXEC`）会被内核静默丢弃且返回 `0`。修改已有 `fd` 的 close-on-exec 必须走 `fcntl(fd, F_SETFD, FD_CLOEXEC)`，或者直接在创建时传 `*_CLOEXEC`。
{{< /accordionItem >}}
{{< accordionItem title="2. 用传统 POSIX 锁（F_SETLK）时，被同进程其他模块的 close() 误解锁" >}}
只要同进程内任何代码打开了同一个文件并调用 `close()`，内核就会释放该进程在这个 `inode` 上的全部 POSIX 记录锁。在多线程或会链接第三方库的 Linux 程序中，请统一改用 `F_OFD_SETLK`（字节范围锁）或 `flock()`（整文件锁）。
{{< /accordionItem >}}
{{< accordionItem title="3. 调用 F_OFD_SETLK 返回 EINVAL" >}}
`F_OFD_SETLK` / `F_OFD_SETLKW` / `F_OFD_GETLK` 要求 `struct flock` 中的 `l_pid` 必须设为 `0`。如果结构体未 `memset(&fl, 0, sizeof(fl))` 导致栈上残留垃圾值，或者沿用了传统 `F_SETLK` 习惯手动填了 `getpid()`，内核会直接拒收并返回 `EINVAL`。
{{< /accordionItem >}}
{{< accordionItem title="4. 加写锁 F_WRLCK 或读锁 F_RDLCK 时报 EBADF" >}}
内核要求锁类型与文件打开模式匹配：对 `O_RDONLY` 打开的 `fd` 申请 `F_WRLCK`，或者对 `O_WRONLY` 打开的 `fd` 申请 `F_RDLCK`，都会直接失败并报 `EBADF`（注意 `flock()` 没有这条限制，只读 fd 也能加 `LOCK_EX`）。
{{< /accordionItem >}}
{{< accordionItem title="5. F_SETPIPE_SZ 或 F_ADD_SEALS 返回 EPERM" >}}
常见原因有三类：一是普通进程给管道设定的容量超过了 `/proc/sys/fs/pipe-max-size`；二是调用 `F_ADD_SEALS` 时，对应的 `memfd` 在 `memfd_create()` 阶段漏传了 `MFD_ALLOW_SEALING`，或先前已被打上 `F_SEAL_SEAL` 封死了进一步密封权限；三是调用 `F_ADD_SEALS` 的 `fd` 本身不具备写权限（例如仅以 `O_RDONLY` 打开）。
{{< /accordionItem >}}
{{< /accordion >}}

[^1]: 参见 Linux man-pages `fcntl(2)`：`F_OFD_SETLKW` 不执行内核级死锁检测（不会返回 `EDEADLK`）；同时 Linux 上 `flock(2)` 锁与 `fcntl` 记录锁/OFD 锁相互独立、互不排斥。
