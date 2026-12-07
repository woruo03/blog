---
title: "gdb 命令指南"
date: 2026-11-30
lastmod: 2026-12-07
description: "GNU 调试器 gdb 的常用场景与命令速查，涵盖现场调试、Core Dump 事后分析、附着进程排查死锁、按场景高频命令表、内置 help 常用 10 大分类索引与 TUI 分屏技巧。"
summary: "gdb 命令指南：梳理三种调试入口模型、按场景分类的高频命令速查、内置 help 常用 10 大命令类索引，以及条件断点、watch 观察点、多线程抓栈与符号分离实战。"
tags: ["Linux", "命令行", "GDB", "符号调试", "问题排查"]
categories: ["学习笔记"]
series: ["linux-commands"]
series_order: 6
slug: "linux-cmd-gdb"
draft: false
showTableOfContents: true
showZenMode: true
---

`gdb`（GNU Debugger）是 Linux 下 C/C++ 最常用的源码级与指令级调试器，既可以在本地单步运行复现 Bug，也能离线加载 Core Dump 还原崩溃现场，或附着到运行中的进程排查卡死与死锁。

---

## 一、 常用在什么地方

| 典型场景                   | 解决的问题                                                           | 常见配合工具                     |
| :------------------------- | :------------------------------------------------------------------- | :------------------------------- |
| **本地可复现崩溃调试**     | 用 `-g` 编译后直接拉起运行，崩溃时自动停在现场查看调用栈与变量       | `g++ -g -O0`                     |
| **离线分析 Core Dump**     | 加载线上抓回的 `core` 与同版本二进制 / `.debug` 符号，事后还原现场   | `coredumpctl`、`objcopy`         |
| **附着进程查卡死与死锁**   | 进程 CPU 飙高或无响应时，打印全部线程调用栈（`thread apply all bt`） | `top -H`、`ps`                   |
| **定位“变量莫名被改写”**   | 用硬件观察点（`watch`）或条件断点，精确拦住改写内存或触发边界的那一刻 | `ASan` / `UBSan`                 |
| **底层内存与汇编排查**     | 检查原始栈内存（`x`）、寄存器状态与反汇编指令（`disassemble`）       | `objdump`、`readelf`             |

无论通过哪种入口接入目标程序，进入 `(gdb)` 提示符后日常操作都围绕“运行控制、断点观察、栈与线程、数据与 TUI”四个分区展开：

<figure class="not-prose my-6">
<svg class="w-full h-auto" viewBox="0 0 820 348" role="img" aria-label="GDB 三种调试入口与核心交互命令分区工作模型示意图" xmlns="http://www.w3.org/2000/svg">
  <style>
    .gdb1 { font-family: ui-sans-serif, system-ui, -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, "Noto Sans SC", sans-serif; }
    .gdb1 .t-title { font-size: 15px; font-weight: 700; fill: rgb(var(--color-neutral-800)); }
    .gdb1 .t-head  { font-size: 13.5px; font-weight: 700; fill: rgb(var(--color-neutral-800)); }
    .gdb1 .t-lbl   { font-size: 12.5px; font-weight: 600; fill: rgb(var(--color-neutral-800)); }
    .gdb1 .t-sub   { font-size: 12px; fill: rgb(var(--color-neutral-500)); }
    .gdb1 .t-code  { font-size: 12px; font-weight: 600; font-family: ui-monospace, SFMono-Regular, Menlo, Consolas, monospace; fill: rgb(var(--color-neutral-800)); }
    .gdb1 .t-b     { font-size: 12.5px; font-weight: 700; fill: #2563eb; }
    .gdb1 .t-r     { font-size: 12.5px; font-weight: 700; fill: #dc2626; }
    .gdb1 .t-v     { font-size: 12.5px; font-weight: 700; fill: #7c3aed; }
    .gdb1 .t-g     { font-size: 12.5px; font-weight: 700; fill: #059669; }
    .gdb1 .c-panel  { fill: rgba(var(--color-neutral-200), 0.25); stroke: rgb(var(--color-neutral-300)); stroke-width: 1.2; }
    .gdb1 .c-blue   { fill: rgba(59, 130, 246, 0.14); stroke: #2563eb; stroke-width: 1.5; }
    .gdb1 .c-green  { fill: rgba(16, 185, 129, 0.14); stroke: #059669; stroke-width: 1.5; }
    .gdb1 .c-violet { fill: rgba(139, 92, 246, 0.14); stroke: #7c3aed; stroke-width: 1.5; }
    .gdb1 .c-red    { fill: rgba(239, 68, 68, 0.13);  stroke: #dc2626; stroke-width: 1.5; }
    .gdb1 .c-amber  { fill: rgba(245, 158, 11, 0.16); stroke: #d97706; stroke-width: 1.5; }
    .gdb1 .line-n   { stroke: rgb(var(--color-neutral-500)); stroke-width: 1.8; fill: none; }
    html.dark .gdb1 .t-title { fill: rgb(var(--color-neutral-100)); }
    html.dark .gdb1 .t-head  { fill: rgb(var(--color-neutral-100)); }
    html.dark .gdb1 .t-lbl   { fill: rgb(var(--color-neutral-100)); }
    html.dark .gdb1 .t-sub   { fill: rgb(var(--color-neutral-400)); }
    html.dark .gdb1 .t-code  { fill: rgb(var(--color-neutral-100)); }
    html.dark .gdb1 .t-b     { fill: #60a5fa; }
    html.dark .gdb1 .t-r     { fill: #f87171; }
    html.dark .gdb1 .t-v     { fill: #a78bfa; }
    html.dark .gdb1 .t-g     { fill: #34d399; }
    html.dark .gdb1 .c-panel  { fill: rgba(var(--color-neutral-800), 0.35); stroke: rgb(var(--color-neutral-700)); }
    html.dark .gdb1 .c-blue   { fill: rgba(59, 130, 246, 0.22); stroke: #60a5fa; }
    html.dark .gdb1 .c-green  { fill: rgba(16, 185, 129, 0.22); stroke: #34d399; }
    html.dark .gdb1 .c-violet { fill: rgba(139, 92, 246, 0.24); stroke: #a78bfa; }
    html.dark .gdb1 .c-red    { fill: rgba(239, 68, 68, 0.22);  stroke: #f87171; }
    html.dark .gdb1 .c-amber  { fill: rgba(245, 158, 11, 0.22); stroke: #fbbf24; }
    html.dark .gdb1 .line-n   { stroke: rgb(var(--color-neutral-400)); }
  </style>
  <defs>
    <marker id="gdb1-arr-n" viewBox="0 0 10 10" refX="8" refY="5" markerWidth="6" markerHeight="6" orient="auto"><path d="M1,1 L9,5 L1,9 z" fill="rgb(var(--color-neutral-400))"/></marker>
  </defs>
  <g class="gdb1">
    <text x="410" y="26" text-anchor="middle" class="t-title">GDB 调试工作模型：三种接入方式与核心交互命令分区</text>
    <rect x="18" y="48" width="226" height="282" rx="10" class="c-panel"/>
    <text x="131" y="73" text-anchor="middle" class="t-head">三种调试入口</text>
    <rect x="32" y="88" width="198" height="68" rx="8" class="c-blue"/>
    <text x="131" y="109" text-anchor="middle" class="t-lbl">现场启动调试</text>
    <text x="131" y="128" text-anchor="middle" class="t-code">gdb ./app</text>
    <text x="131" y="146" text-anchor="middle" class="t-sub">本地稳定复现与单步排查</text>
    <rect x="32" y="168" width="198" height="68" rx="8" class="c-red"/>
    <text x="131" y="189" text-anchor="middle" class="t-lbl">离线分析 Core Dump</text>
    <text x="131" y="208" text-anchor="middle" class="t-code">gdb ./app core</text>
    <text x="131" y="226" text-anchor="middle" class="t-sub">还原线上崩溃调用栈现场</text>
    <rect x="32" y="248" width="198" height="68" rx="8" class="c-amber"/>
    <text x="131" y="269" text-anchor="middle" class="t-lbl">附着运行中进程</text>
    <text x="131" y="288" text-anchor="middle" class="t-code">gdb -p &lt;pid&gt;</text>
    <text x="131" y="306" text-anchor="middle" class="t-sub">查死锁/卡死（会挂起目标）</text>
    <line x1="244" y1="189" x2="290" y2="189" class="line-n" marker-end="url(#gdb1-arr-n)"/>
    <text x="267" y="179" text-anchor="middle" class="t-sub">接入</text>
    <rect x="294" y="48" width="508" height="282" rx="10" class="c-panel"/>
    <text x="548" y="73" text-anchor="middle" class="t-head">GDB 交互命令分区（支持无歧义缩写、Tab 补全与回车重复）</text>
    <rect x="312" y="90" width="228" height="106" rx="8" class="c-blue"/>
    <text x="426" y="113" text-anchor="middle" class="t-b">运行与单步（running）</text>
    <text x="328" y="138" class="t-lbl">r / c / q：启动、继续、退出</text>
    <text x="328" y="160" class="t-lbl">n / s / fin：越过、进入、跳出</text>
    <text x="328" y="182" class="t-sub">start / attach / kill</text>
    <rect x="556" y="90" width="228" height="106" rx="8" class="c-red"/>
    <text x="670" y="113" text-anchor="middle" class="t-r">断点与观察（breakpoints）</text>
    <text x="572" y="138" class="t-lbl">b main.cpp:42：下断点</text>
    <text x="572" y="160" class="t-lbl">b 42 if i==10：条件断点</text>
    <text x="572" y="182" class="t-sub">watch x / info b / d 1</text>
    <rect x="312" y="210" width="228" height="106" rx="8" class="c-violet"/>
    <text x="426" y="233" text-anchor="middle" class="t-v">调用栈与线程（stack / status）</text>
    <text x="328" y="258" class="t-lbl">bt / bt full：完整调用栈</text>
    <text x="328" y="280" class="t-lbl">f N / up / down：切栈帧</text>
    <text x="328" y="302" class="t-lbl">thread apply all bt：全线程</text>
    <rect x="556" y="210" width="228" height="106" rx="8" class="c-green"/>
    <text x="670" y="233" text-anchor="middle" class="t-g">数据、汇编与分屏（data / tui）</text>
    <text x="572" y="258" class="t-lbl">p x / info locals / l：变量源码</text>
    <text x="572" y="280" class="t-lbl">x/16gx $rsp / disassemble</text>
    <text x="572" y="302" class="t-sub">layout src / Ctrl+X A / help</text>
  </g>
</svg>
</figure>

---

## 二、 最常用的命令速查

GDB 允许使用不产生歧义的最短命令缩写（如 `b` 对应 `break`、`fin` 对应 `finish`），支持 `<Tab>` 补全命令和函数名；在空提示符下直接按回车会**重复执行上一条命令**，连续单步 `n` / `s` 时十分顺手。

### 1. 高频调试命令（按操作场景）

| 分类           | 常用命令（括号内为常用缩写）                                                                      | 作用说明                                                                                              |
| :------------- | :------------------------------------------------------------------------------------------------ | :---------------------------------------------------------------------------------------------------- |
| **启动与控制** | `run [args]` (`r`) / `start` / `continue` (`c`) / `attach <pid>` / `kill` / `quit` (`q`)          | 启动程序（可传命令行参数）/ 启动并停在 `main` 入口 / 继续运行至下一断点 / 附着进程 / 终止进程 / 退出  |
| **断点与观察** | `break main.cpp:42` (`b`) / `b 42 if i==10` / `watch <expr>`                                      | 在指定函数或源码行打断点；支持按条件触发；`watch` 监控变量或内存被修改时自动中断                      |
| **管理断点**   | `info breakpoints` (`info b`) / `delete 1` (`d 1`) / `disable` / `enable`                         | 查看所有断点及编号 / 删除 1 号断点（不加编号则删除全部）/ 临时禁用或恢复断点                          |
| **单步执行**   | `next` (`n`) / `step` (`s`) / `finish` (`fin`)                                                    | 单步越过函数调用 / 单步进入函数内部 / 跑完当前函数并停在返回位置                                      |
| **调用栈检查** | `bt` / `bt full` / `frame <n>` (`f <n>`) / `up` / `down`                                          | 打印调用栈（加 `full` 连同各帧局部变量输出）/ 切到第 `n` 层栈帧 / 向调用方或被调方上下切帧            |
| **多线程排查** | `info threads` / `thread <id>` / `thread apply all bt`                                            | 列出所有线程（`*` 标注当前线程）/ 切换到指定线程 / 一次性打印全部线程的调用栈                         |
| **数据与源码** | `print x` (`p x`) / `info args` / `info locals` / `list` (`l`) / `x/<fmt> <addr>` / `disassemble` | 打印变量或表达式 / 查看实参与局部变量 / 查看附近源码 / 查看原始内存（如 `x/16gx $rsp`）/ 反汇编       |
| **文件与分屏** | `file` / `core-file` / `add-symbol-file` / `tui enable` / `layout src` / `layout regs`            | 会话内加载程序、Core 或符号文件；开启终端分屏（TUI，快捷键 `Ctrl+X A`）同屏看源码或寄存器             |

### 2. GDB 内置 `help` 常用 10 大命令类索引

记不清完整选项时，无需切出终端搜索，直接在 GDB 内输入 `help <分类名>`（如 `help stack`）或 `apropos <关键词>` 即可按分类或正则查阅完整文档（GDB 内置共 14 类，下表整理日常排障最常用的 10 类，略去低频的 `internals`、`obscure`、`tracepoints`、`user-defined`）：

| `help` 分类名         | 分类说明               | 代表命令                                                    |
| :-------------------- | :--------------------- | :---------------------------------------------------------- |
| `essential`           | 核心入门命令           | `start`、`b`、`c`、`n`、`s`、`bt`、`p`、`l`、`watch`、`d`   |
| `breakpoints`         | 断点与观察点管理       | `b`（断点）、`watch`（监控变量修改）、`d`（删断点）         |
| `running`             | 运行与单步执行控制     | `r`、`c`、`n`、`s`、`fin`、`attach`、`kill`                 |
| `stack`               | 调用栈与栈帧检查       | `bt`、`f`（切栈帧）、`up` / `down`（上下切帧）              |
| `data`                | 查看与修改数据、反汇编 | `p`（打印变量）、`x`（查内存）、`disassemble`（反汇编）     |
| `status`              | 进程与调试器状态查询   | `info threads`、`info registers`、`info b`、`show`          |
| `files`               | 程序、Core 与符号管理  | `file`、`core-file`、`list`（看源码）、`add-symbol-file`    |
| `text-user-interface` | 终端分屏界面（TUI）    | `tui enable`、`layout src`（源码）、`layout regs`（寄存器） |
| `support`             | 辅助工具与环境配置     | `set`、`help`、`apropos`、`shell`（执行外部 Shell）、`q`    |
| `aliases`             | 自定义命令别名         | `alias`（为常用长命令定义简短别名）                         |

---

## 三、 高频实战组合

### 1. 用条件断点与 `watch` 抓“变量莫名被改坏”

遇到循环执行上千次才在特定迭代出错，或者某个结构体字段在不明位置被覆盖，不要手工单步：

```text
# 只在 i == 999 时停在第 42 行
(gdb) b worker.cpp:42 if i == 999
(gdb) run

# 用 -l（location）监控字段所在内存地址，不限字段类型，离开当前栈帧后依然有效
(gdb) watch -l ctx->state
(gdb) continue
```

### 2. 非交互式一次性导出全线程栈（查死锁 / 卡死）

线上测试环境进程卡死但不想长时间停留在交互终端里时，可以用 `-batch` 瞬时抓取所有线程调用栈并立刻 detach：

```bash
sudo gdb -batch -ex "set pagination off" -ex "thread apply all bt" -p <pid> > threads_bt.txt
```

### 3. 配合分离符号表与 TUI 分屏

```bash
# 1. 加载线上瘦身后的程序、独立 .debug 符号（由 objcopy 剥离）与 Core 文件
gdb -s myapp.debug -e myapp -c myapp.core

# 2. 直接以终端分屏模式启动，一边看源码一边敲命令（会话内按 Ctrl+X A 可随时开关）
gdb -tui ./myapp
```

---

## 四、 易错点与排坑备忘

> [!WARNING]
> **`gdb -p <pid>` 附着期间会暂停整个目标进程。**
> 哪怕只看几秒调用栈，带心跳检查、分布式锁租约或超时熔断的线上核心服务也可能被摘除或触发雪崩。生产环境确需查栈优先评估影响窗口，或尽量用 `-batch` 快速抓取后立即退出。

1. **变量显示 `<optimized out>` 或单步上下乱跳**：说明程序编译时带了 `-O2` / `-O3` 优化，编译器把变量放进寄存器或内联重排了指令。本地复现调试建议用 `-O0 -g` 或 `-Og -g` 重新编译。
2. **线上 Core Dump 不要配“事后重新编译”的二进制**：哪怕只改了无关代码或编译器版本，指令地址偏移和 Build-ID 一变，GDB 还原出来的栈帧就会错乱或满屏 `??`。正确做法是在发布构建阶段就用 `objcopy` 剥离并归档同版本的 `.debug` 文件（见下方卡片）。
3. **踩内存崩溃单靠 GDB 往往只能看到“受害现场”**：堆越界或释放后使用（Use-After-Free）经常滞后很久才在无关的 `new` / `delete` 里崩溃；可复现场景下应优先配合 ASan / UBSan 抓第一案发现场，完整的崩溃定位与内存泄漏排查链路见 [C++ 问题排查专题](/posts/cpp-troubleshooting/)。

{{< article link="/posts/linux-cmd-objcopy/" showSummary=true >}}
