---
title: "df 与 du 命令指南"
date: 2026-12-07
lastmod: 2026-12-10
description: "Linux 磁盘与文件系统空间排查工具 df 与 du 的常用场景与命令速查，涵盖 statvfs 文件系统账本与目录树遍历的核心差异、/dev/shm tmpfs 按需占用、已删未释放文件、挂载点遮挡以及稀疏文件排查实战。"
summary: "df 与 du 命令指南：梳理 statvfs 块账本与目录树递归统计的口径差异，拆解“df 显示满但 du 很小”的四类常见根因、/dev/shm 按需内存机制以及 truncate 清理的风险边界。"
tags: ["Linux", "命令行", "文件系统", "磁盘排查", "问题排查"]
categories: ["学习笔记"]
series: ["linux-commands"]
series_order: 10
slug: "linux-cmd-df-du"
draft: false
showTableOfContents: true
showZenMode: true
---

`df`（Disk Free）和 `du`（Disk Usage）都用来看存储空间占用，但两者询问的对象完全不同：`df` 向挂载点背后的文件系统（`statvfs()`）查整卷的块和 inode 总账，`du` 则从指定目录出发逐层遍历当前可见的文件名，把各文件的已分配块数累加起来。一旦目录树里“看得到的文件”和文件系统底层“还没回收的块”出现偏差，两者的统计结果就会拉开差距。

{{< badge >}}GNU coreutils{{< /badge >}} {{< badge >}}statvfs / ext4 / tmpfs{{< /badge >}}

---

## 一、 常用在什么地方

| 典型场景 | 解决的问题 | 常见配合工具 |
| :--- | :--- | :--- |
| **磁盘或内存盘告急定界** | 确认是整块分区、`/dev/shm` 内存盘满，还是 inode 数量耗尽（`-i`） | `lsblk`、`mount` |
| **定位大目录与大文件** | 从 `/var`、`/home` 逐级下钻，按人类可读体积倒序找出最占空间的目录 | `sort -hr`、`head` |
| **排查 `df` 很大但 `du` 很小** | 判断空间卡在已 `unlink` 未释放句柄、挂载点遮挡，还是文件系统保留块 | `lsof`、`/proc/<pid>/fd` |
| **核对逻辑大小与实际占块** | 区分稀疏文件（`ls -l` 很大、`du` 极小）和硬链接被重复计算的情况 | `ls -lh`、`stat` |

理解排查思路前，先对照两者的统计口径差异：

<figure class="not-prose my-6">
<svg class="w-full h-auto" viewBox="0 0 820 382" role="img" aria-label="df 通过 statvfs 读取整卷块与 inode 账本，du 仅遍历可见目录树累加已分配块，两者在已删未释放、挂载点遮挡和保留块上的统计口径对照图" xmlns="http://www.w3.org/2000/svg">
  <style>
    .df1 { font-family: ui-sans-serif, system-ui, -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, "Noto Sans SC", sans-serif; }
    .df1 .t-head  { font-size: 15px; font-weight: 700; fill: rgb(var(--color-neutral-800)); }
    .df1 .t-lbl   { font-size: 13.5px; font-weight: 600; fill: rgb(var(--color-neutral-800)); }
    .df1 .t-sub   { font-size: 12px; fill: rgb(var(--color-neutral-500)); }
    .df1 .t-code  { font-size: 13px; font-weight: 700; font-family: ui-monospace, SFMono-Regular, Menlo, Consolas, monospace; fill: rgb(var(--color-neutral-800)); }
    .df1 .t-b     { font-size: 12px; font-weight: 600; fill: #2563eb; }
    .df1 .t-g     { font-size: 12px; font-weight: 600; fill: #059669; }
    .df1 .c-panel { fill: rgba(var(--color-neutral-200), 0.25); stroke: rgb(var(--color-neutral-300)); stroke-width: 1.2; }
    .df1 .c-blue  { fill: rgba(59, 130, 246, 0.14); stroke: #2563eb; stroke-width: 1.5; }
    .df1 .c-green { fill: rgba(16, 185, 129, 0.14); stroke: #059669; stroke-width: 1.5; }
    .df1 .c-red   { fill: rgba(239, 68, 68, 0.13);  stroke: #dc2626; stroke-width: 1.5; }
    .df1 .c-amber { fill: rgba(245, 158, 11, 0.16); stroke: #d97706; stroke-width: 1.5; }
    .df1 .c-violet{ fill: rgba(139, 92, 246, 0.14); stroke: #7c3aed; stroke-width: 1.5; }
    .df1 .line-b  { stroke: #2563eb; stroke-width: 1.8; fill: none; }
    .df1 .line-g  { stroke: #059669; stroke-width: 1.8; fill: none; }
    html.dark .df1 .t-head  { fill: rgb(var(--color-neutral-100)); }
    html.dark .df1 .t-lbl   { fill: rgb(var(--color-neutral-100)); }
    html.dark .df1 .t-sub   { fill: rgb(var(--color-neutral-400)); }
    html.dark .df1 .t-code  { fill: rgb(var(--color-neutral-100)); }
    html.dark .df1 .t-b     { fill: #60a5fa; }
    html.dark .df1 .t-g     { fill: #34d399; }
    html.dark .df1 .c-panel { fill: rgba(var(--color-neutral-800), 0.35); stroke: rgb(var(--color-neutral-700)); }
    html.dark .df1 .c-blue  { fill: rgba(59, 130, 246, 0.22); stroke: #60a5fa; }
    html.dark .df1 .c-green { fill: rgba(16, 185, 129, 0.22); stroke: #34d399; }
    html.dark .df1 .c-red   { fill: rgba(239, 68, 68, 0.22);  stroke: #f87171; }
    html.dark .df1 .c-amber { fill: rgba(245, 158, 11, 0.22); stroke: #fbbf24; }
    html.dark .df1 .c-violet{ fill: rgba(139, 92, 246, 0.24); stroke: #a78bfa; }
    html.dark .df1 .line-b  { stroke: #60a5fa; }
    html.dark .df1 .line-g  { stroke: #34d399; }
  </style>
  <defs>
    <marker id="df1-arr-b" viewBox="0 0 10 10" refX="8" refY="5" markerWidth="6" markerHeight="6" orient="auto"><path d="M1,1 L9,5 L1,9 z" fill="#3b82f6"/></marker>
    <marker id="df1-arr-g" viewBox="0 0 10 10" refX="8" refY="5" markerWidth="6" markerHeight="6" orient="auto"><path d="M1,1 L9,5 L1,9 z" fill="#10b981"/></marker>
  </defs>
  <g class="df1">
    <text x="410" y="26" text-anchor="middle" class="t-head">df（statvfs 整卷账本）与 du（目录树遍历）统计口径对照</text>
    <rect x="18" y="54" width="232" height="112" rx="8" class="c-green"/>
    <text x="134" y="84" text-anchor="middle" class="t-code">du -sh &lt;目录&gt;</text>
    <text x="134" y="109" text-anchor="middle" class="t-sub">递归遍历目录项并调 fstatat()</text>
    <text x="134" y="131" text-anchor="middle" class="t-sub">只累加可见路径的 st_blocks</text>
    <text x="134" y="151" text-anchor="middle" class="t-sub">同挂载内硬链接默认去重</text>
    <rect x="18" y="218" width="232" height="122" rx="8" class="c-blue"/>
    <text x="134" y="248" text-anchor="middle" class="t-code">df -h &lt;挂载点&gt;</text>
    <text x="134" y="273" text-anchor="middle" class="t-sub">调 statvfs() 查文件系统超级块</text>
    <text x="134" y="295" text-anchor="middle" class="t-sub">统计所有尚未归还给系统的块</text>
    <text x="134" y="317" text-anchor="middle" class="t-sub">涵盖已删未释放、遮挡与保留块</text>
    <rect x="342" y="46" width="460" height="320" rx="10" class="c-panel"/>
    <text x="572" y="69" text-anchor="middle" class="t-lbl">底层文件系统实际空间组成（同一挂载卷视角）</text>
    <rect x="360" y="82" width="424" height="58" rx="8" class="c-green"/>
    <text x="572" y="105" text-anchor="middle" class="t-lbl">1. 正常可见文件（nlink ≥ 1）</text>
    <text x="572" y="126" text-anchor="middle" class="t-sub">df 计入 · du 计入（默认按 st_blocks 统计，非逻辑大小）</text>
    <rect x="360" y="152" width="424" height="58" rx="8" class="c-red"/>
    <text x="572" y="175" text-anchor="middle" class="t-lbl">2. 已 unlink 但仍被打开或 mmap（nlink = 0）</text>
    <text x="572" y="196" text-anchor="middle" class="t-sub">进程 fd / VMA 仍引用 inode：df 计入 · du 与 ls 看不到</text>
    <rect x="360" y="222" width="424" height="58" rx="8" class="c-amber"/>
    <text x="572" y="245" text-anchor="middle" class="t-lbl">3. 被子挂载点遮挡的原目录文件</text>
    <text x="572" y="266" text-anchor="middle" class="t-sub">挂载新设备后 du 转向新卷，原目录文件仍占父分区 df</text>
    <rect x="360" y="292" width="424" height="58" rx="8" class="c-violet"/>
    <text x="572" y="315" text-anchor="middle" class="t-lbl">4. 元数据与 root 保留块（如 ext4 默认 5%）</text>
    <text x="572" y="336" text-anchor="middle" class="t-sub">不属任何普通目录：解释 Used + Avail &lt; Size</text>
    <line x1="250" y1="111" x2="355" y2="111" class="line-g" marker-end="url(#df1-arr-g)"/>
    <text x="296" y="100" text-anchor="middle" class="t-g">只算第 1 项</text>
    <line x1="250" y1="279" x2="337" y2="279" class="line-b" marker-end="url(#df1-arr-b)"/>
    <text x="296" y="268" text-anchor="middle" class="t-b">整卷 1–4 项</text>
  </g>
</svg>
</figure>

---

## 二、 最常用的命令速查

`df` 和 `du` 虽常成对出现，但部分同名短选项含义并不相同（例如 `-H` 在 `df` 中等价 `--si`，在 GNU `du` 中则是跟随命令行符号链接），先逐个分清两者的单选项再组合使用。

### 1. 常用单个选项

| 命令与选项                     | 作用说明                                           | 单选项最简示例                         |
| :----------------------------- | :------------------------------------------------- | :------------------------------------- |
| `df -h` / `--human-readable`   | 以 1024 进制（KiB / MiB / GiB）显示各挂载点容量    | `df -h`                                |
| `df -H` / `--si`               | 以 1000 进制（KB / MB / GB）显示容量               | `df -H`                                |
| `df -T` / `--print-type`       | 额外打印文件系统类型（`ext4`、`btrfs`、`tmpfs` 等） | `df -T`                                |
| `df -i` / `--inodes`           | 查看 inode 总数、已用量与使用率，而非磁盘块        | `df -i`                                |
| `df -t <类型>` / `-x <类型>`   | 只显示（`-t`）或排除（`-x`）指定文件系统类型       | `df -x tmpfs`                          |
| `du -s` / `--summarize`        | 只输出每个参数的总计体积，不展开子目录明细         | `du -s /var/log`                       |
| `du -h` / `--human-readable`   | 以 1024 进制单位输出体积（1000 进制用 `--si`）     | `du -h /var/log`                       |
| `du -x` / `--one-file-system`  | 仅统计当前文件系统内目录，跳过其他挂载点           | `du -x /`                              |
| `du -d <N>` / `--max-depth=<N>` | 限制递归展开的最大目录层级（`0` 等价 `-s`）       | `du -d 1 /var`                         |
| `du --apparent-size`           | 统计文件表观逻辑长度（`st_size`）而非实际占块      | `du --apparent-size sparse.img`        |
| `du -l` / `--count-links`      | 对同一 inode 的硬链接重复计数（默认去重只算一次）  | `du -l dir1 dir2`                      |
| `du -a` / `--all`              | 除目录外，连同单个普通文件的体积也逐一列出         | `du -a ./logs`                         |

### 2. 高频组合速查

| 常用命令 | 作用 | 典型场景 |
| :--- | :--- | :--- |
| `df -hT` | 以 1024 进制单位（`-h`）列出各挂载点容量及文件系统类型（`-T`） | 快速确认哪个分区、`tmpfs` 或 `overlay` 用量偏高 |
| `df -h /var/log` | 只查看指定路径所在的那一个挂载点 | 排查报错目录到底落在根分区还是独立挂载卷上 |
| `df -ih` | 以易读单位查看 inode 总数、已用量和占比 | 磁盘空间还有富余却报 `No space left on device` |
| `du -sh *` | 分别汇总当前目录下每个非隐藏子项的总占用（含隐藏目录改用 `du -xh -d 1 .`） | 进到目标目录后快速找出谁是大户 |
| `du -xh --max-depth=1 / \| sort -hr` | 限定单文件系统（`-x`）、只看一层子目录并按体积降序排列 | 从根目录自顶向下定位磁盘大户（避免扫进 `/proc`、`/sys`） |
| `du -sh --apparent-size <file>` | 汇总文件表观逻辑大小而非实际占用的物理块 | 对照检查稀疏文件（Sparse File）或压缩文件系统上的文件 |
| `du -shl dir1 dir2` | 允许对相同 inode 的硬链接重复计数并汇总 | 核对硬链接快照各自单独落盘时的体积 |

---

## 三、 高频实战组合

### 1. `/dev/shm` 显示用了 54M，`du` 和 `ls -lh` 却只看到 96K

在桌面环境或跑共享内存服务的主机上，经常会遇到下面这种前后“矛盾”的输出：

```bash
df -h /dev/shm/
du -h /dev/shm/
ls -lh /dev/shm/
```

实测输出：

```text
Filesystem      Size  Used Avail Use% Mounted on
tmpfs            24G   54M   24G   1% /dev/shm

0	/dev/shm/app-session/sub
0	/dev/shm/app-session
96K	/dev/shm/

total 96K
drwxr-xr-x. 3 app app  60 Dec  6 15:50 app-session/
-rw-------. 1 app app 84K Dec  6 15:48 runtime_rootless_lock
-rw-r-----. 1 app app 4.0K Dec 6 15:04 shm-wait-1000
-rw-r-----. 1 app app 4.0K Dec 6 15:04 shm-wait-1001
-rw-rw-rw-. 1 app app 4.0K Dec 6 15:04 shm-wait-11
```

两边都没有算错，差异完全来自统计方式：

- **`du -h /dev/shm/`**（96K）：沿着目录树可见文件逐个统计分配块。因为目录下所有可见文件的块加起来正好按页对齐为 `96K`，所以只汇报 `96K`。`ls -lh` 第一行的 `total 96K` 统计的也是当前目录可见项占用的块总和。
- **`df -h /dev/shm/`**（54M）：通过 `statvfs()` 读取 `tmpfs` 超级块账本。只要某个进程先创建并打开了 `/dev/shm/xxx`（或者做了 `mmap()` 内存映射），随后又调用 `unlink()` / `shm_unlink()` 把目录项抹掉，文件名就会从目录树里消失，但内核的 `inode` 引用计数（`i_count`）或进程页表映射还没有归零，那部分页框就不会归还——`54M` 里绝大部分正是这类**已删未释放**的匿名共享内存区域。

顺带可以记两条与 `tmpfs` 相关的常识：
1. **`Size: 24G` 并不代表预占了 24 GiB 物理内存**：Linux 默认把 `/dev/shm` 这类 `tmpfs` 的容量上限设为物理内存的一半（`size=50%`，例如 48 GiB 内存的主机默认上限就是 `24G`），但它**按实际写入按需分配页框**，当前真正吃掉的内存只有 `Used` 那一栏的 `54M`（内存紧张时部分 `tmpfs` 页还会被换出到 Swap）。
2. **`memfd_create` 创建的匿名共享内存不算在 `/dev/shm` 上**：现代浏览器（如新版 Chromium）或 Wayland 客户端大量改用 `memfd_create()`，它挂在内核内部的匿名 `shm` 文件系统里，不会出现在 `df /dev/shm` 中，而是直接反映在 `/proc/meminfo` 的 `Shmem` 字段里；只有显式在 `/dev/shm` 建文件后再 `shm_unlink()`（或进程异常退出残留）才会推高 `df /dev/shm`。

### 2. 磁盘报 100% 满：四步区分到底卡在哪里

当 `df` 显示某个挂载点已满或接近 100%，按下面顺序排查可以避开大部分误判：

{{< mermaid >}}
flowchart TB
    Start(["df -h 显示分区接近或达到 100%"]) --> CheckInode{"df -i 查看 inode 使用率是否 100%？"}
    CheckInode -->|是| InodeFull["存在海量小文件或空文件占满 inode<br>逐层定位目录内文件数并归档清理"]
    CheckInode -->|否| RunDu["加 -x 限制单文件系统跑<br>du -xh --max-depth=1 /挂载点"]
    RunDu --> Compare{"du 汇总与 df Used 基本接近？"}
    Compare -->|接近| NormalFull["定位可见大文件或大目录<br>结合 logrotate / journalctl 安全清理"]
    Compare -->|明显偏小| CheckLsof["查已删但仍被 fd/mmap 持有的文件<br>sudo lsof -nP /挂载点 等定位 DEL / deleted"]
    CheckLsof --> FoundDeleted{"能找到大量 DEL / deleted 条目？"}
    FoundDeleted -->|是| ReleaseHandle["重启/reload 目标进程关闭句柄<br>或评估是否可按安全边界截断"]
    FoundDeleted -->|否| CheckShadow["mount --bind 只读回挂父分区核对挂载点遮挡<br>并核查 Btrfs 快照及 ext4 保留块"]

    classDef hw stroke:#f59e0b,stroke-width:2px
    classDef idx stroke:#2563eb,stroke-width:2px
    classDef ok stroke:#10b981,stroke-width:2px
    classDef fault stroke:#ef4444,stroke-width:2px
    class Start,CheckInode,Compare,FoundDeleted hw
    class RunDu,CheckLsof idx
    class NormalFull,ReleaseHandle ok
    class InodeFull,CheckShadow fault
{{< /mermaid >}}

其中**挂载点遮挡**（Mount Shadowing）最容易被忽略：假设程序先前把 30 GB 数据写到了 `/mnt/data`，后来运维把新硬盘挂到了 `/mnt/data` 上。挂载后，所有 `du` 扫描 `/mnt/data` 都只会进入新硬盘（比如只有 1 GB），但旧硬盘被新挂载盖住的那 30 GB 文件既没被删除也无法通过常规路径访问，依然牢牢占着根分区 `/` 的 `df` 空间。下面把只读 `--bind` 核查遮挡和常见文件系统特殊占用放在一起对照：

{{< tabs >}}
{{< tab label="绕开挂载点遮挡（只读 --bind）" >}}
```bash
sudo mkdir -p /mnt/root_view
sudo mount --bind / /mnt/root_view
sudo mount -o remount,bind,ro /mnt/root_view
sudo du -sh /mnt/root_view/mnt/data

# 看清之后及时卸载清理
sudo umount /mnt/root_view
sudo rmdir /mnt/root_view
```
{{< /tab >}}
{{< tab label="核查 ext4 保留块与 Btrfs 真实分配" >}}
```bash
# 查看 ext4 卷为 root 保留的块数（默认约 5%）
sudo tune2fs -l /dev/nvme0n1p2 | grep -E "Block count|Reserved block count"

# Btrfs 使用写时复制与独立元数据块组，比传统 df 更准的是 btrfs filesystem 命令
sudo btrfs filesystem df /
sudo btrfs filesystem usage /
```
{{< /tab >}}
{{< /tabs >}}

### 3. 稀疏文件与硬链接带来的“反向错觉”

有时候看起来反过来了：`ls -lh` 显示某个镜像或 core 文件有几百 MB 甚至几十 GB，但 `du -h` 看出来却只有 0 字节或几 KB。这通常是因为文件里包含大量未真正写过数据的**稀疏空洞（Sparse Hole）**：

```bash
truncate -s 100M /tmp/sparse.img
ls -lh /tmp/sparse.img
du -h /tmp/sparse.img
du -h --apparent-size /tmp/sparse.img
```

实测输出：

```text
-rw-rw-r--. 1 dev dev 100M Dec  7 21:16 /tmp/sparse.img
0	/tmp/sparse.img
100M	/tmp/sparse.img
```

`du` 默认汇报的是内核实际分配出去的磁盘块（`st_blocks * 512`），只有在加上 `--apparent-size`（或 `-b`）时才按逻辑长度（`st_size`）统计。复制或打包含稀疏空洞的镜像时注意工具默认差异：GNU `cp` 默认按 `--sparse=auto` 尽量保留空洞，而 `tar` 默认会把空洞展开成实实在在的零字节，需要显式加 `-S`（`--sparse`）才能保留稀疏特性。

> [!TIP]- 补充：带隐藏目录时的目录汇总写法
> 在目录内运行 `du -sh *` 时，Shell 通配符 `*` 默认不会匹配 `.git`、`.cache` 等以 `.` 开头的隐藏目录，容易漏掉真正的空间大户。在当前目录下更稳妥的写法是 `du -xh -d 1 . | sort -hr`。

---

## 四、 易错点与排坑备忘

> [!WARNING]
> **磁盘满时别直接 `rm -f` 正在写入的大日志，也别对任意 `/proc/<pid>/fd/<fd>` 盲目执行 `truncate -s 0`。**
> 1. 对正在被进程写入的日志直接 `rm`，只是删掉了目录项，句柄未关闭前空间根本不会释放，还让原本能直接用路径定位的文件变成只能靠 `lsof` 找的 `(deleted)` 句柄。规范做法是触发进程重新打开日志（`systemctl reload`、发 `SIGUSR1` 或用 `logrotate`），或者对 `systemd` 日志改用 `journalctl --vacuum-size`。
> 2. 如果不得不用 `sudo truncate -s 0 /proc/<pid>/fd/<fd>` 应急释放空间，必须先分清场景：
>    - 若目标文件是进程以**不带 `O_APPEND`** 的方式打开并持续写入的，进程在内核里的文件偏移量仍停在原先的 `50G` 位置；清零后虽然瞬间回收了旧块，但进程下一次 `write()` 会直接在 50G 偏移处继续落盘，文件立刻重新变成一个表观 `50G` 的稀疏文件。
>    - **严禁对正被 `mmap` 映射的文件（例如 `/dev/shm` 共享内存或内存映射索引/数据库文件）做 `truncate -s 0`**——把底层文件长度截短到映射范围之外，进程一读写对应内存页就会直接触发 **`SIGBUS` 崩溃**。

{{< accordion mode="collapse" separated="true" >}}
{{< accordionItem title="1. 跑 du 统计全盘空间忘记加 -x" open="true" >}}
`du -sh /` 会一并走进 `/proc`、`/sys`、`/dev/shm` 和外接挂载盘，不仅拖慢扫描速度，还可能因为 `/proc/kcore` 等虚拟文件误以为系统装满了内存文件。查单个分区务必加 `-x`（`--one-file-system`）。
{{< /accordionItem >}}
{{< accordionItem title="2. df 里 Used + Avail 小于 Size，而且 Used 还没到 Size 就显示 100%" >}}
ext4 等文件系统默认会为 `root`（与关键系统服务）保留 **5%** 的磁盘块（可用 `tune2fs -l` 查看 `Reserved block count`）。普通用户把 `Avail` 写到 `0` 时就会遇到 `ENOSPC`；由于 GNU `df` 的 `Use%` 按非特权用户总量 `ceil(Used / (Used + Avail) * 100)` 计算，此时 `Use%` 会直接显示 **`100%`**，尽管 `Used` 仍只占整卷 `Size` 的约 `95%`（其余 `5%` 为 root 保留块）。
{{< /accordionItem >}}
{{< accordionItem title="3. 普通用户跑 du 遇到 Permission denied 导致少算体积" >}}
`du` 进不去无读权限的子目录时会直接报错并跳过统计，排查系统分区占用（如 `/var/lib/docker`、`/var/log`）时应使用 `sudo du`。
{{< /accordionItem >}}
{{< accordionItem title="4. 混淆 1024 进制（-h）与 1000 进制（--si），以及 du -H 的不同含义" >}}
`df -h` 与 `du -h` 使用 `1024` 为底（简写作 `G`/`M` 实际按 `GiB`/`MiB` 算），`--si` 使用 `1000` 为底；注意只有 `df -H` 等价于 `--si`，在 GNU `du` 中 `-H` 等价于 `--dereference-args`（跟随命令行传入的符号链接），并不会切换进制。核对硬盘标称容量或云监控字节数时统一用 `--si` 更不易踩坑。
{{< /accordionItem >}}
{{< /accordion >}}

当 `df` 与 `du` 出现差值、需要进一步追踪是哪个进程锁住了 `(deleted)` / `DEL` 句柄或共享内存时，可配套查阅 [lsof 命令指南](/posts/linux-cmd-lsof/)；有关 `shm_open`、`shm_unlink`、`ftruncate` 与 `SIGBUS` 的底层机制，见 [Linux IPC 进程间通信专题](/posts/linux-ipc/)；关于系统日志占用清理，可参考 [journalctl 命令指南](/posts/linux-cmd-journalctl/)[^1]。

{{< article link="/posts/linux-cmd-lsof/" showSummary=true >}}

[^1]: GNU `coreutils` `df` 的 `Use%` 采用 `ceil(Used / (Used + Avail) * 100)` 公式（基于 `statvfs` 的 `f_bavail` 而非 `f_bfree`），因此在 ext4 等存在 root 保留块的文件系统上，普通用户可用空间耗尽（`Avail = 0`）时 `Use%` 即为 `100%`。
