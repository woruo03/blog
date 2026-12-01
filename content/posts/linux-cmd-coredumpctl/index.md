---
title: "coredumpctl 命令指南"
date: 2026-11-30
lastmod: 2026-11-30
description: "systemd-coredump 管理工具 coredumpctl 的常用场景与命令速查，涵盖崩溃记录检索、一键启动 GDB 分析、导出 Core 文件、状态字段解读以及配额与容器踩坑。"
summary: "coredumpctl 命令指南：梳理 systemd-coredump 管道接管机制、list/info/debug/dump 常用操作、COREFILE 状态含义与容器环境注意事项。"
tags: ["Linux", "命令行", "systemd", "Core Dump", "问题排查"]
categories: ["学习笔记"]
series: ["linux-commands"]
series_order: 5
slug: "linux-cmd-coredumpctl"
draft: false
showTableOfContents: true
showZenMode: true
---

`coredumpctl` 是 `systemd-coredump` 配套的命令行前端，用来查询、检视、导出并直接调试由系统集中归档的 Core Dump。在 Fedora、RHEL、Arch 及新版 Ubuntu/Debian 上，程序崩溃后当前目录常常找不到 `core` 文件，正是因为它被 `systemd-coredump` 接管到了统一仓库里。

---

## 一、 常用在什么地方

| 典型场景                   | 解决的问题                                                           | 常见配合工具                             |
| :------------------------- | :------------------------------------------------------------------- | :--------------------------------------- |
| **定位失踪的 Core 文件**   | 程序段错误退出但当前目录无 `core`，确认系统是否已集中归档            | `ulimit`、`/proc/sys/kernel/core_pattern` |
| **快速预览崩溃摘要与栈帧** | 无需打开 GDB，直接查看崩溃信号、PID、Build-ID 与自动解析的简短堆栈   | `journalctl`                             |
| **一键拉起 GDB 事后分析**  | 自动解压归档并匹配原始二进制启动 GDB，省去手动找路径与解压步骤       | `gdb`                                    |
| **导出 Core 文件跨机分析** | 生产机缺少源码或调试工具，将压缩归档还原为标准 `.core` 文件拷回调试机 | `objcopy`、`scp`、`gdb`                  |

只要 `/proc/sys/kernel/core_pattern` 以 `|.../systemd-coredump` 开头，内核就会把崩溃内存镜像通过管道直接送进 `systemd-coredump` 压缩落盘，同时把元数据与简要调用栈写入 `journald`：

{{< mermaid >}}
flowchart TB
    Crash(["进程收到 SIGSEGV / SIGABRT 等信号"]) --> Limit{"LimitCORE > 0？"}
    Limit -->|为 0| Skip["内核跳过转储，无 Core 文件"]
    Limit -->|允许转储| Pattern{"core_pattern 以<br/>|.../systemd-coredump 开头？"}
    Pattern -->|否（普通路径模板）| File["直接按路径写入磁盘 core 文件"]
    Pattern -->|是（管道接管）| Daemon["systemd-coredump 接收镜像"]
    Daemon --> Store["压缩存入 /var/lib/systemd/coredump/<br/>元数据与简要栈帧写入 journald"]
    Store --> Ctl["coredumpctl list / info / debug / dump"]

    classDef hw stroke:#f59e0b,stroke-width:2px
    classDef idx stroke:#2563eb,stroke-width:2px
    classDef ok stroke:#10b981,stroke-width:2px
    classDef fault stroke:#ef4444,stroke-width:2px
    class Crash,Limit,Pattern hw
    class Daemon,Store,File idx
    class Ctl ok
    class Skip fault
{{< /mermaid >}}

---

## 二、 最常用的命令速查

| 常用命令                                        | 作用                                                       | 典型场景                         |
| :---------------------------------------------- | :--------------------------------------------------------- | :------------------------------- |
| `coredumpctl list`（或加 `-r` 倒序）            | 列出历史崩溃记录（时间、PID、信号、状态与可执行文件路径）  | 确认目标程序是否留有可用 Core    |
| `coredumpctl list myapp`（或 `-S "1 hour ago"`） | 按程序名、PID 或时间范围筛选崩溃记录                       | 崩溃记录很多时精准定位某次事故   |
| `coredumpctl info -1`（或 `info <pid>`）        | 显示最近一次或指定 PID 的崩溃详情、Build-ID 与简要调用栈   | 不启 GDB 先快速判断崩溃位置      |
| `coredumpctl debug`（或兼容别名 `gdb`）         | 解压最近一次 Core 并自动加载对应二进制启动 GDB             | 本机一键进入交互式事后分析       |
| `coredumpctl debug <pid> -A "-ex 'bt full'"`    | 向底层 GDB 传递额外参数（支持配合 `-batch` 非交互导出堆栈） | 脚本化批量抓取崩溃调用栈         |
| `coredumpctl dump <pid> -o app.core`            | 将压缩后的归档解压导出为独立的标准 Core 文件               | 打包传回带 `.debug` 符号的调试机 |

---

## 三、 高频实战组合

### 1. 崩溃后快速定位三步法

```bash
# 1. 按最新倒序查看最近 10 条崩溃记录
coredumpctl list -r -n 10

# 2. 查看最近一次崩溃详情（无需手动解压即可先看简要栈帧和 Build-ID）
coredumpctl info -1

# 3. 确认需要细查变量时，一键拉起 GDB（也可按 PID 指定：coredumpctl gdb 4821）
coredumpctl debug -1
```

### 2. 导出生产机 Core 文件并在调试机还原

生产机往往不装 GDB 也不放源码，导出 Core 文件时同时记下 `coredumpctl info` 里的可执行文件路径和 Build-ID，带回测试机配合对应版本的 `.debug` 符号文件启动 GDB 分析：

```bash
# 在故障机导出完整 core 文件
coredumpctl dump <pid> -o myapp.core

# 在调试机结合同版本二进制与 .debug 符号启动 GDB
gdb -s myapp.debug -e myapp -c myapp.core
```

独立 `.debug` 符号剥离与进入 GDB 后的调用栈排查命令，可直接查看配套的两篇命令指南：

{{< article link="/posts/linux-cmd-objcopy/" showSummary=true >}}

{{< article link="/posts/linux-cmd-gdb/" showSummary=true >}}

---

## 四、 易错点与排坑备忘

1. **读懂 `coredumpctl list` 的 `COREFILE` 状态列**：只有显示 **`present`** 才表示磁盘上留有完整 Core 文件；其余常见状态含义如下：
   - `missing`：元数据仍在 journal 里，但 `/var/lib/systemd/coredump/` 里的压缩文件已被配额清理或手动删掉；
   - `truncated`：进程内存映像超过了 `/etc/systemd/coredump.conf` 中的 `ProcessSizeMax` 或 `ExternalSizeMax` 限制，被截断保存；
   - `none`：当时 `Storage=none` 或进程 `LimitCORE=0`，没有落盘 Core 文件。
2. **大内存 C++ 服务注意核对截断上限**：旧版 systemd 中 `ProcessSizeMax` / `ExternalSizeMax` 常见默认值为 `2G`，新版 64 位 systemd 已放宽至 `32G`（具体以本机 `/usr/lib/systemd/coredump.conf` 和 `/etc/systemd/coredump.conf` 为准）。进程内存超过上限会被截断导致 GDB 无法完整还原堆栈，可在 `/etc/systemd/coredump.conf.d/custom.conf` 中按磁盘余量调大 `ProcessSizeMax`、`ExternalSizeMax` 与 `MaxUse`。
3. **容器内崩溃受宿主机 `core_pattern` 影响**：`/proc/sys/kernel/core_pattern` 在 Linux 中是全局内核参数（不随容器挂载命名空间隔离）。如果宿主机配置了 `|.../systemd-coredump`，容器内进程崩溃时会触发宿主机上的管道处理，容器内部目录往往看不到任何 `core` 文件。关于 Core Dump 与 GDB 还原调用栈的底层原理，可结合阅读 [C++ 问题排查专题](/posts/cpp-troubleshooting/)。
