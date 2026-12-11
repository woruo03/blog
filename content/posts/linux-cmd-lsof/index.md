---
title: "lsof 命令指南"
date: 2026-12-07
lastmod: 2026-12-10
description: "Linux 打开文件查看工具 lsof 的常用场景与命令速查，涵盖端口与进程定位、已删除未释放文件（(deleted) 与 mmap DEL）排查、-a 多条件逻辑与陷阱、/dev/shm 共享内存追踪与卸载占用定位。"
summary: "lsof 命令指南：梳理 /proc/<pid>/fd 与内存映射追踪原理，区分开放句柄 (deleted) 与纯 mmap DEL 的排查盲区，总结 -nP 与 -a 组合过滤规则及日常排坑要点。"
tags: ["Linux", "命令行", "文件描述符", "问题排查", "磁盘排查"]
categories: ["学习笔记"]
series: ["linux-commands"]
series_order: 11
slug: "linux-cmd-lsof"
draft: false
showTableOfContents: true
showZenMode: true
---

`lsof`（List Open Files）用来列出当前系统里被各个进程打开的“文件”。在 Linux 中，普通文件、目录、块设备、管道、Unix Domain Socket、网络套接字乃至进程加载的共享库和 `mmap` 内存映射，都算广义上的打开文件。只要磁盘删了文件却不放空间、端口被不知名的进程占着，或者 `umount` 报错 `target is busy`，`lsof` 几乎都是最快锁定具体 PID 和 FD 的工具。

{{< badge >}}lsof 4.9x{{< /badge >}} {{< badge >}}/proc 句柄追踪{{< /badge >}}

---

## 一、 常用在什么地方

| 典型场景 | 解决的问题 | 常见配合工具 |
| :--- | :--- | :--- |
| **追踪已删未释放空间** | 定位 `rm` 之后仍被进程 `fd` 或 `mmap` 锁住的文件（`(deleted)` / `DEL`） | `df`、`/proc/<pid>/fd` |
| **定位端口与连接所属进程** | 确认哪个进程占用了指定 TCP/UDP 端口、源/对端地址及连接状态 | `ss`、`tcpdump` |
| **排查 `/dev/shm` 与 UDS 占用** | 查看谁打开了共享内存文件或 `.sock` 路径套接字 | `ipcs`、`strace` |
| **排查 `EMFILE` 与卸载阻塞** | 按进程统计 FD 分布找出句柄泄漏，或找出阻塞 `umount` 的进程 | `ulimit`、`fuser` |

排查“文件明明删了却还在占空间”时，需要先看清 `lsof` 是怎样从 `/proc` 顺藤摸瓜找到两种不同形态的已删除引用：

<figure class="not-prose my-6">
<svg class="w-full h-auto" viewBox="0 0 820 384" role="img" aria-label="lsof 通过 /proc/pid/fd、/proc/pid/maps 和 /proc/net 追踪已删除句柄 (deleted)、纯 mmap DEL 映射以及网络/UDS 套接字所属进程的工作链路图" xmlns="http://www.w3.org/2000/svg">
  <style>
    .ls1 { font-family: ui-sans-serif, system-ui, -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, "Noto Sans SC", sans-serif; }
    .ls1 .t-head  { font-size: 15px; font-weight: 700; fill: rgb(var(--color-neutral-800)); }
    .ls1 .t-lbl   { font-size: 13.5px; font-weight: 600; fill: rgb(var(--color-neutral-800)); }
    .ls1 .t-sub   { font-size: 12px; fill: rgb(var(--color-neutral-500)); }
    .ls1 .t-code  { font-size: 12.5px; font-weight: 700; font-family: ui-monospace, SFMono-Regular, Menlo, Consolas, monospace; fill: rgb(var(--color-neutral-800)); }
    .ls1 .t-g     { font-size: 12px; font-weight: 600; fill: #059669; }
    .ls1 .c-panel { fill: rgba(var(--color-neutral-200), 0.25); stroke: rgb(var(--color-neutral-300)); stroke-width: 1.2; }
    .ls1 .c-blue  { fill: rgba(59, 130, 246, 0.14); stroke: #2563eb; stroke-width: 1.5; }
    .ls1 .c-violet{ fill: rgba(139, 92, 246, 0.14); stroke: #7c3aed; stroke-width: 1.5; }
    .ls1 .c-amber { fill: rgba(245, 158, 11, 0.16); stroke: #d97706; stroke-width: 1.5; }
    .ls1 .c-red   { fill: rgba(239, 68, 68, 0.13);  stroke: #dc2626; stroke-width: 1.5; }
    .ls1 .c-green { fill: rgba(16, 185, 129, 0.14); stroke: #059669; stroke-width: 1.5; }
    .ls1 .line-b  { stroke: #2563eb; stroke-width: 1.8; fill: none; }
    .ls1 .line-v  { stroke: #7c3aed; stroke-width: 1.8; fill: none; }
    .ls1 .line-n  { stroke: rgb(var(--color-neutral-500)); stroke-width: 1.6; fill: none; }
    html.dark .ls1 .t-head  { fill: rgb(var(--color-neutral-100)); }
    html.dark .ls1 .t-lbl   { fill: rgb(var(--color-neutral-100)); }
    html.dark .ls1 .t-sub   { fill: rgb(var(--color-neutral-400)); }
    html.dark .ls1 .t-code  { fill: rgb(var(--color-neutral-100)); }
    html.dark .ls1 .t-g     { fill: #34d399; }
    html.dark .ls1 .c-panel { fill: rgba(var(--color-neutral-800), 0.35); stroke: rgb(var(--color-neutral-700)); }
    html.dark .ls1 .c-blue  { fill: rgba(59, 130, 246, 0.22); stroke: #60a5fa; }
    html.dark .ls1 .c-violet{ fill: rgba(139, 92, 246, 0.24); stroke: #a78bfa; }
    html.dark .ls1 .c-amber { fill: rgba(245, 158, 11, 0.22); stroke: #fbbf24; }
    html.dark .ls1 .c-red   { fill: rgba(239, 68, 68, 0.22);  stroke: #f87171; }
    html.dark .ls1 .c-green { fill: rgba(16, 185, 129, 0.22); stroke: #34d399; }
    html.dark .ls1 .line-b  { stroke: #60a5fa; }
    html.dark .ls1 .line-v  { stroke: #a78bfa; }
    html.dark .ls1 .line-n  { stroke: rgb(var(--color-neutral-400)); }
  </style>
  <defs>
    <marker id="ls1-arr-b" viewBox="0 0 10 10" refX="8" refY="5" markerWidth="6" markerHeight="6" orient="auto"><path d="M1,1 L9,5 L1,9 z" fill="#3b82f6"/></marker>
    <marker id="ls1-arr-v" viewBox="0 0 10 10" refX="8" refY="5" markerWidth="6" markerHeight="6" orient="auto"><path d="M1,1 L9,5 L1,9 z" fill="#8b5cf6"/></marker>
    <marker id="ls1-arr-n" viewBox="0 0 10 10" refX="8" refY="5" markerWidth="6" markerHeight="6" orient="auto"><path d="M1,1 L9,5 L1,9 z" fill="rgb(var(--color-neutral-400))"/></marker>
  </defs>
  <g class="ls1">
    <text x="410" y="26" text-anchor="middle" class="t-head">lsof 追踪链路：开放 FD、mmap 映射与套接字归属定位</text>
    <rect x="18" y="46" width="218" height="320" rx="10" class="c-panel"/>
    <text x="127" y="69" text-anchor="middle" class="t-lbl">进程侧（/proc/&lt;pid&gt;）</text>
    <rect x="32" y="84" width="190" height="72" rx="8" class="c-blue"/>
    <text x="127" y="108" text-anchor="middle" class="t-code">/proc/&lt;pid&gt;/fd/3</text>
    <text x="127" y="128" text-anchor="middle" class="t-sub">open() 持有文件句柄</text>
    <text x="127" y="146" text-anchor="middle" class="t-sub">FD 列为 3u · NLINK=0</text>
    <rect x="32" y="176" width="190" height="80" rx="8" class="c-violet"/>
    <text x="127" y="200" text-anchor="middle" class="t-code">/proc/&lt;pid&gt;/maps</text>
    <text x="127" y="220" text-anchor="middle" class="t-sub">mmap() 后可 close(fd)</text>
    <text x="127" y="240" text-anchor="middle" class="t-sub">FD 列为 DEL · NLINK 空</text>
    <rect x="32" y="278" width="190" height="72" rx="8" class="c-amber"/>
    <text x="127" y="302" text-anchor="middle" class="t-code">Socket / Pipe 句柄</text>
    <text x="127" y="322" text-anchor="middle" class="t-sub">对应 -i :port 与 -U</text>
    <text x="127" y="340" text-anchor="middle" class="t-sub">配合 -nP 防 DNS 卡顿</text>
    <rect x="280" y="46" width="224" height="320" rx="10" class="c-panel"/>
    <text x="392" y="69" text-anchor="middle" class="t-lbl">内核引用与路径状态</text>
    <rect x="294" y="84" width="196" height="72" rx="8" class="c-blue"/>
    <text x="392" y="109" text-anchor="middle" class="t-code">struct file</text>
    <text x="392" y="129" text-anchor="middle" class="t-sub">NAME 末尾带 (deleted)</text>
    <text x="392" y="146" text-anchor="middle" class="t-sub">lsof +L1 可直接命中</text>
    <rect x="294" y="176" width="196" height="80" rx="8" class="c-violet"/>
    <text x="392" y="201" text-anchor="middle" class="t-code">vm_area_struct</text>
    <text x="392" y="222" text-anchor="middle" class="t-sub">纯 VMA 无 (deleted)</text>
    <text x="392" y="242" text-anchor="middle" class="t-sub">+L1 会漏 · 用 /挂载点 查</text>
    <rect x="294" y="278" width="196" height="72" rx="8" class="c-amber"/>
    <text x="392" y="304" text-anchor="middle" class="t-code">/proc/net/* 与 UDS</text>
    <text x="392" y="324" text-anchor="middle" class="t-sub">关联 LISTEN / ESTABLISHED</text>
    <text x="392" y="341" text-anchor="middle" class="t-sub">多条件必加 -a 才取与</text>
    <rect x="548" y="46" width="254" height="320" rx="10" class="c-panel"/>
    <text x="675" y="69" text-anchor="middle" class="t-lbl">排查结论与归属结果</text>
    <rect x="564" y="84" width="222" height="172" rx="8" class="c-red"/>
    <text x="675" y="110" text-anchor="middle" class="t-lbl">已 rm 但仍占块的 inode</text>
    <text x="675" y="132" text-anchor="middle" class="t-sub">目录项已删（nlink = 0），块未还</text>
    <text x="675" y="156" text-anchor="middle" class="t-code">lsof /dev/shm</text>
    <text x="675" y="176" text-anchor="middle" class="t-sub">同时命中 3u 与 DEL 映射</text>
    <text x="675" y="208" text-anchor="middle" class="t-g">关闭句柄并解除映射后</text>
    <text x="675" y="228" text-anchor="middle" class="t-sub">内核立即回收 inode 与数据块</text>
    <rect x="564" y="278" width="222" height="72" rx="8" class="c-green"/>
    <text x="675" y="304" text-anchor="middle" class="t-lbl">定位端口占用与连接方</text>
    <text x="675" y="326" text-anchor="middle" class="t-sub">直查 LISTEN 进程及 FD 分布</text>
    <line x1="222" y1="120" x2="290" y2="120" class="line-b" marker-end="url(#ls1-arr-b)"/>
    <line x1="222" y1="216" x2="290" y2="216" class="line-v" marker-end="url(#ls1-arr-v)"/>
    <line x1="222" y1="314" x2="290" y2="314" class="line-n" marker-end="url(#ls1-arr-n)"/>
    <line x1="490" y1="120" x2="560" y2="120" class="line-b" marker-end="url(#ls1-arr-b)"/>
    <line x1="490" y1="216" x2="560" y2="216" class="line-v" marker-end="url(#ls1-arr-v)"/>
    <line x1="490" y1="314" x2="560" y2="314" class="line-n" marker-end="url(#ls1-arr-n)"/>
  </g>
</svg>
</figure>

---

## 二、 最常用的命令速查

`lsof` 既有 `-` 开头的单字母筛选开关，也有 `+` 开头的功能开关（如 `+L1`、`+D`、`+f`）。先弄清每个选项各自管什么，再看多条件如何搭配 `-a` 与 `-nP` 组合。

### 1. 常用单个选项

| 选项                | 作用说明                                               | 单选项最简示例                   |
| :------------------ | :----------------------------------------------------- | :------------------------------- |
| `-n`                | 禁用 IP 的 DNS 反向解析，避免命令卡顿                  | `sudo lsof -n`                   |
| `-P`                | 禁用端口号转服务名，直接显示数字端口（如 `:8080`）     | `sudo lsof -P`                   |
| `-i [协议/端口]`    | 筛选网络套接字（如 `-i :8080`、`-iTCP`、`-iUDP`）      | `sudo lsof -i :8080`             |
| `-s <协议:状态>`    | 配合 `-i` 按协议状态过滤（如 `-sTCP:LISTEN`）          | `sudo lsof -iTCP -sTCP:LISTEN`   |
| `-U`                | 列出所有已打开的 Unix Domain Socket（`AF_UNIX`）       | `sudo lsof -U`                   |
| `-p <pid>`          | 只看指定 PID 打开的全部文件、映射与套接字              | `sudo lsof -p 14820`             |
| `-u <用户>`         | 只看指定用户拥有的进程打开的文件                       | `sudo lsof -u nginx`             |
| `-c <进程名>`       | 按命令名前缀筛选进程打开的文件                         | `sudo lsof -c nginx`             |
| `-a`                | 将多个筛选条件由默认的“逻辑或（OR）”改为“逻辑与（AND）” | `sudo lsof -a -u nginx -i`       |
| `-t`                | 精简输出模式，只打印 PID 列表，方便直接交给脚本处理    | `sudo lsof -t -i :8080`          |
| `+L1`               | 列出硬链接数小于 `1`（即已 `unlink` 但句柄未关）的文件 | `sudo lsof +L1`                  |
| `+D <目录>`         | 递归扫描指定目录下所有当前打开的可见文件（大目录较慢） | `sudo lsof +D /mnt/usb`          |
| `+f -- <挂载点>`    | 将后续路径按整块文件系统挂载点扫描（须为真实挂载点[^1]） | `sudo lsof +f -- /dev/shm`       |
| `-b`                | 跳过可能阻塞的内核调用（应对异常挂死的 NFS / FUSE）    | `sudo lsof -b`                   |

### 2. 高频组合速查

| 常用命令 | 作用 | 典型场景 |
| :--- | :--- | :--- |
| `sudo lsof -nP +L1` | 不反解地址/端口，列出所有已删除目录项但仍被打开的普通文件 | 快速揪出 `rm` 后仍占满磁盘的 `(deleted)` 文件句柄 |
| `sudo lsof -nP /dev/shm` | 列出该挂载点上当前打开的文件及 `DEL` 内存映射 | 排查 `/dev/shm` 里 `df` 看得到但 `du` 看不到的共享内存占用 |
| `sudo lsof -nP +f -- /mnt/data` | 把参数明确当作挂载点扫描（含已删文件和活跃映射，先用 `df -h` 确认真实挂载点） | 排查独立数据盘、`/tmp` 或 `/var` 独立分区里的空间泄漏而不遍历全盘 |
| `sudo lsof -nP -i :8080` | 查看占用 `8080` 端口的进程与连接，不反查 DNS 和端口名 | 服务启动报 `Address already in use` 时定位凶手 |
| `sudo lsof -nP -iTCP -sTCP:LISTEN` | 只看处于 `LISTEN` 状态的 TCP 监听套接字 | 盘点本机所有对外/对内监听服务与进程号 |
| `sudo lsof -nP -U` | 列出当前所有已打开的 Unix Domain Socket（`AF_UNIX`） | 排查本地 `.sock` 通信链路归属与连接双方 |
| `sudo lsof -nP -p <pid>` | 列出指定 PID 打开的全部 FD、工作目录、共享库和映射 | 进程报 `EMFILE` 或怀疑句柄泄漏时逐行盘点 FD 构成 |
| `sudo lsof -nP -a -u nginx -i` | 用 `-a` 取逻辑“与”组合过滤条件（用户为 `nginx` **且** 是网络套接字） | 多条件精确筛选（不加 `-a` 默认按“或”输出） |
| `sudo lsof -nP +D /mnt/usb` | 递归查看指定目录下所有正在被使用的可见文件/工作目录 | `umount` 报错 `target is busy` 时找出占用该目录的进程 |

> [!TIP]- 读懂 `lsof` 输出的 `FD` 列缩写
> - **数字 + 模式后缀**（如 `3r` / `3w` / `3u`）：打开的文件描述符编号，后缀 `r` = 只读、`w` = 只写、`u` = 读写。
> - **`cwd` / `rtd` / `txt`**：进程当前工作目录、根目录、正在运行的可执行程序本体。
> - **`mem` / `DEL`**：普通 `mmap` 内存映射文件 / 已 `unlink` 但仍被 `mmap` 持有的映射页。

---

## 三、 高频实战组合

### 1. 抓出已删除但未释放的句柄和 `DEL` 共享内存

实操中最容易踩的一个坑，是以为 `lsof +L1` 和 `lsof | grep deleted` 能抓出全部“已删未释放”占用。实际上，程序释放文件描述符的行为不同，在 `lsof` 里的表现也不一样：

```text
COMMAND  PID USER FD   TYPE DEVICE SIZE/OFF NLINK  NODE NAME
app     4120 dev  3u   REG  259,2 52428800     0 23101 /var/log/app.log (deleted)
worker  4121 dev  DEL  REG   0,55               23118 /dev/shm/ipc-ring-buffer
```

上面两行输出分别对应两种内核持有方式（第二行是“先 `mmap()` 再立刻 `close(fd)` 后 `unlink()`”的典型表现，连 `SIZE/OFF` 和 `NLINK` 列都会留空）：

- **第 1 类（`FD` 为 `3u`，`NLINK = 0`，`NAME` 末尾带 `(deleted)`）**：进程依然保留着打开的文件描述符 `fd=3`。这类句柄可以稳稳被 `sudo lsof -nP +L1` 抓出来，也可以直接看到它对应的 `/proc/4120/fd/3`。
- **第 2 类（`FD` 为 `DEL`，`NLINK` 列为空，`NAME` 末尾没有 `(deleted)`）**：常见于共享内存（`/dev/shm`）或内存映射文件。进程 `open()` + `mmap()` 之后就调用 `close(fd)` 关掉了句柄，随后再 `shm_unlink()` 删掉了名字。此时 `/proc/<pid>/fd` 里已经没有对应条目，只剩虚拟内存映射在拉着 `inode` 不放；**`lsof +L1` 不会命中它，`grep deleted` 也会直接漏掉它**。

因此，针对具体分区或 `/dev/shm` 排查已删占用，按下面三步定位最稳妥：

{{< steps >}}
{{< step number="1" title="用 df -h 确认目标路径的真实挂载点" >}}
先跑 `df -h /var/log` 确认 `/var` 是独立挂载分区还是直接落在根分区 `/` 上（`+f --` 只接受真实挂载点）。
{{< /step >}}
{{< step number="2" title="按挂载点同时扫描开放句柄与 DEL 映射" >}}
执行 `sudo lsof -nP /dev/shm` 或 `sudo lsof -nP +f -- <真实挂载点>`；全局兜底则用 `grep -E '[[:space:]]DEL[[:space:]]|\(deleted\)$'`。
{{< /step >}}
{{< step number="3" title="通知目标进程重载或重启以归还数据块" >}}
核对 `PID`、`COMMAND` 与 `SIZE/OFF` 后，优先 `systemctl reload` / 重启进程释放句柄与 `mmap` 映射。
{{< /step >}}
{{< /steps >}}

```bash
# 1. 查指定挂载点（先 df -h 确认真实挂载点，同时命中 3u (deleted) 和纯 mmap DEL）
sudo lsof -nP /dev/shm
sudo lsof -nP +f -- /mnt/data

# 2. 全局兜底检索同时包含 FD=DEL 与 NAME 末尾 (deleted) 的条目
sudo lsof -nP | grep -E '[[:space:]]DEL[[:space:]]|\(deleted\)$'
```

按 `SIZE/OFF` 找准大户（排查常规 `(deleted)` 句柄时可用 `sudo lsof -nP +L1 | sort -k7 -nr | head` 按字节降序查看）后，最稳妥的做法是重启或 `reload` 对应服务关闭句柄；关于是否能用 `truncate -s 0 /proc/<pid>/fd/<fd>` 应急清零以及它对非 `O_APPEND` 文件和 `mmap`（触发 `SIGBUS`）的风险，见 [df 与 du 命令指南](/posts/linux-cmd-df-du/)。

### 2. 多条件过滤必须加 `-a`，并快速统计单进程 FD 泄漏结构

`lsof` 默认把多个独立筛选条件按**逻辑或**（OR）合并。比如写成：

```bash
# 危险示例：会打出“属于 app 的所有文件”加上“所有占 8080 端口的进程”！
sudo lsof -nP -u app -i :8080
```

必须加上 **`-a`**（AND）才能真正求出交集：

```bash
# 正确写法：只查 app 用户占用 8080 端口的记录
sudo lsof -nP -a -u app -i :8080

# 只查指定 PID 下硬链接数为 0 的已删文件
sudo lsof -nP -a -p 14820 +L1
```

当服务报 `Too many open files`（`EMFILE`）而 `ulimit -n` 看似不低时，可以用 `lsof` 快速按文件类型（第 5 列 `TYPE`：`REG`、`IPv4`、`unix`、`FIFO`、`a_inode` 等）汇总该进程到底漏了哪种句柄：

```bash
sudo lsof -nP -p 14820 | awk 'NR>1 {print $5}' | sort | uniq -c | sort -nr
```

实测输出格式示例（左列为该类型句柄数量，右列为 `TYPE`）：

```text
     18 REG
      7 IPv4
      4 FIFO
      3 DIR
      2 CHR
```

一旦发现 `IPv4` 或 `FIFO` 数量异常飙升，就能立刻区分是短连接/后端连接没 `close()`，还是管道/`eventfd` 泄露。

### 3. 解除 `umount: target is busy`

插入 U 盘或迁移挂载点时遇到 `umount /mnt/data` 提示设备忙，先用挂载点或目录扫描找出是谁占着目录（哪怕某个终端只是 `cd` 进去了，也会在 `FD` 列显示 `cwd`）：

```bash
sudo lsof -nP +f -- /mnt/data
```

常见占用包括：`cwd`（某个 Shell 或进程把当前工作目录停在里面）、`txt`（正在从里面跑某个二进制程序）和 `3w`（仍在写日志）。确认进程并切换目录或正常停止后即可顺利卸载。

---

## 四、 易错点与排坑备忘

> [!WARNING]
> **非 `root` 用户执行 `lsof` 会静默跳过其他用户的进程。**
> `lsof` 需要读取每个进程的 `/proc/<pid>/fd` 与 `/proc/<pid>/maps`。普通用户运行 `lsof -i :80` 或 `lsof +L1` 时，内核权限检查会挡掉其他用户（包括 `root`、systemd 服务、数据库账号）拥有的进程，`lsof` 往往直接输出为空而不报错。排查系统服务、端口和磁盘空间占用时，记得加 `sudo`。

{{< accordion mode="collapse" separated="true" >}}
{{< accordionItem title="1. 漏加 -nP 导致命令卡顿十几秒甚至超时" open="true" >}}
默认 `lsof` 会尝试对每个网络套接字做 DNS 反向解析，并把端口号查 `/etc/services` 转成服务名；在大连接数机器上会非常慢，且不利于按数字端口 grep。排障时固定加上 `-nP`（不反查主机名、不翻译端口名）。
{{< /accordionItem >}}
{{< accordionItem title="2. +D 遍历极慢且漏已删文件，而 +f -- 必须传真实挂载点" >}}
`lsof +D /var` 会先递归扫描磁盘目录下的每一个现存路径并比对打开表，面对百万文件目录会拉高 I/O，而且已 `unlink` 的文件早已不在目录树里。要按整块文件系统查占用和已删句柄，先用 `df -h <目录>` 确认真实挂载点，再用 `sudo lsof -nP +f -- <真实挂载点>`（传入普通子目录会报错 `not a file system`）。
{{< /accordionItem >}}
{{< accordionItem title="3. 误以为 lsof +L1 能覆盖一切空间未释放" >}}
实测如上所示，进程若对文件做完 `mmap` 就关闭 `fd` 再 `unlink`，该页映射在 `lsof` 中体现为 `FD: DEL` 且 `NLINK` 为空，`+L1` 匹配不到。查 `/dev/shm` 或共享缓存时，用 `lsof /dev/shm` 或同时过滤 `DEL` 才不会漏网。
{{< /accordionItem >}}
{{< accordionItem title="4. 遇到 WARNING: can't stat() ... 不必惊慌" >}}
现代 Linux 上常挂有仅供容器运行时、FUSE 或系统固件用的虚拟文件系统（如 `efivarfs`、只读 overlay），`lsof` 遍历挂载表时可能无权 `stat()` 并打印提示。若已知某些挂死风险较高的网络文件系统（如异常 NFS）卡住 `lsof`，可加 `-b` 跳过可能阻塞的内核调用。
{{< /accordionItem >}}
{{< /accordion >}}

需要对照磁盘与目录统计原理时，见 [df 与 du 命令指南](/posts/linux-cmd-df-du/)；如果问题聚焦于共享内存、套接字或句柄上限，可配合阅读 [Linux IPC 进程间通信专题](/posts/linux-ipc/)、[ss 命令指南](/posts/linux-cmd-ss/) 与 [ulimit 命令指南](/posts/linux-cmd-ulimit/)；若想从系统调用层面追踪文件打开与即时 `unlink` 瞬间，可继续查看：

{{< article link="/posts/linux-cmd-strace/" showSummary=true >}}

[^1]: 参见 `lsof(8)`：`+f -- <path>` 强制把参数作为文件系统挂载点解析；若目标目录（如许多单分区主机上的 `/var`）本身不是独立挂载点，需先通过 `df -h <目录>` 查出其所在的实际挂载点（如 `/`）。
