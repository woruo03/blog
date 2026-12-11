---
title: "gdb 命令指南"
date: 2026-11-30
lastmod: 2026-12-10
description: "GNU 调试器 gdb 的常用场景与命令速查，涵盖现场调试、Core Dump 事后分析、附着进程排查多线程死锁实战、按场景高频命令表、内置 help 常用 10 大分类索引与 TUI 分屏技巧。"
summary: "gdb 命令指南：梳理三种调试入口模型、高频命令速查与内置 help 10 大分类，并结合实测演练附着进程定位 C++ 多线程死锁、查看互斥锁 __owner 与 TUI 源码分屏。"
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

{{< badge >}}GNU GDB{{< /badge >}} {{< badge >}}C/C++ 调试{{< /badge >}}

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

使用 GDB 分两层：先用**命令行启动选项**把程序、运行中进程或 Core 文件挂进调试器，进入 `(gdb)` 提示符后再敲**交互命令**。交互模式下支持不产生歧义的最短缩写（如 `b` 对应 `break`、`bt f` 对应 `bt full`、`t 2` 对应 `thread 2`、`fin` 对应 `finish`）与 <kbd>Tab</kbd> 补全；空提示符下直接按回车会**重复执行上一条命令**，连续单步 `n` / `s` 时很顺手。

### 1. 常用命令行启动选项

| 选项                          | 作用说明                                           | 单选项最简示例                            |
| :---------------------------- | :------------------------------------------------- | :---------------------------------------- |
| `-q` / `--quiet`              | 静默启动，不打印冗长的版权和版本横幅               | `gdb -q ./myapp`                          |
| `--args`                      | 把可执行文件之后的参数原样传给被调试程序           | `gdb --args ./myapp --port 8080`          |
| `-p <pid>`                    | 附着（attach）到正在运行的进程                     | `gdb -p 14820`                            |
| `-c <core>`                   | 加载 Core Dump 文件做崩溃事后分析                  | `gdb ./myapp -c myapp.core`               |
| `-s <符号文件>`               | 指定独立的 `.debug` 调试符号文件                   | `gdb -s myapp.debug ./myapp`              |
| `-e <程序>`                   | 显式指定可执行文件路径（常与 `-s`、`-c` 搭配）     | `gdb -e ./myapp`                          |
| `-ex "<命令>"`                | 启动后自动执行一条 GDB 交互命令（可重复传多个）    | `gdb -ex "bt" ./myapp myapp.core`         |
| `-batch` / `--batch`          | 执行完 `-ex` 指定的命令后立刻退出，不进入交互界面  | `gdb -batch -ex "bt" ./myapp myapp.core`  |
| `-tui` / `--tui`              | 启动终端分屏界面（上半屏高亮源码，下半屏敲命令）   | `gdb -tui ./myapp`                        |

### 2. 高频交互命令（按操作场景）

| 分类           | 常用命令（括号内为常用缩写）                                                                                | 作用说明                                                                                                          |
| :------------- | :---------------------------------------------------------------------------------------------------------- | :---------------------------------------------------------------------------------------------------------------- |
| **启动与控制** | `run [args]` (`r`) / `start` / `continue` (`c`) / `attach <pid>` / `detach` / `kill` / `quit` (`q`)         | 启动程序（可传参数）/ 停在 `main` 入口 / 继续运行至下一断点 / 附着进程 / 断开并放行进程 / 终止进程 / 退出         |
| **断点与观察** | `break main.cpp:42` (`b`) / `b 42 if i==10` / `watch <expr>`                                                | 在指定函数或源码行打断点；支持按条件触发；`watch` 监控变量或内存被修改时中断                                      |
| **管理断点**   | `info breakpoints` (`info b`) / `delete 1` (`d 1`) / `disable` / `enable`                                   | 查看所有断点及编号 / 删除 1 号断点（省略编号则全删）/ 临时禁用或恢复断点                                          |
| **单步执行**   | `next` (`n`) / `step` (`s`) / `finish` (`fin`)                                                              | 单步越过函数调用 / 单步进入函数内部 / 跑完当前函数并停在返回位置                                                  |
| **调用栈检查** | `bt` / `bt full` (`bt f`) / `frame <n>` (`f <n>`) / `up` / `down`                                           | 打印调用栈（加 `full` 同时输出各帧局部变量）/ 切到第 `n` 层栈帧 / 向调用方或被调方上下切帧                        |
| **多线程排查** | `info threads` / `thread <id>` (`t <id>`) / `thread apply all bt`                                           | 列出所有线程（`*` 标出当前线程）/ 切换到指定线程 / 一次性打印全部线程的调用栈                                     |
| **数据与源码** | `print x` (`p x`) / `info args` / `info locals` / `list` (`l`) / `x/<fmt> <addr>` / `disassemble`           | 打印变量或表达式 / 查看实参与局部变量 / 查看附近源码 / 查看原始内存（如 `x/16gx $rsp`）/ 反汇编                   |
| **文件与分屏** | `file` / `core-file` / `symbol-file` / `tui enable` / `layout src` / `layout regs`                      | 会话内加载程序、Core 或独立 `.debug` 符号[^1]；开启终端分屏（TUI，按 <kbd>Ctrl</kbd> + <kbd>X</kbd> 再按 <kbd>A</kbd> 开关）高亮查看源码或寄存器 |

### 3. GDB 内置 `help` 常用 10 大命令类索引

记不清完整选项时，不必切出终端搜索，直接在 GDB 里输入 `help <分类名>`（如 `help stack`）或 `apropos <关键词>` 就能按分类或正则查阅文档（GDB 内置共 14 类）。

> [!TIP]- 展开查看 GDB `help` 常用 10 大命令类索引（略去 `internals`/`obscure`/`tracepoints`/`user-defined`）
> | `help` 分类名         | 分类说明               | 代表命令                                                      |
> | :-------------------- | :--------------------- | :------------------------------------------------------------ |
> | `essential`           | 核心入门命令           | `start`、`b`、`c`、`n`、`s`、`bt`、`p`、`l`、`watch`、`d`     |
> | `breakpoints`         | 断点与观察点管理       | `b`（断点）、`watch`（监控变量修改）、`d`（删断点）           |
> | `running`             | 运行与单步执行控制     | `r`、`c`、`n`、`s`、`fin`、`attach`、`detach`、`kill`         |
> | `stack`               | 调用栈与栈帧检查       | `bt`、`f`（切栈帧）、`up` / `down`（上下切帧）                |
> | `data`                | 查看与修改数据、反汇编 | `p`（打印变量）、`x`（查内存）、`disassemble`（反汇编）       |
> | `status`              | 进程与调试器状态查询   | `info threads`、`info registers`、`info b`、`show`            |
> | `files`               | 程序、Core 与符号管理  | `file`、`core-file`、`list`（看源码）、`symbol-file`          |
> | `text-user-interface` | 终端分屏界面（TUI）    | `tui enable`、`layout src`（源码）、`layout regs`（寄存器）   |
> | `support`             | 辅助工具与环境配置     | `set`、`help`、`apropos`、`shell`（执行外部 Shell）、`q`      |
> | `aliases`             | 自定义命令别名         | `alias`（为常用长命令定义简短别名）                           |

---

## 三、 高频实战组合

### 1. 用条件断点与 `watch` 抓“变量莫名被改坏”

循环跑上千次才在某一次迭代出错，或结构体字段在不明位置被改写时，直接用条件断点和观察点拦住现场：

```text
# 只在 i == 999 时停在第 42 行
(gdb) b worker.cpp:42 if i == 999
(gdb) run

# 用 -l（location）监控字段所在内存地址，不限字段类型，离开当前栈帧后依然有效
(gdb) watch -l ctx->state
(gdb) continue
```

### 2. 附着进程排查多线程死锁（含实测）

程序长时间卡住、CPU 占用接近 0 时，除了等 I/O，常见原因就是多线程互斥锁死锁。下面用一段最小复现代码（`./src/main.cpp`）演示如何附着进程并查出互相卡住的持锁线程：

```cpp
#include <mutex>
#include <thread>
std::mutex mtx_1, mtx_2;

int main() {
    std::thread t1([&]() {
        std::scoped_lock<std::mutex> lock(mtx_1);
        std::this_thread::sleep_for(std::chrono::seconds(1));
        std::scoped_lock<std::mutex> lock2(mtx_2);
    });
    std::thread t2([&]() {
        std::scoped_lock<std::mutex> lock2(mtx_2);
        std::this_thread::sleep_for(std::chrono::seconds(1));
        std::scoped_lock<std::mutex> lock(mtx_1);
    });
    t2.join();
    t1.join();
    return 0;
}
```

带 `-g` 编译后放后台运行，拿到 PID 再用 `gdb -p` 附着上去（注意 Bash/Zsh 和 Fish 获取后台任务 PID 的变量不同）：

```bash
clang++ -std=c++17 ./src/main.cpp -g -o 2006
./2006 &

# Bash / Zsh 获取后台进程 PID
PID=$!
# Fish 获取后台进程 PID
# set PID $last_pid

gdb -p "$PID"
```

在 Fedora 等支持 `debuginfod` 的系统上，附着时会询问是否自动下载调试信息；选 `y` 后，glibc 内部的 `futex_wait` 参数和行号都会完整解析出来。进入 `(gdb)` 后按以下四步收敛死锁闭环（下方实测输出折叠了中间的标准库调用帧）：

{{< steps >}}
{{< step number="1" title="列出全部线程与 LWP（info threads）" >}}
确认哪些线程停在 `futex_wait`，记下它们正在等待的互斥锁地址与对应的内核线程号（LWP）。
{{< /step >}}
{{< step number="2" title="导出全线程调用栈（thread apply all bt）" >}}
快速锁定每个阻塞线程停在业务源码的哪一行、准备加哪一把锁。
{{< /step >}}
{{< step number="3" title="反查互斥锁当前持有者（__data.__owner）" >}}
打印两把 `std::mutex` 内部记录的持锁 LWP，验证是否形成“你等我的锁、我等你的锁”的交叉闭环。
{{< /step >}}
{{< step number="4" title="切线程与栈帧核对局部变量（t / f / bt f）" >}}
用 `t <id>` 切到目标线程并执行 `bt f` 或 `f <n>`，核实该线程已经持有的锁对象与业务上下文。
{{< /step >}}
{{< /steps >}}

```text
# 1. 查看所有线程与内核线程号（LWP），先锁定各线程停在哪个锁上
(gdb) info threads
  Id   Target Id                                  Frame
* 1    Thread 0x7f880e2e7780 (LWP 1076862) "2006" __syscall_cancel_arch () at ../sysdeps/unix/sysv/linux/x86_64/syscall_cancel.S:56
  2    Thread 0x7f880d6006c0 (LWP 1076865) "2006" futex_wait (futex_word=0x405088 <mtx_1>, expected=2, private=0)
  3    Thread 0x7f880de016c0 (LWP 1076864) "2006" futex_wait (futex_word=0x4050b0 <mtx_2>, expected=2, private=0)

# 2. 打印全部线程调用栈，直接定位到业务源码行号
(gdb) thread apply all bt

Thread 3 (Thread 0x7f880de016c0 (LWP 1076864) "2006"):
#0  futex_wait (futex_word=0x4050b0 <mtx_2>, expected=2, private=0) at ../sysdeps/nptl/futex-internal.h:126
...
#5  std::mutex::lock (this=0x4050b0 <mtx_2>) ...
#6  std::scoped_lock<std::mutex>::scoped_lock (...) ...
#7  0x0000000000402689 in main::$_0::operator() (this=0x10417028) at ./src/main.cpp:9
...

Thread 2 (Thread 0x7f880d6006c0 (LWP 1076865) "2006"):
#0  futex_wait (futex_word=0x405088 <mtx_1>, expected=2, private=0) at ../sysdeps/nptl/futex-internal.h:126
...
#5  std::mutex::lock (this=0x405088 <mtx_1>) ...
#6  std::scoped_lock<std::mutex>::scoped_lock (...) ...
#7  0x0000000000402989 in main::$_1::operator() (this=0x10417188) at ./src/main.cpp:14
...

Thread 1 (Thread 0x7f880e2e7780 (LWP 1076862) "2006"):
#0  __syscall_cancel_arch () ...
...
#5  __pthread_clockjoin_ex (threadid=140222316676800, ...) at pthread_join_common.c:67
#7  std::thread::join (this=0x7ffcc501c9e0) ...
#8  0x0000000000402254 in main () at ./src/main.cpp:16

# 3. 直接打印互斥锁内部持锁线程号（输入 p mtx_1. 后可一路按 <Tab> 补全）
(gdb) p mtx_1._M_mutex.__data.__owner
$1 = 1076864
(gdb) p mtx_2._M_mutex.__data.__owner
$2 = 1076865

# 4. 切到 Thread 2 查看带局部变量的调用栈，核对已持有的锁（想用 l 看业务代码需先 f 7 切帧）
(gdb) t 2
(gdb) bt f
...
#7  0x0000000000402989 in main::$_1::operator() (this=0x10417188) at ./src/main.cpp:14
        lock2 = {_M_device = @0x4050b0}
        lock = {_M_device = @0x405088}
```

对照上面几条输出，三线程与两把锁的循环等待已经闭环（GDB 附着时分配的 Thread Id 顺序不一定等同于线程创建顺序，核对持锁关系以 **LWP 号**为准）：

<figure class="not-prose my-6">
<svg class="w-full h-auto" viewBox="0 0 820 442" role="img" aria-label="GDB 死锁实测还原：三线程阻塞链路与两把互斥锁交叉持有闭环示意图" xmlns="http://www.w3.org/2000/svg">
  <style>
    .gdb2 { font-family: ui-sans-serif, system-ui, -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, "Noto Sans SC", sans-serif; }
    .gdb2 .t-title { font-size: 15px; font-weight: 700; fill: rgb(var(--color-neutral-800)); }
    .gdb2 .t-head  { font-size: 13px; font-weight: 700; fill: rgb(var(--color-neutral-800)); }
    .gdb2 .t-lbl   { font-size: 12.5px; font-weight: 600; fill: rgb(var(--color-neutral-800)); }
    .gdb2 .t-sub   { font-size: 12px; fill: rgb(var(--color-neutral-500)); }
    .gdb2 .t-code  { font-size: 12px; font-weight: 600; font-family: ui-monospace, SFMono-Regular, Menlo, Consolas, monospace; fill: rgb(var(--color-neutral-800)); }
    .gdb2 .t-r     { font-size: 12px; font-weight: 700; fill: #dc2626; }
    .gdb2 .t-g     { font-size: 12px; font-weight: 700; fill: #059669; }
    .gdb2 .t-v     { font-size: 12px; font-weight: 700; fill: #7c3aed; }
    .gdb2 .c-panel { fill: rgba(var(--color-neutral-200), 0.25); stroke: rgb(var(--color-neutral-300)); stroke-width: 1.2; }
    .gdb2 .c-blue  { fill: rgba(59, 130, 246, 0.14); stroke: #2563eb; stroke-width: 1.5; }
    .gdb2 .c-amber { fill: rgba(245, 158, 11, 0.16); stroke: #d97706; stroke-width: 1.5; }
    .gdb2 .c-violet{ fill: rgba(139, 92, 246, 0.14); stroke: #7c3aed; stroke-width: 1.5; }
    .gdb2 .c-red   { fill: rgba(239, 68, 68, 0.13);  stroke: #dc2626; stroke-width: 1.5; stroke-dasharray: 5 3; }
    .gdb2 .line-r  { stroke: #dc2626; stroke-width: 1.8; stroke-dasharray: 6 4; fill: none; }
    .gdb2 .line-g  { stroke: #059669; stroke-width: 1.9; fill: none; }
    .gdb2 .line-v  { stroke: #7c3aed; stroke-width: 1.8; stroke-dasharray: 5 3; fill: none; }
    html.dark .gdb2 .t-title { fill: rgb(var(--color-neutral-100)); }
    html.dark .gdb2 .t-head  { fill: rgb(var(--color-neutral-100)); }
    html.dark .gdb2 .t-lbl   { fill: rgb(var(--color-neutral-100)); }
    html.dark .gdb2 .t-sub   { fill: rgb(var(--color-neutral-400)); }
    html.dark .gdb2 .t-code  { fill: rgb(var(--color-neutral-100)); }
    html.dark .gdb2 .t-r     { fill: #f87171; }
    html.dark .gdb2 .t-g     { fill: #34d399; }
    html.dark .gdb2 .t-v     { fill: #a78bfa; }
    html.dark .gdb2 .c-panel { fill: rgba(var(--color-neutral-800), 0.35); stroke: rgb(var(--color-neutral-700)); }
    html.dark .gdb2 .c-blue  { fill: rgba(59, 130, 246, 0.22); stroke: #60a5fa; }
    html.dark .gdb2 .c-amber { fill: rgba(245, 158, 11, 0.22); stroke: #fbbf24; }
    html.dark .gdb2 .c-violet{ fill: rgba(139, 92, 246, 0.24); stroke: #a78bfa; }
    html.dark .gdb2 .c-red   { fill: rgba(239, 68, 68, 0.22);  stroke: #f87171; }
    html.dark .gdb2 .line-r  { stroke: #f87171; }
    html.dark .gdb2 .line-g  { stroke: #34d399; }
    html.dark .gdb2 .line-v  { stroke: #a78bfa; }
  </style>
  <defs>
    <marker id="gdb2-arr-r" viewBox="0 0 10 10" refX="8" refY="5" markerWidth="6" markerHeight="6" orient="auto"><path d="M1,1 L9,5 L1,9 z" fill="#ef4444"/></marker>
    <marker id="gdb2-arr-g" viewBox="0 0 10 10" refX="8" refY="5" markerWidth="6" markerHeight="6" orient="auto"><path d="M1,1 L9,5 L1,9 z" fill="#10b981"/></marker>
    <marker id="gdb2-arr-v" viewBox="0 0 10 10" refX="8" refY="5" markerWidth="6" markerHeight="6" orient="auto"><path d="M1,1 L9,5 L1,9 z" fill="#8b5cf6"/></marker>
  </defs>
  <g class="gdb2">
    <text x="410" y="26" text-anchor="middle" class="t-title">GDB 死锁实测还原：线程阻塞链路与互斥锁交叉持有闭环</text>
    <rect x="24" y="46" width="268" height="78" rx="8" class="c-blue"/>
    <text x="158" y="69" text-anchor="middle" class="t-head">Thread 3 (t1) · LWP 1076864</text>
    <text x="158" y="91" text-anchor="middle" class="t-code">停在 ./src/main.cpp:9</text>
    <text x="158" y="110" text-anchor="middle" class="t-sub">尝试加锁 mtx_2（0x4050b0）</text>
    <rect x="528" y="46" width="268" height="78" rx="8" class="c-amber"/>
    <text x="662" y="69" text-anchor="middle" class="t-head">std::mutex mtx_2</text>
    <text x="662" y="91" text-anchor="middle" class="t-code">地址 0x4050b0</text>
    <text x="662" y="110" text-anchor="middle" class="t-g">__data.__owner = 1076865</text>
    <rect x="24" y="230" width="268" height="78" rx="8" class="c-amber"/>
    <text x="158" y="253" text-anchor="middle" class="t-head">std::mutex mtx_1</text>
    <text x="158" y="275" text-anchor="middle" class="t-code">地址 0x405088</text>
    <text x="158" y="294" text-anchor="middle" class="t-g">__data.__owner = 1076864</text>
    <rect x="528" y="230" width="268" height="78" rx="8" class="c-blue"/>
    <text x="662" y="253" text-anchor="middle" class="t-head">Thread 2 (t2) · LWP 1076865</text>
    <text x="662" y="275" text-anchor="middle" class="t-code">停在 ./src/main.cpp:14</text>
    <text x="662" y="294" text-anchor="middle" class="t-sub">bt f：已持 lock2(@0x4050b0)</text>
    <line x1="292" y1="85" x2="524" y2="85" class="line-r" marker-end="url(#gdb2-arr-r)"/>
    <text x="410" y="74" text-anchor="middle" class="t-r">等待加锁（futex_wait）</text>
    <text x="410" y="103" text-anchor="middle" class="t-sub">info threads 目标 0x4050b0</text>
    <line x1="662" y1="124" x2="662" y2="226" class="line-g" marker-end="url(#gdb2-arr-g)"/>
    <text x="650" y="172" text-anchor="end" class="t-g">当前持有者</text>
    <text x="650" y="191" text-anchor="end" class="t-code">__owner = 1076865</text>
    <line x1="528" y1="269" x2="296" y2="269" class="line-r" marker-end="url(#gdb2-arr-r)"/>
    <text x="410" y="258" text-anchor="middle" class="t-r">等待加锁（futex_wait）</text>
    <text x="410" y="287" text-anchor="middle" class="t-sub">info threads 目标 0x405088</text>
    <line x1="158" y1="230" x2="158" y2="128" class="line-g" marker-end="url(#gdb2-arr-g)"/>
    <text x="170" y="172" text-anchor="start" class="t-g">当前持有者</text>
    <text x="170" y="191" text-anchor="start" class="t-code">__owner = 1076864</text>
    <rect x="326" y="153" width="168" height="48" rx="10" class="c-red"/>
    <text x="410" y="173" text-anchor="middle" class="t-r">死锁闭环</text>
    <text x="410" y="192" text-anchor="middle" class="t-sub">相互持锁 · 循环等待</text>
    <rect x="528" y="360" width="268" height="68" rx="8" class="c-violet"/>
    <text x="662" y="384" text-anchor="middle" class="t-head">Thread 1 (main) · LWP 1076862</text>
    <text x="662" y="407" text-anchor="middle" class="t-sub">停在 main.cpp:16（等待 t2 退出）</text>
    <line x1="662" y1="360" x2="662" y2="312" class="line-v" marker-end="url(#gdb2-arr-v)"/>
    <text x="650" y="340" text-anchor="end" class="t-v">t2.join() 阻塞等待</text>
    <rect x="24" y="342" width="472" height="86" rx="8" class="c-panel"/>
    <text x="40" y="364" class="t-lbl">GDB 证据对照（如何把线程与锁连成闭环）</text>
    <text x="40" y="386" class="t-sub">1. info threads / all bt：定位各线程 LWP、源码行号与 futex_wait 目标锁</text>
    <text x="40" y="408" class="t-sub">2. p mtx._M_mutex.__data.__owner：确认持锁 LWP，验证交叉闭环</text>
  </g>
</svg>
</figure>

定位完现场后，注意三件事：

- **字段依赖平台实现**：`._M_mutex.__data.__owner` 是 Linux 下 `libstdc++` 搭配 `glibc`（NPTL）的内部字段，保存的是内核线程号（LWP）；更换标准库或平台后成员路径可能不同。
- **区分 `detach` 和 `kill`**：本地复现完死锁程序，可以直接在 GDB 里 `kill` 再 `q` 结束挂死进程；如果附着的是测试或线上服务，看完堆栈应执行 `detach`（或直接 `q` 确认放行），避免把目标进程杀掉。
- **代码侧修法**：本例死锁源于两条线程按相反顺序先后拿两把锁；统一加锁顺序，或改写成单条 `std::scoped_lock lock(mtx_1, mtx_2);` 即可避免循环等待。

如果只是在线上或测试环境快速留证、不想停在交互界面里挂太久，可以用 `-batch` 一次性导出全部线程栈并立刻退出——批处理模式附着运行中进程在命令执行完后会自动 **`detach` 放行目标进程**（不会杀掉它），仅在抓取瞬间暂停进程：

```bash
sudo gdb -batch -ex "set pagination off" -ex "thread apply all bt" -p <pid> > threads_bt.txt
```

### 3. 配合分离符号表与 TUI 分屏

```bash
# 1. 加载线上瘦身后的程序、独立 .debug 符号（由 objcopy 剥离）与 Core 文件
gdb -s myapp.debug -e myapp -c myapp.core

# 2. 直接以终端分屏模式启动，一边看源码一边敲命令
gdb -tui ./myapp
```

在普通 GDB 会话里输入 `layout src`（或按快捷键 <kbd>Ctrl</kbd> + <kbd>X</kbd> 再按 <kbd>A</kbd>，即先按 <kbd>Ctrl</kbd> + <kbd>X</kbd> 松手后再按 <kbd>A</kbd>），会开启上半屏源码视图并高亮标出当前停在哪一行；再按一次 <kbd>Ctrl</kbd> + <kbd>X</kbd> 再按 <kbd>A</kbd> 就能关闭分屏。如果被调试程序的输出把分屏界面冲花，按 <kbd>Ctrl</kbd> + <kbd>L</kbd> 重绘刷新即可。

---

## 四、 易错点与排坑备忘

> [!WARNING]
> **`gdb -p <pid>` 附着期间会暂停整个目标进程。**
> 哪怕只看几秒调用栈，带心跳检查、分布式锁租约或超时熔断的线上核心服务也可能被摘除或触发雪崩。生产环境确需查栈应先评估影响窗口，尽量用 `-batch` 快速抓取；交互式附着排查完记得用 `detach` 放行，不要误敲 `kill`。

{{< accordion mode="collapse" separated="true" >}}
{{< accordionItem title="1. 变量显示 <optimized out> 或单步上下乱跳" open="true" >}}
程序编译时带了 `-O2` / `-O3` 优化，编译器把变量放进寄存器或内联重排了指令。本地复现调试建议用 `-O0 -g` 或 `-Og -g` 重新编译。
{{< /accordionItem >}}
{{< accordionItem title="2. 附着后直接敲 l 看不到自己的源码" >}}
进程阻塞或崩溃停住时，默认栈帧 `#0` 往往落在 glibc 或内核封装函数里（如 `futex_wait`、`__syscall_cancel_arch`），此时 `l` 只会显示标准库源码或报错找不到源文件。先通过 `bt` 找到业务代码对应的帧号，执行 `f <n>` 切过去后再看源码或局部变量。
{{< /accordionItem >}}
{{< accordionItem title="3. 线上 Core Dump 不要配“事后重新编译”的二进制" >}}
哪怕只改了无关代码或编译器版本，指令偏移和 Build-ID 一变，GDB 还原出来的栈帧就会错乱或满屏 `??`。正确做法是在发布构建阶段就用 `objcopy` 剥离并归档同版本的 `.debug` 文件（见下方卡片）。
{{< /accordionItem >}}
{{< accordionItem title="4. 踩内存崩溃单靠 GDB 往往只能看到“受害现场”" >}}
堆越界或释放后使用（Use-After-Free）经常滞后很久才在无关的 `new` / `delete` 里崩溃；可复现场景下应优先配合 ASan / UBSan 抓第一案发现场，完整的崩溃定位与内存泄漏排查链路见 [C++ 问题排查专题](/posts/cpp-troubleshooting/)。
{{< /accordionItem >}}
{{< /accordion >}}

{{< article link="/posts/linux-cmd-objcopy/" showSummary=true >}}

[^1]: 在 GDB 交互会话里为主程序加载分离的 `.debug` 符号表应使用 `symbol-file <app.debug>`（或提前用 `set debug-file-directory <目录>` 指定搜索路径）；`add-symbol-file` 用于加载需要手动指定基址的重定位模块（如内核模块或自加载代码段）。
