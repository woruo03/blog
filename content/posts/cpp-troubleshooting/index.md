---
title: "C++ 问题排查专题"
date: 2026-11-30
lastmod: 2026-12-18
description: "持续整理的 C++ 问题排查笔记，涵盖 Linux 程序崩溃定位（信号与内核日志、Core Dump、GDB、ASan/UBSan）、内存泄漏检测工具选型（Valgrind、LSan、堆剖析与 eBPF），以及排查流程与 RAII 防漏盲区。"
summary: "C++ 问题排查专题笔记，按崩溃定位、内存泄漏检测、线上线下排查流程与源码预防的顺序梳理 Linux 下常用诊断工具、真实命令示例及常见误区。"
tags: ["cpp", "GDB", "Valgrind", "Core Dump", "内存泄漏", "问题排查"]
categories: ["学习笔记"]
series: ["cpp-notes"]
series_order: 5
slug: "cpp-troubleshooting"
draft: false
showTableOfContents: true
showZenMode: true
---

本篇整理 {{< badge >}}Linux{{< /badge >}} 环境下排查 C++ 程序崩溃与内存泄漏的常用方法、工具链用法（{{< badge >}}GDB{{< /badge >}} {{< badge >}}ASan / Valgrind{{< /badge >}} {{< badge >}}C++14+{{< /badge >}}）与常见盲区，按“崩溃定位 → 泄漏检测 → 排查流程 → 编码预防”顺序组织。

---

## 一、 Linux 程序崩溃定位

程序异常退出时，按“先看退出信号与系统日志 → 再看有没有 Core Dump → 最后决定离线分析还是复现调试”的顺序排查，能更快缩小范围。

### 1. 先查日志与崩溃信号

遇到程序退出，先确认两类信息：业务错误输出和内核 / 系统日志。很多程序崩溃前会把断言失败或异常信息写到标准错误（`stderr`）或日志文件；但如果是被内核直接终止（最典型的是内存耗尽触发 **OOM Killer**），进程连刷出缓冲区的机会都没有，也不会留下 Core Dump，此时只能从内核日志里找线索。

```bash
# 查看应用标准错误或业务日志末尾
tail -n 100 error.log

# 检查内核日志里是否有段错误（segfault）或 OOM Killer 强杀记录
dmesg -T | grep -iE 'killed process|oom|segfault|general protection'
journalctl -k --since "1 hour ago" | grep -iE 'killed process|oom|segfault'
```

在 Shell 中通过 `echo $?` 查看退出码时，若程序因未捕获信号终止，退出码通常为 **`128 + 信号编号`**：

| 信号              | 编号 / 退出码 | 是否默认生成 Core | 常见触发原因                                                   | 优先排查方向                                 |
| :---------------- | :------------ | :---------------- | :------------------------------------------------------------- | :------------------------------------------- |
| **`SIGSEGV`**     | `11` / `139`  | 是                | 解引用空指针 / 野指针、数组越界、写只读内存段、栈溢出          | 用 GDB 看崩溃帧指针值；怀疑踩内存优先上 ASan |
| **`SIGABRT`**     | `6` / `134`   | 是                | `assert` 失败、`std::terminate` 未捕获异常、glibc 检测到堆破坏 | 先看 `stderr` 报错行，再查调用栈确认触发点   |
| **`SIGBUS`**      | `7` / `135`   | 是                | 访问已截断的 `mmap` 映射区、特定架构下的非对齐访存             | 核对 `mmap` 文件大小与映射长度               |
| **`SIGFPE`**      | `8` / `136`   | 是                | 整数除以 0、`INT_MIN / -1` 溢出                                | 用 GDB 检查当前帧除数变量的取值来源          |
| **`SIGKILL`**     | `9` / `137`   | **否**            | 内核 OOM Killer 强杀或外部 `kill -9`（无法捕获、无 Core 文件） | 立刻查 `dmesg` / `journalctl -k`，转查内存   |

`dmesg` 与 `journalctl` 的常用过滤参数、跨重启回溯及排坑细节，见 Linux 命令专栏：

{{< article link="/posts/linux-cmd-dmesg/" showSummary=true >}}

{{< article link="/posts/linux-cmd-journalctl/" showSummary=true >}}

### 2. 崩溃排查路径总览

{{< mermaid >}}
flowchart TB
    Start(["程序异常退出 / 崩溃"]) --> Log["先查 stderr 日志、退出码与 dmesg / journalctl"]
    Log --> IsOOM{"是否为 OOM Killer<br/>（SIGKILL / 137）？"}
    IsOOM -->|是，无 Core Dump| MemPath["转入内存增长与泄漏排查<br/>（见第二、三章）"]
    IsOOM -->|否，SIGSEGV / SIGABRT 等| HasCore{"现场是否已有<br/>Core Dump？"}
    HasCore -->|有| Offline["匹配同版本带符号二进制<br/>gdb ./app core 离线分析"]
    HasCore -->|无| Repro{"能否在开发或测试<br/>环境稳定复现？"}
    Repro -->|能复现| Live["-g 编译用 GDB 现场复现<br/>怀疑越界 / UAF 优先开 ASan + UBSan"]
    Repro -->|难复现| Prep["开启 ulimit -c 与 core_pattern / coredumpctl<br/>补全关键日志，等待下次捕获"]

    classDef hw stroke:#f59e0b,stroke-width:2px
    classDef idx stroke:#2563eb,stroke-width:2px
    classDef ok stroke:#10b981,stroke-width:2px
    classDef fault stroke:#ef4444,stroke-width:2px
    class Start,IsOOM,HasCore,Repro hw
    class Log,Prep idx
    class Offline,Live ok
    class MemPath fault
{{< /mermaid >}}

### 3. 事后分析：开启并分析 Core Dump

Core Dump 是进程崩溃瞬间用户态内存、寄存器和各线程栈帧的完整快照。运维中常遇到“程序崩了但当前目录找不到 `core` 文件”，常见原因如下：

{{< accordion mode="collapse" separated="true" >}}
{{< accordionItem title="1. 资源上限为 0（ulimit -c / LimitCORE）" open="true" >}}
默认配置下 `ulimit -c` 往往是 `0`，内核不会落盘 Core 文件。当前终端测试需执行 `ulimit -c unlimited`；若由 `systemd` 托管服务，需要在对应 `.service` 文件的 `[Service]` 段加上 `LimitCORE=infinity`。
{{< /accordionItem >}}
{{< accordionItem title="2. 被 systemd-coredump 等管道接管" >}}
检查 `/proc/sys/kernel/core_pattern`。如果内容以 `|` 开头（例如 Fedora、Ubuntu 等现代发行版常见的 `|/usr/lib/systemd/systemd-coredump ...`），Core 文件不会生成在当前目录，而是交给系统统一归档，需要用 `coredumpctl` 查询和拉起 GDB。
{{< /accordionItem >}}
{{< accordionItem title="3. 路径权限或磁盘空间不足" >}}
如果 `core_pattern` 指向自定义目录（如 `/var/crash/core.%e.%p.%t`），要确认目录已创建、进程有写权限且剩余磁盘足够容纳整个进程内存映像。
{{< /accordionItem >}}
{{< /accordion >}}

```bash
# 1. 检查当前 shell 限制与内核转储规则
ulimit -c
cat /proc/sys/kernel/core_pattern

# 2. 若由 systemd-coredump 接管，直接列出并启动 GDB 分析最近一次崩溃
coredumpctl list
coredumpctl gdb <pid>

# 3. 若已有独立的 core 文件，配合同版本可执行文件加载
gdb ./myapp core
```

资源上限生效域差异（`limits.conf` vs `systemd` unit）以及 `coredumpctl` 的检索、导出与截断配额排查，见 Linux 命令专栏：

{{< article link="/posts/linux-cmd-ulimit/" showSummary=true >}}

{{< article link="/posts/linux-cmd-coredumpctl/" showSummary=true >}}

之所以 `gdb ./myapp core` 必须同时传入可执行文件和 Core 文件，是因为 Core Dump 里只存了崩溃瞬间的裸十六进制地址和内存字节，而函数名、源码行号和变量类型都记录在编译产物（或分离保存的 `.debug` 符号文件）中：

<figure class="not-prose my-6">
<svg class="w-full h-auto" viewBox="0 0 820 338" role="img" aria-label="Core Dump 内存快照与带符号二进制经由 GDB 还原可读调用栈示意图" xmlns="http://www.w3.org/2000/svg">
  <style>
    .dbg1 { font-family: ui-sans-serif, system-ui, -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, "Noto Sans SC", sans-serif; }
    .dbg1 .t-title { font-size: 15px; font-weight: 700; fill: rgb(var(--color-neutral-800)); }
    .dbg1 .t-head  { font-size: 14px; font-weight: 700; fill: rgb(var(--color-neutral-800)); }
    .dbg1 .t-lbl   { font-size: 12.5px; font-weight: 500; fill: rgb(var(--color-neutral-800)); }
    .dbg1 .t-sub   { font-size: 12px; fill: rgb(var(--color-neutral-500)); }
    .dbg1 .t-code  { font-size: 12px; font-family: ui-monospace, SFMono-Regular, Menlo, Consolas, monospace; fill: rgb(var(--color-neutral-800)); }
    .dbg1 .t-g     { font-size: 12px; font-weight: 600; fill: #059669; }
    .dbg1 .t-r     { font-size: 12px; font-weight: 600; fill: #dc2626; }
    .dbg1 .t-b     { font-size: 12px; font-weight: 600; fill: #2563eb; }
    .dbg1 .c-blue  { fill: rgba(59, 130, 246, 0.14); stroke: #2563eb; stroke-width: 1.5; }
    .dbg1 .c-green { fill: rgba(16, 185, 129, 0.14); stroke: #059669; stroke-width: 1.5; }
    .dbg1 .c-red   { fill: rgba(239, 68, 68, 0.13);  stroke: #dc2626; stroke-width: 1.5; }
    .dbg1 .c-amber { fill: rgba(245, 158, 11, 0.16); stroke: #d97706; stroke-width: 1.6; }
    .dbg1 .c-idx   { fill: rgba(var(--color-neutral-200), 0.72); stroke: rgb(var(--color-neutral-400)); stroke-width: 1.2; }
    .dbg1 .line-r  { stroke: #dc2626; stroke-width: 1.8; fill: none; }
    .dbg1 .line-b  { stroke: #2563eb; stroke-width: 1.8; fill: none; }
    .dbg1 .line-g  { stroke: #059669; stroke-width: 1.8; fill: none; }
    html.dark .dbg1 .t-title { fill: rgb(var(--color-neutral-100)); }
    html.dark .dbg1 .t-head  { fill: rgb(var(--color-neutral-100)); }
    html.dark .dbg1 .t-lbl   { fill: rgb(var(--color-neutral-100)); }
    html.dark .dbg1 .t-sub   { fill: rgb(var(--color-neutral-400)); }
    html.dark .dbg1 .t-code  { fill: rgb(var(--color-neutral-100)); }
    html.dark .dbg1 .t-g     { fill: #34d399; }
    html.dark .dbg1 .t-r     { fill: #f87171; }
    html.dark .dbg1 .t-b     { fill: #60a5fa; }
    html.dark .dbg1 .c-blue  { fill: rgba(59, 130, 246, 0.22); stroke: #60a5fa; }
    html.dark .dbg1 .c-green { fill: rgba(16, 185, 129, 0.22); stroke: #34d399; }
    html.dark .dbg1 .c-red   { fill: rgba(239, 68, 68, 0.22);  stroke: #f87171; }
    html.dark .dbg1 .c-amber { fill: rgba(245, 158, 11, 0.22); stroke: #fbbf24; }
    html.dark .dbg1 .c-idx   { fill: rgba(var(--color-neutral-700), 0.7); stroke: rgb(var(--color-neutral-500)); }
    html.dark .dbg1 .line-r  { stroke: #f87171; }
    html.dark .dbg1 .line-b  { stroke: #60a5fa; }
    html.dark .dbg1 .line-g  { stroke: #34d399; }
  </style>
  <defs>
    <marker id="dbg1-arr-r" viewBox="0 0 10 10" refX="8" refY="5" markerWidth="6" markerHeight="6" orient="auto"><path d="M1,1 L9,5 L1,9 z" fill="#ef4444"/></marker>
    <marker id="dbg1-arr-b" viewBox="0 0 10 10" refX="8" refY="5" markerWidth="6" markerHeight="6" orient="auto"><path d="M1,1 L9,5 L1,9 z" fill="#3b82f6"/></marker>
    <marker id="dbg1-arr-g" viewBox="0 0 10 10" refX="8" refY="5" markerWidth="6" markerHeight="6" orient="auto"><path d="M1,1 L9,5 L1,9 z" fill="#10b981"/></marker>
  </defs>
  <g class="dbg1">
    <text x="410" y="26" text-anchor="middle" class="t-title">Core Dump 事后分析原理：裸内存快照 + 符号表 = 可读现场</text>
    <rect x="18" y="46" width="242" height="122" rx="8" class="c-red"/>
    <text x="139" y="70" text-anchor="middle" class="t-head">Core Dump 内存快照</text>
    <text x="34" y="96" class="t-lbl">• 寄存器现场：RIP = 0x401152</text>
    <text x="34" y="118" class="t-lbl">• 线程栈帧与原始参数值</text>
    <text x="34" y="140" class="t-lbl">• 崩溃瞬间的堆区与内存镜像</text>
    <text x="139" y="160" text-anchor="middle" class="t-r">仅有裸地址，不含源码行号</text>
    <rect x="18" y="194" width="242" height="122" rx="8" class="c-blue"/>
    <text x="139" y="218" text-anchor="middle" class="t-head">同版本二进制 / .debug 符号</text>
    <text x="34" y="244" class="t-lbl">• ELF 符号：0x401152 → 函数名</text>
    <text x="34" y="266" class="t-lbl">• DWARF (-g)：行号与变量类型</text>
    <text x="34" y="288" class="t-lbl">• 校验 Build-ID 与 Core 一致</text>
    <text x="139" y="308" text-anchor="middle" class="t-b">线上可 strip 运行，离线挂符号</text>
    <rect x="304" y="128" width="144" height="106" rx="8" class="c-amber"/>
    <text x="376" y="156" text-anchor="middle" class="t-title">GDB 调试器</text>
    <text x="376" y="180" text-anchor="middle" class="t-code">gdb ./app core</text>
    <text x="376" y="202" text-anchor="middle" class="t-sub">核对 Build-ID</text>
    <text x="376" y="220" text-anchor="middle" class="t-sub">还原符号与变量</text>
    <path d="M260,107 L282,107 L282,162 L302,162" class="line-r" marker-end="url(#dbg1-arr-r)"/>
    <path d="M260,255 L282,255 L282,200 L302,200" class="line-b" marker-end="url(#dbg1-arr-b)"/>
    <path d="M448,181 L508,181" class="line-g" marker-end="url(#dbg1-arr-g)"/>
    <text x="478" y="171" text-anchor="middle" class="t-g">bt full</text>
    <rect x="510" y="54" width="292" height="254" rx="8" class="c-green"/>
    <text x="656" y="80" text-anchor="middle" class="t-head">还原后的可读调用栈与现场</text>
    <rect x="526" y="96" width="260" height="68" rx="6" class="c-red"/>
    <text x="538" y="118" class="t-code">#0 read_user_id (user=0x0)</text>
    <text x="538" y="138" class="t-code">   at crash.cpp:8</text>
    <text x="538" y="156" class="t-r">← SIGSEGV 停驻帧，空指针解引用</text>
    <rect x="526" y="178" width="260" height="52" rx="6" class="c-blue"/>
    <text x="538" y="200" class="t-code">#1 main ()</text>
    <text x="538" y="220" class="t-code">   at crash.cpp:13</text>
    <rect x="526" y="244" width="260" height="48" rx="6" class="c-idx"/>
    <text x="656" y="264" text-anchor="middle" class="t-lbl">多线程务必查看全部线程栈：</text>
    <text x="656" y="283" text-anchor="middle" class="t-code">thread apply all bt</text>
  </g>
</svg>
</figure>

> [!TIP]
> **生产环境如何兼顾包体大小与可调试性？**
> 不要等线上崩溃后再用源码重新编译，哪怕改动很小，指令偏移和 Build-ID 变化后也会导致栈帧错乱或只显示 `??`。规范做法是在构建发布版本时始终带上 `-g`（如 `-O2 -g`），发布前用 `objcopy` 把调试符号剥离并随版本归档：
>
> ```bash
> objcopy --only-keep-debug myapp myapp.debug
> objcopy --strip-debug --add-gnu-debuglink=myapp.debug myapp
> ```
>
> 线上运行瘦身后的 `myapp`，收到 Core 文件后把对应版本的 `myapp.debug` 放回同目录（或通过 `gdb -s myapp.debug -e myapp -c core` 加载），即可完整还原符号与源码行号。

{{< article link="/posts/linux-cmd-objcopy/" showSummary=true >}}

加载 Core 文件进入 GDB 后，排查通常遵循固定顺序：先用 `bt full` 看崩溃线程的完整调用栈和各帧局部变量，多线程程序紧接着执行 `thread apply all bt` 排查其他线程，再通过 `frame <n>` 切到可疑栈帧，用 `info args`、`info locals`、`p` 和 `list` 核对参数与源码上下文（完整命令分组见本节末尾的 [GDB 常用命令速查](#5-gdb-常用命令速查)）。

### 4. 可复现崩溃：GDB 现场调试与 Sanitizers 配合

如果问题可以在本地或测试环境稳定复现，编译时加上 `-g`（开发排查阶段常用 `-O0 -g` 或 `-Og -g`，避免编译器把局部变量优化进寄存器导致 `optimized out`），直接用 GDB 运行并在崩溃点停下（以 `crash.cpp` 为例）：

```cpp
#include <iostream>

struct User {
    int id;
};

int read_user_id(const User* user) {
    return user->id; // 空指针解引用，触发 SIGSEGV
}

int main() {
    User* u = nullptr;
    std::cout << read_user_id(u) << '\n';
    return 0;
}
```

编译并在 GDB 中复现（下文为 `g++ 16` + `gdb` 实测输出）：

```bash
g++ -std=c++20 -g -O0 -Wall -Wextra -o crash crash.cpp
gdb ./crash
```

```text
(gdb) run
Program received signal SIGSEGV, Segmentation fault.
0x0000000000401152 in read_user_id (user=0x0) at crash.cpp:8
8           return user->id; // 空指针解引用，触发 SIGSEGV
(gdb) bt
#0  0x0000000000401152 in read_user_id (user=0x0) at crash.cpp:8
#1  0x0000000000401172 in main () at crash.cpp:13
(gdb) frame 0
#0  0x0000000000401152 in read_user_id (user=0x0) at crash.cpp:8
(gdb) info args
user = 0x0
```

针对已经在运行的进程，也可以用 `gdb -p <pid>` 附着上去查看堆栈，但挂载期间目标进程会被完全挂起，**不要直接挂载到带有健康检查或超时熔断的线上核心服务**。

> [!WARNING]
> **为什么“踩内存”导致的崩溃，单靠 GDB 常常看不出根因？**
> 堆缓冲区越界、释放后使用（Use-After-Free）或双重释放（Double Free），往往在 T1 时刻悄悄写坏了相邻堆块或分配器元数据，程序却直到 T2 时刻某次完全无关的 `new` / `delete` 时才触发 `SIGSEGV` 或 `SIGABRT`。GDB 停在 T2 看到的只是“受害现场”。
>
> 只要能在测试环境复现，遇到可疑内存破坏应优先打开 **AddressSanitizer (ASan)** 和 **UndefinedBehaviorSanitizer (UBSan)** 重新编译运行，把崩溃拦在第一次非法读写的“第一案发现场”：
>
> ```bash
> g++ -std=c++20 -g -O1 -fno-omit-frame-pointer -fsanitize=address,undefined -o app_asan app.cpp
> ./app_asan
> ```
>
> 若提示找不到 `libasan` / `libubsan`，按发行版安装对应运行库即可（如 Fedora 的 `libasan` / `libubsan`，Debian/Ubuntu 的 `libasan*`）。

关于 ASan / LSan / TSan / UBSan / MSan 的影子内存原理、互斥规则、报错读图以及 CMakePresets 接入，详见专题文章：[《C++ Sanitizer 专题》](/posts/cpp-sanitizers/)。

### 5. GDB 常用命令速查

进入 GDB 排查崩溃现场时，最常用的 7 条急救命令如下：

| 现场命令 | 作用 |
| :-- | :-- |
| `bt full` | 打印当前线程完整调用栈及各帧局部变量 |
| `thread apply all bt` | 打印所有线程调用栈（多线程卡死/崩溃必查） |
| `frame <n>` | 切换到第 `n` 层栈帧查看上下文 |
| `info args` / `info locals` | 查看当前栈帧函数参数与局部变量 |
| `p <expr>` / `p *ptr` | 打印表达式或解引用指针内容 |
| `list` | 查看当前停驻行前后的源码上下文 |
| `quit` | 退出 GDB 调试会话 |

完整的启动选项、条件断点与观察点、死锁追踪实操以及内置 `help` 分类索引见 Linux 命令专栏：

{{< article link="/posts/linux-cmd-gdb/" showSummary=true >}}

---

## 二、 内存泄漏检测与工具选型

### 1. 使用 Valgrind Memcheck 定位泄漏

在本地或测试环境做单机内存泄漏检测时，**Valgrind** 的 `memcheck` 工具无需修改代码、无需重新编译即可拦截 `malloc` / `free` / `new` / `delete` 并追踪每一块堆内存的去向。但为了让报告精确到源码文件名和行号，**编译时必须加上 `-g` 选项**（使用 IDE 时切换到 Debug 模式即可）。

{{< tabs >}}
{{< tab label="C++ 示例（new 与链式节点泄漏）" >}}

保存为 `leak_cpp.cpp`：

```cpp
struct Node {
    int value;
    Node* next;
};

int main() {
    // 1. 裸 new 未 delete：definitely lost（4 字节）
    int* single = new int(42);
    (void)single;

    // 2. 链表头节点未释放：头节点 definitely lost（16 字节），子节点 indirectly lost（16 字节）
    Node* head = new Node{1, new Node{2, nullptr}};
    (void)head;

    return 0;
}
```

```bash
g++ -std=c++20 -g -O0 -Wall -Wextra -o leak_cpp leak_cpp.cpp
valgrind --tool=memcheck --leak-check=full --show-leak-kinds=all --track-origins=yes ./leak_cpp
```

实测核心汇总（x86-64 下 `Node` 含 `int` + 4 字节对齐填充 + 8 字节指针，共 16 字节）：

```text
==64== LEAK SUMMARY:
==64==    definitely lost: 20 bytes in 2 blocks
==64==    indirectly lost: 16 bytes in 1 blocks
==64==      possibly lost: 0 bytes in 0 blocks
==64==    still reachable: 0 bytes in 0 blocks
```

> [!TIP]- 点击展开 Valgrind 完整调用栈报告（24 行）
>
> ```text
> ==64== HEAP SUMMARY:
> ==64==     in use at exit: 36 bytes in 3 blocks
> ==64==   total heap usage: 4 allocs, 1 frees, 73,764 bytes allocated
> ==64==
> ==64== 4 bytes in 1 blocks are definitely lost in loss record 1 of 3
> ==64==    at 0x4869FAC: operator new(unsigned long) (vg_replace_malloc.c:501)
> ==64==    by 0x40117C: main (leak_cpp.cpp:8)
> ==64==
> ==64== 16 bytes in 1 blocks are indirectly lost in loss record 2 of 3
> ==64==    at 0x4869FAC: operator new(unsigned long) (vg_replace_malloc.c:501)
> ==64==    by 0x4011BF: main (leak_cpp.cpp:12)
> ==64==
> ==64== 32 (16 direct, 16 indirect) bytes in 1 blocks are definitely lost in loss record 3 of 3
> ==64==    at 0x4869FAC: operator new(unsigned long) (vg_replace_malloc.c:501)
> ==64==    by 0x4011A6: main (leak_cpp.cpp:12)
> ==64==
> ==64== LEAK SUMMARY:
> ==64==    definitely lost: 20 bytes in 2 blocks
> ==64==    indirectly lost: 16 bytes in 1 blocks
> ==64==      possibly lost: 0 bytes in 0 blocks
> ==64==    still reachable: 0 bytes in 0 blocks
> ==64==         suppressed: 0 bytes in 0 blocks
> ```

{{< /tab >}}
{{< tab label="C 示例（malloc 未 free）" >}}

保存为 `leak_c.c`：

```c
#include <stdlib.h>

int main(void) {
    int* array = (int*)malloc(4 * sizeof(int));
    if (array == NULL) {
        return 1;
    }
    array[0] = 42;
    return 0; // 未调用 free(array)，退出时泄漏 16 字节
}
```

```bash
gcc -std=c11 -g -O0 -Wall -Wextra -o leak_c leak_c.c
valgrind --tool=memcheck --leak-check=full ./leak_c
```

实测关键报告节选：

```text
==74== 16 bytes in 1 blocks are definitely lost in loss record 1 of 1
==74==    at 0x4869826: malloc (vg_replace_malloc.c:447)
==74==    by 0x401147: main (leak_c.c:4)
==74==
==74== LEAK SUMMARY:
==74==    definitely lost: 16 bytes in 1 blocks
==74==    indirectly lost: 0 bytes in 0 blocks
==74==      possibly lost: 0 bytes in 0 blocks
==74==    still reachable: 0 bytes in 0 blocks
==74==         suppressed: 0 bytes in 0 blocks
```

{{< /tab >}}
{{< /tabs >}}

常用参数速查：

- `--tool=memcheck`：启用内存检查工具（默认工具，可省略但写明更清晰）。
- `--leak-check=full`：逐条展开每处泄漏的完整分配调用栈，而不只给总字节数。
- `--show-leak-kinds=all`：把 `definitely`、`indirectly`、`possibly`、`reachable` 四类记录全部列出。
- `--track-origins=yes`：附带追踪“未初始化值”最初来自哪次栈/堆分配（排错更直观，但会再增加一点开销）。
- `--log-file=valgrind.log`：把输出重定向到文件，避免和程序本身的标准输出混在一起。

### 2. 读懂 Valgrind 的 4 类泄漏结论

Valgrind 在进程退出时会扫描栈、寄存器和全局/静态数据区里的所有指针，按**指针能否到达堆块、以及指向首址还是内部**把未释放的堆内存分成 4 类：

<figure class="not-prose my-6">
<svg class="w-full h-auto" viewBox="0 0 820 442" role="img" aria-label="Valgrind Memcheck 四类内存泄漏指针可达性拓扑示意图" xmlns="http://www.w3.org/2000/svg">
  <style>
    .dbg2 { font-family: ui-sans-serif, system-ui, -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, "Noto Sans SC", sans-serif; }
    .dbg2 .t-title { font-size: 15px; font-weight: 700; fill: rgb(var(--color-neutral-800)); }
    .dbg2 .t-col   { font-size: 12.5px; font-weight: 700; fill: rgb(var(--color-neutral-500)); }
    .dbg2 .t-lbl   { font-size: 13px; font-weight: 600; fill: rgb(var(--color-neutral-800)); }
    .dbg2 .t-sub   { font-size: 12px; fill: rgb(var(--color-neutral-500)); }
    .dbg2 .t-code  { font-size: 12.5px; font-weight: 700; font-family: ui-monospace, SFMono-Regular, Menlo, Consolas, monospace; fill: rgb(var(--color-neutral-800)); }
    .dbg2 .t-r     { font-size: 12px; font-weight: 700; fill: #dc2626; }
    .dbg2 .t-v     { font-size: 12px; font-weight: 600; fill: #7c3aed; }
    .dbg2 .t-a     { font-size: 12px; font-weight: 600; fill: #d97706; }
    .dbg2 .t-g     { font-size: 12px; font-weight: 600; fill: #059669; }
    .dbg2 .c-panel  { fill: rgba(var(--color-neutral-200), 0.25); stroke: rgb(var(--color-neutral-300)); stroke-width: 1; }
    .dbg2 .c-blue   { fill: rgba(59, 130, 246, 0.14); stroke: #2563eb; stroke-width: 1.5; }
    .dbg2 .c-green  { fill: rgba(16, 185, 129, 0.14); stroke: #059669; stroke-width: 1.5; }
    .dbg2 .c-violet { fill: rgba(139, 92, 246, 0.14); stroke: #7c3aed; stroke-width: 1.5; }
    .dbg2 .c-red    { fill: rgba(239, 68, 68, 0.13);  stroke: #dc2626; stroke-width: 1.5; }
    .dbg2 .c-amber  { fill: rgba(245, 158, 11, 0.16); stroke: #d97706; stroke-width: 1.5; }
    .dbg2 .c-idle   { fill: rgba(var(--color-neutral-300), 0.35); stroke: rgb(var(--color-neutral-400)); stroke-width: 1.2; stroke-dasharray: 4 3; }
    .dbg2 .line-r   { stroke: #dc2626; stroke-width: 1.8; stroke-dasharray: 5 4; fill: none; }
    .dbg2 .line-v   { stroke: #7c3aed; stroke-width: 1.8; fill: none; }
    .dbg2 .line-a   { stroke: #d97706; stroke-width: 1.8; fill: none; }
    .dbg2 .line-g   { stroke: #059669; stroke-width: 1.8; fill: none; }
    html.dark .dbg2 .t-title { fill: rgb(var(--color-neutral-100)); }
    html.dark .dbg2 .t-col   { fill: rgb(var(--color-neutral-400)); }
    html.dark .dbg2 .t-lbl   { fill: rgb(var(--color-neutral-100)); }
    html.dark .dbg2 .t-sub   { fill: rgb(var(--color-neutral-400)); }
    html.dark .dbg2 .t-code  { fill: rgb(var(--color-neutral-100)); }
    html.dark .dbg2 .t-r     { fill: #f87171; }
    html.dark .dbg2 .t-v     { fill: #a78bfa; }
    html.dark .dbg2 .t-a     { fill: #fbbf24; }
    html.dark .dbg2 .t-g     { fill: #34d399; }
    html.dark .dbg2 .c-panel  { fill: rgba(var(--color-neutral-800), 0.35); stroke: rgb(var(--color-neutral-700)); }
    html.dark .dbg2 .c-blue   { fill: rgba(59, 130, 246, 0.22); stroke: #60a5fa; }
    html.dark .dbg2 .c-green  { fill: rgba(16, 185, 129, 0.22); stroke: #34d399; }
    html.dark .dbg2 .c-violet { fill: rgba(139, 92, 246, 0.24); stroke: #a78bfa; }
    html.dark .dbg2 .c-red    { fill: rgba(239, 68, 68, 0.22);  stroke: #f87171; }
    html.dark .dbg2 .c-amber  { fill: rgba(245, 158, 11, 0.22); stroke: #fbbf24; }
    html.dark .dbg2 .c-idle   { fill: rgba(var(--color-neutral-700), 0.35); stroke: rgb(var(--color-neutral-600)); }
    html.dark .dbg2 .line-r   { stroke: #f87171; }
    html.dark .dbg2 .line-v   { stroke: #a78bfa; }
    html.dark .dbg2 .line-a   { stroke: #fbbf24; }
    html.dark .dbg2 .line-g   { stroke: #34d399; }
  </style>
  <defs>
    <marker id="dbg2-arr-v" viewBox="0 0 10 10" refX="8" refY="5" markerWidth="6" markerHeight="6" orient="auto"><path d="M1,1 L9,5 L1,9 z" fill="#8b5cf6"/></marker>
    <marker id="dbg2-arr-a" viewBox="0 0 10 10" refX="8" refY="5" markerWidth="6" markerHeight="6" orient="auto"><path d="M1,1 L9,5 L1,9 z" fill="#f59e0b"/></marker>
    <marker id="dbg2-arr-g" viewBox="0 0 10 10" refX="8" refY="5" markerWidth="6" markerHeight="6" orient="auto"><path d="M1,1 L9,5 L1,9 z" fill="#10b981"/></marker>
  </defs>
  <g class="dbg2">
    <text x="410" y="26" text-anchor="middle" class="t-title">Valgrind Memcheck 四类内存泄漏的指针可达性模型</text>
    <text x="90" y="48" text-anchor="middle" class="t-col">泄漏分类</text>
    <text x="366" y="48" text-anchor="middle" class="t-col">栈 / 全局指针与堆块指向关系</text>
    <text x="686" y="48" text-anchor="middle" class="t-col">判定结论与处理优先级</text>
    <rect x="176" y="58" width="380" height="84" rx="8" class="c-panel"/>
    <rect x="18" y="68" width="144" height="64" rx="8" class="c-red"/>
    <text x="90" y="96" text-anchor="middle" class="t-code">definitely lost</text>
    <text x="90" y="116" text-anchor="middle" class="t-r">确定泄漏</text>
    <rect x="192" y="77" width="118" height="46" rx="6" class="c-idle"/>
    <text x="251" y="96" text-anchor="middle" class="t-lbl">栈指针 p</text>
    <text x="251" y="114" text-anchor="middle" class="t-sub">已销毁 / 被覆盖</text>
    <line x1="310" y1="100" x2="394" y2="100" class="line-r"/>
    <text x="352" y="89" text-anchor="middle" class="t-r">✕ 失联</text>
    <rect x="400" y="77" width="140" height="46" rx="6" class="c-red"/>
    <text x="470" y="96" text-anchor="middle" class="t-lbl">堆块 0x5010</text>
    <text x="470" y="114" text-anchor="middle" class="t-sub">无任何指针可达</text>
    <rect x="570" y="68" width="232" height="64" rx="8" class="c-red"/>
    <text x="686" y="95" text-anchor="middle" class="t-lbl">100% 真泄漏，必须修复</text>
    <text x="686" y="116" text-anchor="middle" class="t-sub">按调用栈补齐释放或改用 RAII</text>
    <rect x="176" y="154" width="380" height="84" rx="8" class="c-panel"/>
    <rect x="18" y="164" width="144" height="64" rx="8" class="c-violet"/>
    <text x="90" y="192" text-anchor="middle" class="t-code">indirectly lost</text>
    <text x="90" y="212" text-anchor="middle" class="t-v">间接泄漏</text>
    <line x1="188" y1="196" x2="224" y2="196" class="line-r"/>
    <text x="206" y="187" text-anchor="middle" class="t-r">✕</text>
    <rect x="228" y="173" width="128" height="46" rx="6" class="c-red"/>
    <text x="292" y="192" text-anchor="middle" class="t-lbl">头节点 0x5010</text>
    <text x="292" y="210" text-anchor="middle" class="t-sub">definitely lost</text>
    <line x1="356" y1="196" x2="408" y2="196" class="line-v" marker-end="url(#dbg2-arr-v)"/>
    <text x="382" y="188" text-anchor="middle" class="t-v">next</text>
    <rect x="412" y="173" width="128" height="46" rx="6" class="c-violet"/>
    <text x="476" y="192" text-anchor="middle" class="t-lbl">子节点 0x5040</text>
    <text x="476" y="210" text-anchor="middle" class="t-sub">随头节点一起失联</text>
    <rect x="570" y="164" width="232" height="64" rx="8" class="c-violet"/>
    <text x="686" y="191" text-anchor="middle" class="t-lbl">上游失联引发的连锁泄漏</text>
    <text x="686" y="212" text-anchor="middle" class="t-sub">修掉外层头节点后通常同步消除</text>
    <rect x="176" y="250" width="380" height="84" rx="8" class="c-panel"/>
    <rect x="18" y="260" width="144" height="64" rx="8" class="c-amber"/>
    <text x="90" y="288" text-anchor="middle" class="t-code">possibly lost</text>
    <text x="90" y="308" text-anchor="middle" class="t-a">可能泄漏</text>
    <rect x="192" y="273" width="102" height="46" rx="6" class="c-blue"/>
    <text x="243" y="292" text-anchor="middle" class="t-lbl">指针 ptr</text>
    <text x="243" y="310" text-anchor="middle" class="t-sub">退出时仍存活</text>
    <path d="M294,296 L336,296 L336,267 L486,267 L486,277" class="line-a" marker-end="url(#dbg2-arr-a)"/>
    <text x="411" y="262" text-anchor="middle" class="t-a">指向块内部偏移</text>
    <rect x="386" y="280" width="54" height="42" rx="4" class="c-idle"/>
    <text x="413" y="305" text-anchor="middle" class="t-sub">首址</text>
    <rect x="440" y="280" width="100" height="42" rx="4" class="c-amber"/>
    <text x="490" y="305" text-anchor="middle" class="t-lbl">0x5020 (+16)</text>
    <rect x="570" y="260" width="232" height="64" rx="8" class="c-amber"/>
    <text x="686" y="287" text-anchor="middle" class="t-lbl">未指向首址，需人工核查</text>
    <text x="686" y="308" text-anchor="middle" class="t-sub">常见于内存池、带头偏移封装</text>
    <rect x="176" y="346" width="380" height="84" rx="8" class="c-panel"/>
    <rect x="18" y="356" width="144" height="64" rx="8" class="c-green"/>
    <text x="90" y="384" text-anchor="middle" class="t-code">still reachable</text>
    <text x="90" y="404" text-anchor="middle" class="t-g">仍可达</text>
    <rect x="192" y="365" width="118" height="46" rx="6" class="c-blue"/>
    <text x="251" y="384" text-anchor="middle" class="t-lbl">全局 / 静态指针</text>
    <text x="251" y="402" text-anchor="middle" class="t-sub">退出时仍存活</text>
    <line x1="310" y1="388" x2="396" y2="388" class="line-g" marker-end="url(#dbg2-arr-g)"/>
    <text x="353" y="380" text-anchor="middle" class="t-g">指首址</text>
    <rect x="400" y="365" width="140" height="46" rx="6" class="c-green"/>
    <text x="470" y="384" text-anchor="middle" class="t-lbl">堆块 0x5010</text>
    <text x="470" y="402" text-anchor="middle" class="t-sub">可从根指针访问</text>
    <rect x="570" y="356" width="232" height="64" rx="8" class="c-green"/>
    <text x="686" y="383" text-anchor="middle" class="t-lbl">退出时由 OS 回收内存</text>
    <text x="686" y="404" text-anchor="middle" class="t-sub">若运行期持续增长属逻辑泄漏</text>
  </g>
</svg>
</figure>

> [!NOTE]
> `still reachable` 并不自动等于“没问题”。如果是一个全局单例只分配一次，退出时交由操作系统回收通常无害；但如果是一个全局缓存 `std::unordered_map` 随着请求不断插入、从不淘汰，Valgrind 同样只会报 `still reachable`（因为全局容器还指着这些元素），而线上服务的内存会一路涨到 OOM。

### 3. 不同阶段的检测工具选型

Valgrind 依赖动态二进制插桩，通常会把程序拖慢 **10–30 倍**，因此它适合本地复现和单元测试，**不能直接挂到线上高并发服务**。实际工程里通常按场景搭配工具：

| 工具                         | 原理与接入成本                                              | 运行开销                        | 擅长捕获的问题                              | 适用场景                     |
| :--------------------------- | :---------------------------------------------------------- | :------------------------------ | :------------------------------------------ | :--------------------------- |
| **Valgrind Memcheck**        | 动态二进制插桩，免重编，直接 `valgrind ./app`               | 极高（慢 10–30 倍）             | 内存泄漏、未初始化读、越界、UAF             | 本地离线复现、单测与第三方库 |
| **ASan + LSan**              | 编译期插桩（`-fsanitize=address` 或单独 `-fsanitize=leak`） | 中低（ASan 约 2 倍，LSan 更低）                    | 堆 / 栈 / 全局越界、UAF、双重释放、内存泄漏   | 日常开发联调、CI 自动化门禁  |
| **jemalloc / tcmalloc 剖析** | 替换或预加载分配器，按采样率记录堆分配栈                    | 低（可常驻生产）                                   | 长期增长的分配热点、逻辑泄漏（双时刻 diff）   | 线上长驻服务、慢泄漏定位     |
| **eBPF（`bcc/memleak`）**    | 用户态 `uprobe` / `uretprobe` 追踪 `malloc` / `free` 调用栈 | 中低（超高频分配下陷入内核开销明显，宜限时挂载）   | 无需重启 / 重编即可观察未释放的分配路径       | 无法停服或不可重编的故障现场 |

---

## 三、 遇到内存泄漏时的排查流程

排查内存泄漏时，**靠 GDB 打断点逐次跟踪几乎行不通**：真实服务每秒可能发生数万次内存分配，单靠断点既拦不住规模，也分不清当前这一次分配后续会不会被正常释放。更有效的做法是按“确认增长 → 采样拿分配栈 → 审查生命周期 → 补回归测试”四步处理：

{{< mermaid >}}
flowchart TB
    Obs(["观测到内存占用升高"]) --> Verify{"排除正常波动？<br/>检查 VmRSS 趋势与缓存 / 碎片"}
    Verify -->|趋于平稳| NotLeak["可能为正常缓存预热<br/>或分配器空闲块缓存未归还 OS"]
    Verify -->|随负载持续单调上涨| Env{"能否在离线 / 测试<br/>环境稳定复现？"}
    Env -->|能复现| Local["用 ASan / LSan 或 Valgrind<br/>获取精确泄漏字节数与分配调用栈"]
    Env -->|仅线上长驻复现| Prod["jemalloc / tcmalloc 双时刻堆快照做 diff<br/>或 eBPF memleak 抓取未释放热点"]
    Local --> Root["回溯对象所有权与生命周期<br/>定位漏释放 / 循环引用 / 容器无上限"]
    Prod --> Root
    Root --> Fix["修复并补充复现单测<br/>接入 CI（ASan / UBSan）防回归"]

    classDef hw stroke:#f59e0b,stroke-width:2px
    classDef idx stroke:#2563eb,stroke-width:2px
    classDef ok stroke:#10b981,stroke-width:2px
    classDef fault stroke:#ef4444,stroke-width:2px
    class Obs,Verify,Env hw
    class Local,Prod,NotLeak idx
    class Root fault
    class Fix ok
{{< /mermaid >}}

{{< steps >}}
{{< step number="1" title="先确认是真泄漏，还是分配器缓存" >}}
用 `ps -o pid,rss,vsz,cmd -p <pid>`、`top` 或定期读取 `/proc/<pid>/status` 中的 `VmRSS`，观察物理常驻内存是否随业务请求持续单调上升。程序调用 `free` / `delete` 后 `VmRSS` 未立刻回落，常是因为 glibc `ptmalloc` 将 `brk` 小块留在空闲链表复用；若持续压测后进入平台期不再涨，往往属于正常缓存水位。
{{< /step >}}
{{< step number="2" title="离线可复现时，优先缩短复现路径" >}}
构造最小复现输入，先跑 `-fsanitize=address,undefined`（Linux 下默认附带 LSan），不方便重编时跑 `valgrind --leak-check=full`，直接拿到“哪一行分配了多少字节、为什么没人释放”。
{{< /step >}}
{{< step number="3" title="仅线上长驻服务复现时，做双时刻增量对比（Diff）" >}}
启动时预加载带剖析功能的 `jemalloc`（若程序未静态链接 `libjemalloc`，需搭配 `LD_PRELOAD`；同时配置 `lg_prof_interval` 按分配增量自动落盘或 `prof_gdump:true` 按峰值落盘，否则只设 `prof:true` 不会定时输出 `.heap` 文件）：

```bash
LD_PRELOAD=/usr/lib64/libjemalloc.so.2 \
MALLOC_CONF="prof:true,lg_prof_interval:30,prof_prefix:/tmp/jeprof.out" ./app
# 间隔 10–30 分钟取两份快照做增量对比
jeprof --base=/tmp/jeprof.out.t1.heap ./app /tmp/jeprof.out.t2.heap
```

若服务无法重启替换分配器，可在宿主机限时挂载 `bcc` 的 `memleak -p <pid>` 采样指定时长内“已分配但未释放”的用户态调用栈。
{{< /step >}}
{{< step number="4" title="修复后把复现用例放进 CI" >}}
把触发路径写成单元测试并在 CI 中打开 ASan / UBSan，防止后续改动重新引入同类泄漏。
{{< /step >}}
{{< /steps >}}

关于 `malloc` / `brk` / `mmap` 释放策略与堆碎片的底层细节，可参考同专栏另一篇笔记：

{{< article link="/posts/cpp-memory-management/" showSummary=true >}}

---

## 四、 从源头避免内存泄漏与常见盲区

### 1. 用 RAII 与智能指针取代手工清理

很多内存泄漏并非忘记写 `delete`，而是函数在维护过程中陆续增加了 `if (err) return;` 或抛异常分支，绕过了底部的清理语句。与其在每个错误分支里反复手工补 `delete` / `free`，不如把资源所有权交给遵循 **RAII**（Resource Acquisition Is Initialization，资源获取即初始化）的栈上对象：只要离开作用域，无论正常返回还是异常栈展开（Stack Unwinding），C++ 都会自动执行析构函数，从结构上杜绝漏释放。

<figure class="not-prose my-6">
<svg class="w-full h-auto" viewBox="0 0 820 352" role="img" aria-label="裸指针在提前返回和异常路径下泄漏与 RAII 自动栈展开释放对比示意图" xmlns="http://www.w3.org/2000/svg">
  <style>
    .dbg3 { font-family: ui-sans-serif, system-ui, -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, "Noto Sans SC", sans-serif; }
    .dbg3 .t-title { font-size: 15px; font-weight: 700; fill: rgb(var(--color-neutral-800)); }
    .dbg3 .t-head-r { font-size: 13.5px; font-weight: 700; fill: #dc2626; }
    .dbg3 .t-head-g { font-size: 13.5px; font-weight: 700; fill: #059669; }
    .dbg3 .t-lbl   { font-size: 12.5px; font-weight: 600; fill: rgb(var(--color-neutral-800)); }
    .dbg3 .t-sub   { font-size: 12px; fill: rgb(var(--color-neutral-500)); }
    .dbg3 .t-code  { font-size: 12px; font-family: ui-monospace, SFMono-Regular, Menlo, Consolas, monospace; fill: rgb(var(--color-neutral-800)); }
    .dbg3 .t-r     { font-size: 12px; font-weight: 600; fill: #dc2626; }
    .dbg3 .t-g     { font-size: 12px; font-weight: 600; fill: #059669; }
    .dbg3 .c-panel { fill: rgba(var(--color-neutral-200), 0.25); stroke: rgb(var(--color-neutral-300)); stroke-width: 1.2; }
    .dbg3 .c-blue  { fill: rgba(59, 130, 246, 0.14); stroke: #2563eb; stroke-width: 1.5; }
    .dbg3 .c-amber { fill: rgba(245, 158, 11, 0.16); stroke: #d97706; stroke-width: 1.5; }
    .dbg3 .c-green { fill: rgba(16, 185, 129, 0.14); stroke: #059669; stroke-width: 1.5; }
    .dbg3 .c-red   { fill: rgba(239, 68, 68, 0.13);  stroke: #dc2626; stroke-width: 1.5; }
    .dbg3 .c-idle  { fill: rgba(var(--color-neutral-300), 0.35); stroke: rgb(var(--color-neutral-400)); stroke-width: 1.2; stroke-dasharray: 4 3; }
    .dbg3 .line-n  { stroke: rgb(var(--color-neutral-500)); stroke-width: 1.6; fill: none; }
    .dbg3 .line-r  { stroke: #dc2626; stroke-width: 1.8; stroke-dasharray: 6 4; fill: none; }
    .dbg3 .line-g  { stroke: #059669; stroke-width: 1.8; fill: none; }
    html.dark .dbg3 .t-title  { fill: rgb(var(--color-neutral-100)); }
    html.dark .dbg3 .t-head-r { fill: #f87171; }
    html.dark .dbg3 .t-head-g { fill: #34d399; }
    html.dark .dbg3 .t-lbl    { fill: rgb(var(--color-neutral-100)); }
    html.dark .dbg3 .t-sub    { fill: rgb(var(--color-neutral-400)); }
    html.dark .dbg3 .t-code   { fill: rgb(var(--color-neutral-100)); }
    html.dark .dbg3 .t-r      { fill: #f87171; }
    html.dark .dbg3 .t-g      { fill: #34d399; }
    html.dark .dbg3 .c-panel  { fill: rgba(var(--color-neutral-800), 0.35); stroke: rgb(var(--color-neutral-700)); }
    html.dark .dbg3 .c-blue   { fill: rgba(59, 130, 246, 0.22); stroke: #60a5fa; }
    html.dark .dbg3 .c-amber  { fill: rgba(245, 158, 11, 0.22); stroke: #fbbf24; }
    html.dark .dbg3 .c-green  { fill: rgba(16, 185, 129, 0.22); stroke: #34d399; }
    html.dark .dbg3 .c-red    { fill: rgba(239, 68, 68, 0.22);  stroke: #f87171; }
    html.dark .dbg3 .c-idle   { fill: rgba(var(--color-neutral-700), 0.35); stroke: rgb(var(--color-neutral-600)); }
    html.dark .dbg3 .line-n   { stroke: rgb(var(--color-neutral-400)); }
    html.dark .dbg3 .line-r   { stroke: #f87171; }
    html.dark .dbg3 .line-g   { stroke: #34d399; }
  </style>
  <defs>
    <marker id="dbg3-arr-n" viewBox="0 0 10 10" refX="8" refY="5" markerWidth="6" markerHeight="6" orient="auto"><path d="M1,1 L9,5 L1,9 z" fill="rgb(var(--color-neutral-400))"/></marker>
    <marker id="dbg3-arr-r" viewBox="0 0 10 10" refX="8" refY="5" markerWidth="6" markerHeight="6" orient="auto"><path d="M1,1 L9,5 L1,9 z" fill="#ef4444"/></marker>
    <marker id="dbg3-arr-g" viewBox="0 0 10 10" refX="8" refY="5" markerWidth="6" markerHeight="6" orient="auto"><path d="M1,1 L9,5 L1,9 z" fill="#10b981"/></marker>
  </defs>
  <g class="dbg3">
    <text x="410" y="26" text-anchor="middle" class="t-title">为什么 RAII 比“手工补错误处理”更可靠：退出路径对比</text>
    <rect x="18" y="46" width="378" height="292" rx="10" class="c-panel"/>
    <text x="207" y="72" text-anchor="middle" class="t-head-r">反例：裸 new / malloc 手动释放</text>
    <rect x="36" y="88" width="236" height="42" rx="6" class="c-blue"/>
    <text x="154" y="113" text-anchor="middle" class="t-code">int* buf = new int[1024];</text>
    <line x1="154" y1="130" x2="154" y2="152" class="line-n" marker-end="url(#dbg3-arr-n)"/>
    <rect x="36" y="156" width="236" height="48" rx="6" class="c-amber"/>
    <text x="154" y="177" text-anchor="middle" class="t-code">if (err) return; / throw</text>
    <text x="154" y="195" text-anchor="middle" class="t-sub">提前返回或中途抛出异常</text>
    <line x1="154" y1="204" x2="154" y2="226" class="line-n" marker-end="url(#dbg3-arr-n)"/>
    <rect x="36" y="230" width="236" height="42" rx="6" class="c-idle"/>
    <text x="154" y="255" text-anchor="middle" class="t-sub">delete[] buf;（被直接跳过）</text>
    <path d="M272,180 L334,180 L334,286" class="line-r" marker-end="url(#dbg3-arr-r)"/>
    <text x="334" y="170" text-anchor="middle" class="t-r">异常 / 早退</text>
    <text x="364" y="236" text-anchor="middle" class="t-r">绕过</text>
    <text x="364" y="253" text-anchor="middle" class="t-r">清理</text>
    <rect x="36" y="290" width="342" height="34" rx="6" class="c-red"/>
    <text x="207" y="311" text-anchor="middle" class="t-lbl">函数直接退出 → 堆内存泄漏 4096 B</text>
    <rect x="424" y="46" width="378" height="292" rx="10" class="c-panel"/>
    <text x="613" y="72" text-anchor="middle" class="t-head-g">正例：RAII / unique_ptr 自动托管</text>
    <rect x="442" y="88" width="236" height="42" rx="6" class="c-blue"/>
    <text x="560" y="113" text-anchor="middle" class="t-code">std::vector&lt;int&gt; buf(1024);</text>
    <line x1="560" y1="130" x2="560" y2="152" class="line-n" marker-end="url(#dbg3-arr-n)"/>
    <rect x="442" y="156" width="236" height="48" rx="6" class="c-amber"/>
    <text x="560" y="177" text-anchor="middle" class="t-code">if (err) return; / throw</text>
    <text x="560" y="195" text-anchor="middle" class="t-sub">任意正常或异常出口</text>
    <line x1="560" y1="204" x2="560" y2="226" class="line-g" marker-end="url(#dbg3-arr-g)"/>
    <path d="M678,180 L740,180 L740,251 L682,251" class="line-g" marker-end="url(#dbg3-arr-g)"/>
    <text x="740" y="170" text-anchor="middle" class="t-g">栈展开</text>
    <rect x="442" y="230" width="236" height="42" rx="6" class="c-green"/>
    <text x="560" y="255" text-anchor="middle" class="t-lbl">自动执行 RAII 析构函数</text>
    <line x1="560" y1="272" x2="560" y2="286" class="line-g" marker-end="url(#dbg3-arr-g)"/>
    <rect x="442" y="290" width="342" height="34" rx="6" class="c-green"/>
    <text x="613" y="311" text-anchor="middle" class="t-lbl">所有出口均自动释放内存，零泄漏</text>
  </g>
</svg>
</figure>

除了动态内存，文件句柄（`std::FILE*`）、互斥锁（`std::lock_guard`）、Socket 等 C 风格资源同样可以用 RAII 或带自定义删除器的 `std::unique_ptr` 统一接管：

{{< tabs >}}
{{< tab label="正例：RAII 托管内存与 FILE*" >}}

```cpp
#include <cstdio>
#include <iostream>
#include <memory>
#include <stdexcept>
#include <vector>

// 无状态删除器：既避免函数指针告警，又借空基类优化保持 sizeof(FilePtr) == sizeof(FILE*)
struct FileCloser {
    void operator()(std::FILE* fp) const noexcept {
        if (fp != nullptr) {
            std::fclose(fp);
        }
    }
};

using FilePtr = std::unique_ptr<std::FILE, FileCloser>;

void process_with_raii(const char* path, bool fail_early) {
    // 动态数组直接用 std::vector（本身已是 RAII），无需再套一层 unique_ptr；C++14+ 也可用 make_unique<int[]>(1024)
    std::vector<int> buffer(1024, 0);
    FilePtr fp(std::fopen(path, "r"));

    if (fail_early) {
        throw std::runtime_error("模拟中途异常");
    }

    if (fp) {
        std::cout << "已打开文件，缓冲区大小: " << buffer.size() << '\n';
    }
    // 无论是正常返回还是抛异常，栈展开时都会自动释放 buffer 并关闭 fp
}

int main() {
    static_assert(sizeof(FilePtr) == sizeof(std::FILE*), "FilePtr should have zero size overhead");
    try {
        process_with_raii("/nonexistent_demo_file", true);
    } catch (const std::exception& e) {
        std::cout << "捕获异常: " << e.what() << '\n';
    }
    return 0;
}
```

{{< /tab >}}
{{< tab label="反例：裸指针提前返回泄漏" >}}

```cpp
#include <stdexcept>

void process_raw(bool fail_early) {
    int* buf = new int[1024](); // 值初始化清零，避免后续未初始化读
    if (fail_early) {
        return; // 提前返回，跳过了底部的 delete[] -> 泄漏 4096 字节
    }
    if (buf[0] < 0) {
        throw std::runtime_error("异常路径同样会跳过 delete[]");
    }
    delete[] buf;
}

int main() {
    process_raw(true);
    return 0;
}
```

{{< /tab >}}
{{< /tabs >}}

关于 `std::unique_ptr`、`std::shared_ptr` 和 `std::weak_ptr` 的所有权模型与移动规则，可查阅同专栏另一篇笔记：

{{< article link="/posts/cpp-smart-pointers/" showSummary=true >}}

### 2. 用了智能指针依然可能踩到的 4 个盲区

智能指针和析构函数能消除大部分手动释放失误，但在以下四类场景里依然会出现内存泄漏或堆破坏：

| 隐蔽盲区                 | 发生原因                                                                 | 预防方式                                                                 |
| :----------------------- | :----------------------------------------------------------------------- | :----------------------------------------------------------------------- |
| **`shared_ptr` 循环引用** | 两个对象互相持有对方的 `std::shared_ptr`，离开作用域后双方强引用计数仍为 1 | 将双向关系中的非拥有方（如父节点回指、缓存观察者）改为 **`std::weak_ptr`** |
| **基类缺少虚析构函数**   | 通过基类指针 `delete base_ptr` 销毁派生类对象属于未定义行为，常漏调派生类析构 | 凡可能被多态删除的基类，必须显式声明 `virtual ~Base() = default;`         |
| **分配与释放不配对**     | `new[]` 误用 `delete`、`malloc` 误用 `delete`，跳过元素析构或破坏堆头     | 尽量用 `std::vector` / `std::unique_ptr<T[]>` 替代裸数组分配              |
| **长生命周期容器无上限** | 全局缓存、回调列表、连接表只插不删，对象仍“可达”但内存持续膨胀           | 为缓存配置容量上限（LRU）或过期时间（TTL）；回调注册表按需注销或存弱引用 |

其中 **`std::shared_ptr` 循环引用** 是初用智能指针最容易踩的坑：明明全程没写裸 `new` / `delete`，两个堆对象却因为互相拉住对方的强引用计数而在作用域结束后成为孤岛：

<figure class="not-prose my-6">
<svg class="w-full h-auto" viewBox="0 0 820 330" role="img" aria-label="shared_ptr 循环引用导致强计数永不归零与 weak_ptr 打破环路对比图" xmlns="http://www.w3.org/2000/svg">
  <style>
    .dbg4 { font-family: ui-sans-serif, system-ui, -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, "Noto Sans SC", sans-serif; }
    .dbg4 .t-title  { font-size: 15px; font-weight: 700; fill: rgb(var(--color-neutral-800)); }
    .dbg4 .t-head-r { font-size: 13.5px; font-weight: 700; fill: #dc2626; }
    .dbg4 .t-head-g { font-size: 13.5px; font-weight: 700; fill: #059669; }
    .dbg4 .t-lbl    { font-size: 12.5px; font-weight: 600; fill: rgb(var(--color-neutral-800)); }
    .dbg4 .t-sub    { font-size: 12px; fill: rgb(var(--color-neutral-500)); }
    .dbg4 .t-r      { font-size: 12px; font-weight: 600; fill: #dc2626; }
    .dbg4 .t-b      { font-size: 12px; font-weight: 600; fill: #2563eb; }
    .dbg4 .t-g      { font-size: 12px; font-weight: 600; fill: #059669; }
    .dbg4 .c-panel  { fill: rgba(var(--color-neutral-200), 0.25); stroke: rgb(var(--color-neutral-300)); stroke-width: 1.2; }
    .dbg4 .c-green  { fill: rgba(16, 185, 129, 0.14); stroke: #059669; stroke-width: 1.5; }
    .dbg4 .c-red    { fill: rgba(239, 68, 68, 0.13);  stroke: #dc2626; stroke-width: 1.5; }
    .dbg4 .c-idle   { fill: rgba(var(--color-neutral-300), 0.35); stroke: rgb(var(--color-neutral-400)); stroke-width: 1.2; stroke-dasharray: 4 3; }
    .dbg4 .line-d   { stroke: rgb(var(--color-neutral-400)); stroke-width: 1.5; stroke-dasharray: 4 3; fill: none; }
    .dbg4 .line-r   { stroke: #dc2626; stroke-width: 1.8; fill: none; }
    .dbg4 .line-b   { stroke: #2563eb; stroke-width: 1.8; fill: none; }
    .dbg4 .line-g   { stroke: #059669; stroke-width: 1.8; stroke-dasharray: 5 4; fill: none; }
    html.dark .dbg4 .t-title  { fill: rgb(var(--color-neutral-100)); }
    html.dark .dbg4 .t-head-r { fill: #f87171; }
    html.dark .dbg4 .t-head-g { fill: #34d399; }
    html.dark .dbg4 .t-lbl    { fill: rgb(var(--color-neutral-100)); }
    html.dark .dbg4 .t-sub    { fill: rgb(var(--color-neutral-400)); }
    html.dark .dbg4 .t-r      { fill: #f87171; }
    html.dark .dbg4 .t-b      { fill: #60a5fa; }
    html.dark .dbg4 .t-g      { fill: #34d399; }
    html.dark .dbg4 .c-panel  { fill: rgba(var(--color-neutral-800), 0.35); stroke: rgb(var(--color-neutral-700)); }
    html.dark .dbg4 .c-green  { fill: rgba(16, 185, 129, 0.22); stroke: #34d399; }
    html.dark .dbg4 .c-red    { fill: rgba(239, 68, 68, 0.22);  stroke: #f87171; }
    html.dark .dbg4 .c-idle   { fill: rgba(var(--color-neutral-700), 0.35); stroke: rgb(var(--color-neutral-600)); }
    html.dark .dbg4 .line-d   { stroke: rgb(var(--color-neutral-500)); }
    html.dark .dbg4 .line-r   { stroke: #f87171; }
    html.dark .dbg4 .line-b   { stroke: #60a5fa; }
    html.dark .dbg4 .line-g   { stroke: #34d399; }
  </style>
  <defs>
    <marker id="dbg4-arr-r" viewBox="0 0 10 10" refX="8" refY="5" markerWidth="6" markerHeight="6" orient="auto"><path d="M1,1 L9,5 L1,9 z" fill="#ef4444"/></marker>
    <marker id="dbg4-arr-b" viewBox="0 0 10 10" refX="8" refY="5" markerWidth="6" markerHeight="6" orient="auto"><path d="M1,1 L9,5 L1,9 z" fill="#3b82f6"/></marker>
    <marker id="dbg4-arr-g" viewBox="0 0 10 10" refX="8" refY="5" markerWidth="6" markerHeight="6" orient="auto"><path d="M1,1 L9,5 L1,9 z" fill="#10b981"/></marker>
  </defs>
  <g class="dbg4">
    <text x="410" y="26" text-anchor="middle" class="t-title">智能指针盲区：shared_ptr 循环引用成孤岛 vs weak_ptr 破环</text>
    <rect x="18" y="46" width="378" height="270" rx="10" class="c-panel"/>
    <text x="207" y="72" text-anchor="middle" class="t-head-r">双向 shared_ptr（离开作用域后强计数仍为 1）</text>
    <rect x="44" y="88" width="124" height="42" rx="6" class="c-idle"/>
    <text x="106" y="106" text-anchor="middle" class="t-lbl">栈变量 a</text>
    <text x="106" y="123" text-anchor="middle" class="t-sub">出作用域销毁</text>
    <rect x="248" y="88" width="124" height="42" rx="6" class="c-idle"/>
    <text x="310" y="106" text-anchor="middle" class="t-lbl">栈变量 b</text>
    <text x="310" y="123" text-anchor="middle" class="t-sub">出作用域销毁</text>
    <line x1="106" y1="130" x2="106" y2="168" class="line-d"/>
    <text x="120" y="153" class="t-r">✕</text>
    <line x1="310" y1="130" x2="310" y2="168" class="line-d"/>
    <text x="324" y="153" class="t-r">✕</text>
    <rect x="36" y="172" width="140" height="76" rx="8" class="c-red"/>
    <text x="106" y="194" text-anchor="middle" class="t-lbl">堆：Node 1</text>
    <text x="106" y="214" text-anchor="middle" class="t-r">强计数：2 → 1</text>
    <text x="106" y="234" text-anchor="middle" class="t-sub">next: shared_ptr</text>
    <rect x="240" y="172" width="140" height="76" rx="8" class="c-red"/>
    <text x="310" y="194" text-anchor="middle" class="t-lbl">堆：Node 2</text>
    <text x="310" y="214" text-anchor="middle" class="t-r">强计数：2 → 1</text>
    <text x="310" y="234" text-anchor="middle" class="t-sub">prev: shared_ptr</text>
    <line x1="176" y1="196" x2="236" y2="196" class="line-r" marker-end="url(#dbg4-arr-r)"/>
    <text x="208" y="189" text-anchor="middle" class="t-r">next</text>
    <line x1="240" y1="226" x2="180" y2="226" class="line-r" marker-end="url(#dbg4-arr-r)"/>
    <text x="208" y="242" text-anchor="middle" class="t-r">prev</text>
    <rect x="36" y="266" width="344" height="34" rx="6" class="c-red"/>
    <text x="208" y="287" text-anchor="middle" class="t-lbl">强计数永不归零 → 堆上孤岛，~Node 永不执行</text>
    <rect x="424" y="46" width="378" height="270" rx="10" class="c-panel"/>
    <text x="613" y="72" text-anchor="middle" class="t-head-g">回边改为 weak_ptr（离开作用域立即释放）</text>
    <rect x="450" y="88" width="124" height="42" rx="6" class="c-idle"/>
    <text x="512" y="106" text-anchor="middle" class="t-lbl">栈变量 a</text>
    <text x="512" y="123" text-anchor="middle" class="t-sub">销毁 → 计数归 0</text>
    <rect x="654" y="88" width="124" height="42" rx="6" class="c-idle"/>
    <text x="716" y="106" text-anchor="middle" class="t-lbl">栈变量 b</text>
    <text x="716" y="123" text-anchor="middle" class="t-sub">销毁 → 计数减 1</text>
    <line x1="512" y1="130" x2="512" y2="168" class="line-d"/>
    <line x1="716" y1="130" x2="716" y2="168" class="line-d"/>
    <rect x="442" y="172" width="140" height="76" rx="8" class="c-green"/>
    <text x="512" y="194" text-anchor="middle" class="t-lbl">堆：Node 1</text>
    <text x="512" y="214" text-anchor="middle" class="t-g">强计数：1 → 0</text>
    <text x="512" y="234" text-anchor="middle" class="t-sub">先析构释放 next</text>
    <rect x="646" y="172" width="140" height="76" rx="8" class="c-green"/>
    <text x="716" y="194" text-anchor="middle" class="t-lbl">堆：Node 2</text>
    <text x="716" y="214" text-anchor="middle" class="t-g">强计数：2→1→0</text>
    <text x="716" y="234" text-anchor="middle" class="t-sub">随后析构并释放</text>
    <line x1="582" y1="196" x2="642" y2="196" class="line-b" marker-end="url(#dbg4-arr-b)"/>
    <text x="614" y="189" text-anchor="middle" class="t-b">shared</text>
    <line x1="646" y1="226" x2="586" y2="226" class="line-g" marker-end="url(#dbg4-arr-g)"/>
    <text x="614" y="242" text-anchor="middle" class="t-g">weak</text>
    <rect x="442" y="266" width="344" height="34" rx="6" class="c-green"/>
    <text x="614" y="287" text-anchor="middle" class="t-lbl">weak_ptr 不增强计数 → Node 1 与 Node 2 依次释放</text>
  </g>
</svg>
</figure>

把双向链表或父子节点的回边改成 `std::weak_ptr` 后，对象释放顺序如下（Valgrind 验证 `0 bytes in 0 blocks`）：

```cpp
#include <iostream>
#include <memory>

struct Node {
    int id;
    std::shared_ptr<Node> next;
    std::weak_ptr<Node> prev; // 回边使用 weak_ptr，不增加强引用计数

    explicit Node(int v) : id(v) {}
    ~Node() { std::cout << "~Node(" << id << ")\n"; }
};

int main() {
    {
        auto a = std::make_shared<Node>(1);
        auto b = std::make_shared<Node>(2);
        a->next = b; // Node 2 强计数变为 2
        b->prev = a; // Node 1 强计数保持 1，仅弱计数 +1
    } // 离开作用域依次输出 ~Node(1) 和 ~Node(2)，无内存泄漏
    return 0;
}
```

对于多态基类，同样要养成声明虚析构函数的习惯：

```cpp
#include <memory>
#include <string>

struct Base {
    virtual ~Base() = default; // 通过基类指针删除派生类时，确保完整执行派生类析构
};

struct Derived : Base {
    std::string payload = "需要由派生类析构释放的堆字符串资源";
};

int main() {
    std::unique_ptr<Base> ptr = std::make_unique<Derived>();
    (void)ptr;
    return 0;
}
```

### 3. 日常防漏工程核查清单

发版或 Code Review 前可按以下条目逐项核对：

- [ ] **所有权优先用标准容器与智能指针**：默认用 `std::vector`、`std::string`、`std::unique_ptr`；确需共享所有权再用 `std::shared_ptr`，双向引用立刻配 `std::weak_ptr`。
- [ ] **拉高编译告警**：开发与 CI 默认打开 `-Wall -Wextra -Wnon-virtual-dtor`，把漏写虚析构等隐患拦在编译期。
- [ ] **测试阶段常驻 Sanitizers**：单元测试常态开启 `-fsanitize=address,undefined`；关键模块发布前补跑一轮 Valgrind Memcheck。
- [ ] **线上提前留好观测与事后入口**：生产构建保留分离的 `.debug` 符号归档、确认 `LimitCORE` 与磁盘配额策略、对长驻服务监控 `VmRSS` 趋势并在异常上涨时接入低开销堆剖析。
