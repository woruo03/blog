---
title: "strace 命令指南"
date: 2026-12-02
lastmod: 2026-12-02
description: "Linux 系统调用追踪工具 strace 的常用场景与命令速查，涵盖网络系统调用过滤、FD 套接字地址还原、阻塞定位、耗时统计以及 ptrace 性能开销注意事项。"
summary: "strace 命令指南：梳理 ptrace 双次拦截原理、-e trace=network 与 -yy 常用参数组合、Socket 调用链实测输出以及生产环境使用边界。"
tags: ["Linux", "命令行", "系统调用", "Socket", "问题排查"]
categories: ["学习笔记"]
series: ["linux-commands"]
series_order: 9
slug: "linux-cmd-strace"
draft: false
showTableOfContents: true
showZenMode: true
---

`strace` 用来跟踪进程向 Linux 内核发起的每一次系统调用（syscall）以及收到的信号，并把参数、返回值、`errno` 和单次耗时实时打印出来。排查程序启动报错、进程假死卡在哪个 I/O 上，或者验证代码底层实际触发了哪些 Socket 系统调用时，不需要重新编译代码就能直接看清边界行为。

---

## 一、 常用在什么地方

| 典型场景                   | 解决的问题                                                           | 常见配合工具             |
| :------------------------- | :------------------------------------------------------------------- | :----------------------- |
| **验证 Socket 系统调用链** | 对照观察 `socket`、`setsockopt`、`bind`、`listen`、`accept4` 与 `errno` | `ss`、`tcpdump`          |
| **定位进程卡死阻塞点**     | Attach 到运行中的进程，一眼看清它停在 `accept`、`connect` 还是 `futex` | `gdb`、`/proc/<pid>/stack` |
| **排查配置与权限加载失败** | 查清程序启动时究竟 `openat` 了哪个路径，以及返回了 `ENOENT` 还是 `EACCES` | `ls -l`、`namei`         |
| **统计系统调用频率与耗时** | 用 `-c` 汇总各类系统调用次数与耗时占比，揪出频繁无效 syscall         | `perf`、`bpftrace`       |

使用 `strace` 前需要先了解 `ptrace` 的拦截方式：被跟踪进程每发起一次系统调用，都会在进入内核前和离开内核后各暂停一次。

<figure class="not-prose my-6">
<svg class="w-full h-auto" viewBox="0 0 820 352" role="img" aria-label="strace 基于 ptrace 在系统调用入口与出口两次暂停拦截目标进程的工作原理示意图" xmlns="http://www.w3.org/2000/svg">
  <style>
    .st1 { font-family: ui-sans-serif, system-ui, -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, "Noto Sans SC", sans-serif; }
    .st1 .t-title  { font-size: 15px; font-weight: 700; fill: rgb(var(--color-neutral-800)); }
    .st1 .t-lbl    { font-size: 12.5px; font-weight: 600; fill: rgb(var(--color-neutral-800)); }
    .st1 .t-sub    { font-size: 12px; fill: rgb(var(--color-neutral-500)); }
    .st1 .t-code   { font-size: 12px; font-weight: 600; font-family: ui-monospace, SFMono-Regular, Menlo, Consolas, monospace; fill: rgb(var(--color-neutral-800)); }
    .st1 .t-r      { font-size: 12px; font-weight: 600; fill: #dc2626; }
    .st1 .c-panel  { fill: rgba(var(--color-neutral-200), 0.25); stroke: rgb(var(--color-neutral-300)); stroke-width: 1.2; }
    .st1 .c-blue   { fill: rgba(59, 130, 246, 0.14); stroke: #2563eb; stroke-width: 1.5; }
    .st1 .c-green  { fill: rgba(16, 185, 129, 0.14); stroke: #059669; stroke-width: 1.5; }
    .st1 .c-violet { fill: rgba(139, 92, 246, 0.14); stroke: #7c3aed; stroke-width: 1.5; }
    .st1 .c-red    { fill: rgba(239, 68, 68, 0.13);  stroke: #dc2626; stroke-width: 1.5; }
    .st1 .c-amber  { fill: rgba(245, 158, 11, 0.16); stroke: #d97706; stroke-width: 1.5; }
    .st1 .c-idx    { fill: rgba(var(--color-neutral-200), 0.72); stroke: rgb(var(--color-neutral-400)); stroke-width: 1.2; }
    .st1 .line-n   { stroke: rgb(var(--color-neutral-500)); stroke-width: 1.6; fill: none; }
    .st1 .line-b   { stroke: #2563eb; stroke-width: 1.8; fill: none; }
    .st1 .line-g   { stroke: #059669; stroke-width: 1.8; fill: none; }
    .st1 .line-r   { stroke: #dc2626; stroke-width: 1.6; stroke-dasharray: 5 3; fill: none; }
    html.dark .st1 .t-title  { fill: rgb(var(--color-neutral-100)); }
    html.dark .st1 .t-lbl    { fill: rgb(var(--color-neutral-100)); }
    html.dark .st1 .t-sub    { fill: rgb(var(--color-neutral-400)); }
    html.dark .st1 .t-code   { fill: rgb(var(--color-neutral-100)); }
    html.dark .st1 .t-r      { fill: #f87171; }
    html.dark .st1 .c-panel  { fill: rgba(var(--color-neutral-800), 0.35); stroke: rgb(var(--color-neutral-700)); }
    html.dark .st1 .c-blue   { fill: rgba(59, 130, 246, 0.22); stroke: #60a5fa; }
    html.dark .st1 .c-green  { fill: rgba(16, 185, 129, 0.22); stroke: #34d399; }
    html.dark .st1 .c-violet { fill: rgba(139, 92, 246, 0.24); stroke: #a78bfa; }
    html.dark .st1 .c-red    { fill: rgba(239, 68, 68, 0.22);  stroke: #f87171; }
    html.dark .st1 .c-amber  { fill: rgba(245, 158, 11, 0.22); stroke: #fbbf24; }
    html.dark .st1 .c-idx    { fill: rgba(var(--color-neutral-700), 0.7); stroke: rgb(var(--color-neutral-500)); }
    html.dark .st1 .line-n   { stroke: rgb(var(--color-neutral-400)); }
    html.dark .st1 .line-b   { stroke: #60a5fa; }
    html.dark .st1 .line-g   { stroke: #34d399; }
    html.dark .st1 .line-r   { stroke: #f87171; }
  </style>
  <defs>
    <marker id="st1-arr-n" viewBox="0 0 10 10" refX="8" refY="5" markerWidth="6" markerHeight="6" orient="auto"><path d="M1,1 L9,5 L1,9 z" fill="rgb(var(--color-neutral-400))"/></marker>
    <marker id="st1-arr-b" viewBox="0 0 10 10" refX="8" refY="5" markerWidth="6" markerHeight="6" orient="auto"><path d="M1,1 L9,5 L1,9 z" fill="#3b82f6"/></marker>
    <marker id="st1-arr-g" viewBox="0 0 10 10" refX="8" refY="5" markerWidth="6" markerHeight="6" orient="auto"><path d="M1,1 L9,5 L1,9 z" fill="#10b981"/></marker>
    <marker id="st1-arr-r" viewBox="0 0 10 10" refX="8" refY="5" markerWidth="6" markerHeight="6" orient="auto"><path d="M1,1 L9,5 L1,9 z" fill="#ef4444"/></marker>
  </defs>
  <g class="st1">
    <text x="410" y="26" text-anchor="middle" class="t-title">strace 工作原理：ptrace 在系统调用入口与出口双次拦截</text>
    <rect x="18" y="44" width="784" height="88" rx="10" class="c-panel"/>
    <text x="410" y="64" text-anchor="middle" class="t-sub">用户态：被跟踪目标进程（Tracee）</text>
    <rect x="34" y="74" width="210" height="46" rx="8" class="c-blue"/>
    <text x="139" y="94" text-anchor="middle" class="t-lbl">发起系统调用</text>
    <text x="139" y="112" text-anchor="middle" class="t-code">bind() / accept()</text>
    <rect x="292" y="74" width="236" height="46" rx="8" class="c-amber"/>
    <text x="410" y="94" text-anchor="middle" class="t-lbl">每次 syscall 暂停 2 次</text>
    <text x="410" y="112" text-anchor="middle" class="t-sub">高 QPS 场景切换开销显著</text>
    <rect x="576" y="74" width="210" height="46" rx="8" class="c-green"/>
    <text x="681" y="94" text-anchor="middle" class="t-lbl">返回用户态继续执行</text>
    <text x="681" y="112" text-anchor="middle" class="t-code">-1 (EADDRINUSE)</text>
    <rect x="18" y="150" width="784" height="88" rx="10" class="c-panel"/>
    <text x="410" y="170" text-anchor="middle" class="t-sub">ptrace 拦截层与跟踪器</text>
    <rect x="34" y="180" width="210" height="46" rx="8" class="c-red"/>
    <text x="139" y="200" text-anchor="middle" class="t-code">1. syscall-enter-stop</text>
    <text x="139" y="218" text-anchor="middle" class="t-sub">读取调用号与入参</text>
    <rect x="292" y="180" width="236" height="46" rx="8" class="c-violet"/>
    <text x="410" y="200" text-anchor="middle" class="t-lbl">strace 进程（Tracer）</text>
    <text x="410" y="218" text-anchor="middle" class="t-sub">解码结构体、FD 路径并输出</text>
    <rect x="576" y="180" width="210" height="46" rx="8" class="c-red"/>
    <text x="681" y="200" text-anchor="middle" class="t-code">2. syscall-exit-stop</text>
    <text x="681" y="218" text-anchor="middle" class="t-sub">读取返回值、errno 与耗时</text>
    <rect x="18" y="256" width="784" height="82" rx="10" class="c-panel"/>
    <text x="410" y="276" text-anchor="middle" class="t-sub">Linux 内核态</text>
    <rect x="176" y="284" width="468" height="42" rx="8" class="c-idx"/>
    <text x="410" y="309" text-anchor="middle" class="t-code">内核执行逻辑（__sys_bind / __sys_accept4 / sock_recvmsg）</text>
    <line x1="139" y1="120" x2="139" y2="176" class="line-b" marker-end="url(#st1-arr-b)"/>
    <line x1="244" y1="203" x2="288" y2="203" class="line-r" marker-end="url(#st1-arr-r)"/>
    <path d="M139,226 L139,305 L172,305" class="line-n" marker-end="url(#st1-arr-n)"/>
    <path d="M644,305 L681,305 L681,230" class="line-n" marker-end="url(#st1-arr-n)"/>
    <line x1="576" y1="203" x2="532" y2="203" class="line-r" marker-end="url(#st1-arr-r)"/>
    <line x1="681" y1="180" x2="681" y2="124" class="line-g" marker-end="url(#st1-arr-g)"/>
  </g>
</svg>
</figure>

---

## 二、 最常用的命令速查

| 常用命令                                                      | 作用                                              | 典型场景                               |
| :------------------------------------------------------------ | :------------------------------------------------ | :------------------------------------- |
| `strace -e trace=network ./server`                            | 只跟踪网络相关的系统调用                          | 观察 `socket` 到 `accept` 的完整调用链 |
| `strace -f -yy -T -tt -e trace=network ./server`              | 跟踪子进程/线程（`-f`）、还原套接字地址（`-yy`）、打印耗时与微秒时间戳 | 排查多线程网络服务的完整交互过程       |
| `sudo strace -p <pid> -f`                                     | 附加到已经在运行的进程及其全部线程                | 定位运行中进程卡死或偶发报错           |
| `strace -c ./app`（或 `sudo strace -c -f -p <pid>`）          | 不逐行刷屏，退出时输出系统调用次数与耗时统计表    | 定位高频冗余 syscall 与性能热点        |
| `strace -e status=failed ./server`                            | 只显示返回错误的系统调用                          | 过滤海量正常日志，直奔报错现场         |
| `strace -s 256 -e trace=read,write,recvfrom,sendto -p <pid>`  | 把字符串截断上限从默认 32 字节放大到 256 字节     | 查看实际收发的数据片段                 |
| `strace -o trace.log -f -e trace=network ./server`            | 将跟踪日志输出到文件，避免干扰程序自身的终端输出  | 留存现场或配合 `grep` 分析             |
| `strace -e trace=file ./app`                                  | 只看文件打开、状态查询与路径相关调用              | 排查找不到配置文件、动态库或权限错误   |

---

## 三、 高频实战组合

### 1. 一键观察 Socket 服务端从建套接字到收发数据的完整调用

加上 `-yy` 后，`strace` 会把数字文件描述符直接展开成 `3<TCP:[127.0.0.1:8080]>` 或 `4<TCP:[127.0.0.1:8080->127.0.0.1:54322]>`，排查多连接时更直观：

```bash
strace -f -yy -T -s 128 -e trace=network,close ./tcp_server
```

典型输出片段：

```text
socket(AF_INET, SOCK_STREAM|SOCK_CLOEXEC, IPPROTO_IP) = 3<TCP:[189412]> <0.000018>
setsockopt(3<TCP:[189412]>, SOL_SOCKET, SO_REUSEADDR, [1], 4) = 0 <0.000009>
bind(3<TCP:[189412]>, {sa_family=AF_INET, sin_port=htons(8080), sin_addr=inet_addr("0.0.0.0")}, 16) = 0 <0.000021>
listen(3<TCP:[189412]>, 128) = 0 <0.000015>
accept4(3<TCP:[0.0.0.0:8080]>, {sa_family=AF_INET, sin_port=htons(54322), sin_addr=inet_addr("127.0.0.1")}, [16], SOCK_CLOEXEC) = 4<TCP:[127.0.0.1:8080->127.0.0.1:54322]> <1.842103>
recvfrom(4<TCP:[127.0.0.1:8080->127.0.0.1:54322]>, "ping\n", 4096, 0, NULL, NULL) = 5 <0.000012>
sendto(4<TCP:[127.0.0.1:8080->127.0.0.1:54322]>, "ping\n", 5, MSG_NOSIGNAL, NULL, 0) = 5 <0.000019>
close(4<TCP:[127.0.0.1:8080->127.0.0.1:54322]>) = 0 <0.000014>
```

一眼就能核对每个关键细节：监听套接字是不是带了 `SOCK_CLOEXEC`、`SO_REUSEADDR` 有没有生效、`accept4` 阻塞了 1.84 秒、写回时有没有传 `MSG_NOSIGNAL`。

### 2. 统计运行中进程的系统调用耗时分布

发现服务 CPU 偏高或响应变慢，可以短时间挂上 `-c` 采样几秒再按 `Ctrl+C` 退出：

```bash
sudo strace -c -f -p 14820
```

退出后会输出按耗时排序的统计表：

```text
% time     seconds  usecs/call     calls    errors syscall
------ ----------- ----------- --------- --------- ----------------
 62.40    0.041210         103       400           epoll_wait
 21.15    0.013968           8      1720       310 recvfrom
 10.82    0.007144           6      1180           sendto
  5.63    0.003718           9       412           close
```

如果 `errors` 列突然暴增（比如大量 `EAGAIN` 或 `EMFILE`），就可以再缩小范围用 `-e status=failed` 精确抓出具体出错的调用。

---

## 四、 易错点与排坑备忘

> [!WARNING]
> **切勿在生产高并发服务上长时间挂着 `strace -f`。**
> `ptrace` 每次拦截都要触发两次上下文切换并把目标线程停住，会明显拖慢高并发进程的吞吐与延迟。线上排查只适合短时采样或只跟踪单类低频调用；需要低开销观测高频生产流量时，应改用 `perf trace` 或 eBPF / `bpftrace`。

1. **跟踪多线程或多进程程序忘记加 `-f`**：默认 `strace` 只盯主线程；服务端把连接交给工作线程或子进程处理时，漏掉 `-f` 会导致你只看到主线程死等在 `accept` 或 `futex` 上，漏掉真正干活的线程。
2. **`strace -p <pid>` 报 `Operation not permitted`**：多数现代发行版把 `/proc/sys/kernel/yama/ptrace_scope` 设为 `1`，禁止同用户非父子关系的进程相互 `ptrace`。排查时直接加 `sudo` 即可；在 Docker 容器内运行则需额外授予 `--cap-add=SYS_PTRACE`。
3. **代码里写的是 `recv()` / `send()` / `accept()`，日志里却显示 `recvfrom` / `sendto` / `accept4`**：这是正常现象。在 x86-64 Linux 上，内核并没有独立的 `recv`、`send` 系统调用，glibc 的封装函数最终会转发到 `recvfrom`、`sendto`（最后两个地址参数填 `NULL`/`0`）以及 `accept4`。
4. **看到大量 `ERESTARTSYS` 不必当成错误**：信号中断阻塞中的系统调用时，`strace` 可能打印 `? ERESTARTSYS (To be restarted if SA_RESTART is set)`；这是内核内部重启信号处理机制，设置了 `SA_RESTART` 时会自动重新执行，否则才会向用户态返回 `EINTR`。

每个网络系统调用的参数含义、内核队列行为以及常见 `errno` 处理方式，见 [Linux Socket 套接字专题](/posts/linux-socket/)；查看端口监听与内核队列积压可配合阅读 [ss 命令指南](/posts/linux-cmd-ss/)。

需要下钻到链路层核对真实数据包时，配套查看：

{{< article link="/posts/linux-cmd-tcpdump/" showSummary=true >}}
