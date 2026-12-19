---
title: "C++ Sanitizer 专题"
date: 2026-12-18
lastmod: 2026-12-18
description: "Linux 下 C++ Sanitizer 动态检查专题笔记，涵盖 ASan、LSan、TSan、UBSan、MSan 与 HWASan 的核心对比、影子内存与红区/隔离区原理、兼容性矩阵与互斥根因、四类常见 Bug 实测报错解读、运行期选项与白名单抑制，以及 CMake / CI 工程接入与排坑指南。"
summary: "C++ Sanitizer 专题：对比六大 Sanitizer 的检测范围、开销与 Clang/GCC 支持边界，配双 SVG 拆解 ASan 影子内存/红区/隔离区映射与重型检查器互斥根因，附四组可编译实测报错逐行解读、运行期环境变量与 CMakePresets 接入及高频排坑。"
tags: ["cpp", "Sanitizer", "ASan", "TSan", "UBSan", "问题排查"]
categories: ["学习笔记"]
series: ["cpp-notes"]
series_order: 7
slug: "cpp-sanitizers"
draft: false
showTableOfContents: true
showZenMode: true
---

C/C++ 中的越界写坏相邻对象、释放后读写或多线程竞争，往往不会当场崩溃，而是隔了很久才在看似无关的位置报 `SIGSEGV` 或输出错值。{{< badge >}}Linux{{< /badge >}} {{< badge >}}Clang / GCC{{< /badge >}} {{< badge >}}C++20{{< /badge >}} **Sanitizer（消毒剂 / 编译期插桩检查器）** 在编译阶段向访存、分配和算术指令前后插入检查代码，把这类问题拦在第一次非法操作的位置。本文按“家族对比与编译器边界 → 影子内存与互斥原理 → 四类高频 Bug 实测解读 → 工程接入与常见排坑”整理实操笔记。

---

## 一、 主流 Sanitizer 全景对比与工具链边界

### 1. 六大核心 Sanitizer 对比

Sanitizer 家族最初由 Google 在 LLVM / `compiler-rt` 中推行，但 Linux 下的 **GCC 同样完整支持其中绝大多数工具**，并非只能用 Clang：

| 缩写 / 全称 | 编译选项 | 主要捕获的 Bug | Linux 编译器支持 | 典型适用场景 | 额外开销（约） |
| :--- | :--- | :--- | :--- | :--- | :--- |
| **ASan** (AddressSanitizer) | `-fsanitize=address` | 堆/栈/全局缓冲区越界、释放后使用（UAF）、双重释放、返回栈地址 | Clang / GCC | 日常调试与单元测试默认首选，替代更慢的 Valgrind 越界检查 | ~2× CPU，2~3× 内存 |
| **LSan** (LeakSanitizer) | `-fsanitize=leak` | 堆内存泄漏（`malloc`/`new` 后未释放且无可达指针） | Clang / GCC | 单独低开销查泄漏；Linux 下开 ASan 时默认已内置 | 几乎无运行期开销（仅退出时扫描） |
| **TSan** (ThreadSanitizer) | `-fsanitize=thread` | 多线程数据竞争（Data Race）、部分锁顺序反转 | Clang / GCC | 并发容器、线程池、无锁结构压测 | ~5~15× CPU，5~10× 内存 |
| **UBSan** (UndefinedBehaviorSanitizer) | `-fsanitize=undefined` | 有符号整数溢出、空指针解引用、除零、越界移位、未对齐访问等 UB | Clang / GCC | 几乎所有 C/C++ 项目，常叠加 ASan 或 TSan | 很小（~1.2× CPU） |
| **MSan** (MemorySanitizer) | `-fsanitize=memory` | 读取未初始化的堆/栈内存 | 仅 Clang | 排查隐蔽随机值 Bug；要求连同标准库及第三方依赖一起用 MSan 重编 | ~3× CPU，2~3× 内存 |
| **HWASan** (Hardware-Assisted ASan) | `-fsanitize=hwaddress` | 与 ASan 近似，依靠 64 位指针高位标签与 1:16 影子表检错 | Clang / GCC（需架构与运行库支持） | ARM64 TBI 等内存受限环境下的低内存替代方案 | ~1.3~2× CPU，内存开销约 10%~35% |

> [!NOTE]
> 除此之外，LLVM 还提供面向数据流污点追踪的 **DFSan**（`-fsanitize=dataflow`，仅 Clang）与面向安全加固的 **CFI**（Control Flow Integrity，`-fsanitize=cfi`，仅 Clang 且依赖 `-flto`）。这两类偏向特定安全分析或发布加固，日常开发调试极少手动开启。

### 2. 编译期插桩 vs Valgrind 动态插桩

在本地排查内存问题时，Sanitizer 与 Valgrind Memcheck 各有不可替代的场景，选型主要看“能否重编源码”和“是否需要无重编查未初始化读”：

| 对比维度 | Sanitizer（ASan + LSan + UBSan） | Valgrind Memcheck |
| :--- | :--- | :--- |
| **接入方式** | 必须带 `-fsanitize=...` 重新编译并链接 | 免重编，直接 `valgrind ./app` 运行现有二进制 |
| **运行速度** | 约 2× 左右减速，适合跑全量单元测试和并发压测 | 约 10~30× 减速，且多线程会在内部串行调度 |
| **未初始化读** | ASan 不查；需切换 Clang 的 MSan 并重编所有依赖 | **直接支持**（`--track-origins=yes`），无需重编第三方库即可跟踪，极少出现依赖相关的误报 |
| **越界覆盖面** | 覆盖堆、栈和全局变量越界，且能捕获部分 C++ 标准库容器内部溢出 | 擅长堆分配检查，对栈数组和全局数组内部越界探测较弱 |

关于 Valgrind 四类泄漏判定模型以及线上 `jemalloc` / eBPF 排查路径，可参考专栏前篇[《C++ 问题排查专题》](/posts/cpp-troubleshooting/)。

---

## 二、 底层原理速览：影子内存与互斥根因

### 1. ASan 如何第一时间拦住越界与 UAF

ASan 的检查核心可以概括为三部分：**1:8 影子内存（Shadow Memory）**、**红区（Redzone）** 与 **隔离区（Quarantine）**。

1. **1:8 影子内存映射**：在 Linux 64 位进程启动时，ASan 会向内核预约一大片连续的虚拟地址空间作为影子内存（`mmap` 配合 `NORESERVE`，实际按触及的页分配物理内存）。应用空间每连续 **8 字节** 映射到影子空间中的 **1 字节**：`ShadowAddr = (Addr >> 3) + Offset`。程序每次读写内存前，插桩指令都会先检查对应的影子字节：
   - `0x00`：这 8 字节全部合法可读写；
   - `0x01` ~ `0x07`：只有前 `k` 个字节合法（对应结构体或数组末尾不足 8 字节对齐的部分）；
   - 负值（最高位为 1，如 `0xfa`、`0xfd`、`0xf1`~`0xf3`）：**中毒区（Poisoned）**，任何读写都会直接跳转到 `__asan_report_*` 打印调用栈并中止进程。
2. **红区（Redzone）**：ASan 的分配器在每次堆分配前后，以及插桩器在栈变量与全局变量周围，都会塞入一段不可访问的边界填充并把对应影子字节标为中毒值（堆红区统一标为 `0xfa`，报告图例中统称为 `Heap left redzone`；栈左/中/右红区为 `0xf1`/`0xf2`/`0xf3`）。哪怕数组只越界 1 个字节，也会踩中红区。
3. **隔离区（Quarantine）**：执行 `delete` / `free` 后，ASan 不会马上把这块内存重新分配出去，而是先把它的影子字节标成 `0xfd`（Freed heap region），放进带容量上限的隔离队列延迟复用。只要悬空指针在它离开隔离区前再次访问这片地址，就会踩中 `0xfd` 触发 UAF 报告。

<figure class="not-prose my-6">
<svg class="w-full h-auto" viewBox="0 0 820 420" role="img" aria-label="ASan 1:8 影子内存映射、红区越界拦截与隔离区 UAF 拦截原理图" xmlns="http://www.w3.org/2000/svg">
  <style>
    .san1 { font-family: ui-sans-serif, system-ui, -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, "Noto Sans SC", sans-serif; }
    .san1 .t-title { font-size: 15px; font-weight: 700; fill: rgb(var(--color-neutral-800)); }
    .san1 .t-head  { font-size: 14px; font-weight: 700; fill: rgb(var(--color-neutral-800)); }
    .san1 .t-lbl   { font-size: 13px; font-weight: 600; fill: rgb(var(--color-neutral-800)); }
    .san1 .t-sub   { font-size: 12px; fill: rgb(var(--color-neutral-500)); }
    .san1 .t-code  { font-size: 12px; font-weight: 700; font-family: ui-monospace, SFMono-Regular, Menlo, Consolas, monospace; fill: rgb(var(--color-neutral-800)); }
    .san1 .t-g     { font-size: 12px; font-weight: 600; fill: #059669; }
    .san1 .t-r     { font-size: 12px; font-weight: 600; fill: #dc2626; }
    .san1 .t-b     { font-size: 12px; font-weight: 600; fill: #2563eb; }
    .san1 .t-a     { font-size: 12px; font-weight: 600; fill: #d97706; }
    .san1 .c-panel { fill: rgba(var(--color-neutral-200), 0.25); stroke: rgb(var(--color-neutral-300)); stroke-width: 1.2; }
    .san1 .c-green { fill: rgba(16, 185, 129, 0.14); stroke: #059669; stroke-width: 1.5; }
    .san1 .c-red   { fill: rgba(239, 68, 68, 0.13);  stroke: #dc2626; stroke-width: 1.5; }
    .san1 .c-amber { fill: rgba(245, 158, 11, 0.16); stroke: #d97706; stroke-width: 1.5; }
    .san1 .c-blue  { fill: rgba(59, 130, 246, 0.14); stroke: #2563eb; stroke-width: 1.5; }
    .san1 .c-violet{ fill: rgba(139, 92, 246, 0.14); stroke: #7c3aed; stroke-width: 1.5; }
    .san1 .line-n  { stroke: rgb(var(--color-neutral-500)); stroke-width: 1.5; fill: none; }
    .san1 .line-g  { stroke: #059669; stroke-width: 1.8; fill: none; }
    .san1 .line-r  { stroke: #dc2626; stroke-width: 1.8; stroke-dasharray: 5 4; fill: none; }
    .san1 .line-a  { stroke: #d97706; stroke-width: 1.8; stroke-dasharray: 5 4; fill: none; }
    html.dark .san1 .t-title { fill: rgb(var(--color-neutral-100)); }
    html.dark .san1 .t-head  { fill: rgb(var(--color-neutral-100)); }
    html.dark .san1 .t-lbl   { fill: rgb(var(--color-neutral-100)); }
    html.dark .san1 .t-sub   { fill: rgb(var(--color-neutral-400)); }
    html.dark .san1 .t-code  { fill: rgb(var(--color-neutral-100)); }
    html.dark .san1 .t-g     { fill: #34d399; }
    html.dark .san1 .t-r     { fill: #f87171; }
    html.dark .san1 .t-b     { fill: #60a5fa; }
    html.dark .san1 .t-a     { fill: #fbbf24; }
    html.dark .san1 .c-panel { fill: rgba(var(--color-neutral-800), 0.35); stroke: rgb(var(--color-neutral-700)); }
    html.dark .san1 .c-green { fill: rgba(16, 185, 129, 0.22); stroke: #34d399; }
    html.dark .san1 .c-red   { fill: rgba(239, 68, 68, 0.22);  stroke: #f87171; }
    html.dark .san1 .c-amber { fill: rgba(245, 158, 11, 0.22); stroke: #fbbf24; }
    html.dark .san1 .c-blue  { fill: rgba(59, 130, 246, 0.22); stroke: #60a5fa; }
    html.dark .san1 .c-violet{ fill: rgba(139, 92, 246, 0.24); stroke: #a78bfa; }
    html.dark .san1 .line-n  { stroke: rgb(var(--color-neutral-400)); }
    html.dark .san1 .line-g  { stroke: #34d399; }
    html.dark .san1 .line-r  { stroke: #f87171; }
    html.dark .san1 .line-a  { stroke: #fbbf24; }
  </style>
  <defs>
    <marker id="san1-arr-n" viewBox="0 0 10 10" refX="8" refY="5" markerWidth="6" markerHeight="6" orient="auto"><path d="M1,1 L9,5 L1,9 z" fill="rgb(var(--color-neutral-400))"/></marker>
    <marker id="san1-arr-g" viewBox="0 0 10 10" refX="8" refY="5" markerWidth="6" markerHeight="6" orient="auto"><path d="M1,1 L9,5 L1,9 z" fill="#10b981"/></marker>
    <marker id="san1-arr-r" viewBox="0 0 10 10" refX="8" refY="5" markerWidth="6" markerHeight="6" orient="auto"><path d="M1,1 L9,5 L1,9 z" fill="#ef4444"/></marker>
    <marker id="san1-arr-a" viewBox="0 0 10 10" refX="8" refY="5" markerWidth="6" markerHeight="6" orient="auto"><path d="M1,1 L9,5 L1,9 z" fill="#f59e0b"/></marker>
  </defs>
  <g class="san1">
    <text x="410" y="26" text-anchor="middle" class="t-title">ASan 运行时检测原理：1:8 影子内存映射 + 红区（Redzone）+ 隔离区（Quarantine）</text>
    <rect x="20" y="44" width="780" height="114" rx="10" class="c-panel"/>
    <text x="36" y="68" class="t-head">应用虚拟内存（堆区布局，按 8 字节粒度映射至影子内存）</text>
    <text x="784" y="68" text-anchor="end" class="t-sub">Addr 低 → 高</text>
    <rect x="36" y="82" width="110" height="58" rx="6" class="c-red"/>
    <text x="91" y="106" text-anchor="middle" class="t-lbl">左红区</text>
    <text x="91" y="126" text-anchor="middle" class="t-sub">16 B 不可访问</text>
    <rect x="148" y="82" width="210" height="58" rx="6" class="c-green"/>
    <text x="253" y="106" text-anchor="middle" class="t-lbl">合法堆块 int[4]（16 B）</text>
    <text x="253" y="126" text-anchor="middle" class="t-sub">前 8 B + 后 8 B 均有效</text>
    <rect x="360" y="82" width="110" height="58" rx="6" class="c-red"/>
    <text x="415" y="106" text-anchor="middle" class="t-lbl">右红区</text>
    <text x="415" y="126" text-anchor="middle" class="t-sub">arr[4] 越界处</text>
    <rect x="488" y="82" width="294" height="58" rx="6" class="c-amber"/>
    <text x="635" y="106" text-anchor="middle" class="t-lbl">Quarantine 隔离区（已 delete 块）</text>
    <text x="635" y="126" text-anchor="middle" class="t-sub">延迟归还空闲链表，防止地址立刻复用</text>
    <rect x="210" y="174" width="400" height="32" rx="16" class="c-blue"/>
    <text x="410" y="194" text-anchor="middle" class="t-code">ShadowAddr = (Addr &gt;&gt; 3) + Offset（每 8 B → 1 B）</text>
    <line x1="91" y1="140" x2="91" y2="216" class="line-n" marker-end="url(#san1-arr-n)"/>
    <line x1="253" y1="140" x2="253" y2="170" class="line-g" marker-end="url(#san1-arr-g)"/>
    <line x1="415" y1="140" x2="415" y2="170" class="line-r" marker-end="url(#san1-arr-r)"/>
    <line x1="635" y1="140" x2="635" y2="216" class="line-a" marker-end="url(#san1-arr-a)"/>
    <rect x="20" y="218" width="780" height="92" rx="10" class="c-panel"/>
    <text x="36" y="241" class="t-head">影子内存（Shadow Memory，1 字节编码对应 8 字节状态）</text>
    <rect x="36" y="252" width="110" height="44" rx="5" class="c-red"/>
    <text x="91" y="279" text-anchor="middle" class="t-code">fa  fa</text>
    <rect x="148" y="252" width="210" height="44" rx="5" class="c-green"/>
    <text x="253" y="279" text-anchor="middle" class="t-code">00  00</text>
    <rect x="360" y="252" width="110" height="44" rx="5" class="c-red"/>
    <text x="415" y="279" text-anchor="middle" class="t-code">[fa]  fa</text>
    <rect x="488" y="252" width="294" height="44" rx="5" class="c-amber"/>
    <text x="635" y="279" text-anchor="middle" class="t-code">[fd]  fd  fd</text>
    <line x1="253" y1="206" x2="253" y2="248" class="line-g" marker-end="url(#san1-arr-g)"/>
    <line x1="415" y1="206" x2="415" y2="248" class="line-r" marker-end="url(#san1-arr-r)"/>
    <path d="M253,296 L253,315 L151,315 L151,334" class="line-g" marker-end="url(#san1-arr-g)"/>
    <path d="M415,296 L415,315 L408,315 L408,334" class="line-r" marker-end="url(#san1-arr-r)"/>
    <path d="M635,296 L635,315 L667,315 L667,334" class="line-a" marker-end="url(#san1-arr-a)"/>
    <rect x="36" y="338" width="230" height="64" rx="8" class="c-green"/>
    <text x="151" y="363" text-anchor="middle" class="t-g">影子值 == 00</text>
    <text x="151" y="384" text-anchor="middle" class="t-sub">正常读写，直接放行</text>
    <rect x="282" y="338" width="252" height="64" rx="8" class="c-red"/>
    <text x="408" y="363" text-anchor="middle" class="t-r">命中 fa（Heap Redzone）</text>
    <text x="408" y="384" text-anchor="middle" class="t-sub">heap-buffer-overflow 中止</text>
    <rect x="550" y="338" width="234" height="64" rx="8" class="c-amber"/>
    <text x="667" y="363" text-anchor="middle" class="t-a">命中 fd（Freed Region）</text>
    <text x="667" y="384" text-anchor="middle" class="t-sub">heap-use-after-free 中止</text>
  </g>
</svg>
</figure>

### 2. 兼容性矩阵与互斥根因（含 HWASan 指针标签思路）

常见的误解是“只有 ASan、TSan、MSan 互斥，轻量的 LSan 可以随便组合”。在 `clang++ 23.1.6` 与 `g++ 16.2.1` 下实测，实际的编译兼容性如下：

| 组合 | 能否同时编译 | 实际行为与说明 |
| :--- | :--- | :--- |
| **ASan + LSan** | **可以**（默认绑定） | Linux 下开 `-fsanitize=address` 已自动启用 LSan（可用 `ASAN_OPTIONS=detect_leaks=0` 临时关掉） |
| **ASan + UBSan** | **可以**（推荐日常组合） | `-fsanitize=address,undefined` 互不冲突 |
| **LSan + UBSan** | **可以** | `-fsanitize=leak,undefined` 适合单独做低开销泄漏回归 |
| **TSan + UBSan** | **可以** | `-fsanitize=thread,undefined` 适合多线程模块专项检查 |
| **MSan + UBSan** | **可以**（仅 Clang） | `-fsanitize=memory,undefined` 在 Clang 下可正常共存 |
| **HWASan + UBSan / LSan** | **可以** | `-fsanitize=hwaddress,undefined` 与 `-fsanitize=hwaddress,leak` 均可编译 |
| **ASan / TSan / MSan / HWASan 两两组合** | **互斥**（编译报错） | 直接在编译器前端报错 `not allowed with` / `is incompatible with` |
| **TSan + LSan** / **MSan + LSan** | **互斥**（编译报错） | 同样会触发编译报错；**LSan 不能和 TSan 或 MSan 混开** |

互斥的原因有两点：

- **各自接管全局分配器与运行时拦截器**：ASan、LSan、TSan、MSan 都必须替换或拦截 `malloc`/`free`/`new`/`delete` 以及 `pthread_create`、`memcpy` 等 libc 符号，以维护各自的分配元数据和线程状态；同一进程里无法同时挂两套分配器拦截层，因此不仅 ASan/TSan/MSan 互斥，**依赖相同分配器钩子的 LSan 也无法和 TSan、MSan 并存**。
- **各自划片垄断 64 位虚拟地址空间**：ASan 需要 1:8 影子内存，MSan 需要 1:1 影子内存（逐位记录每个应用比特是否已初始化），TSan 需要更大的多倍地址空间保存每块内存近期多个线程的读写访问历史，它们的虚拟地址布局会互相冲突。而 **UBSan** 只是在指令附近插入条件判断（如算术溢出检查或移位边界判断），既不划拨影子区，也不接管分配器，所以可以和任一重型工具叠加。

**HWASan 的减负思路**：为了解决传统 ASan 红区与隔离区吃掉过多内存的问题，HWASan 放弃了靠大块红区包围对象的做法，转为利用 64 位硬件的 **指针高位忽略特性**——以 ARMv8 TBI（Top Byte Ignore）为例，将随机生成的 8 位标签（Tag）放入指针最高字节 `[63:56]`；而新型 x86-64 Intel LAM 需保留 bit 63 区分用户态与内核态，从 bit 62 向下取位（如 `LAM_U57` 使用 `[62:57]` 6 位）——同时只按 **16 字节对齐粒度的 1:16 影子表** 存下对应内存块的真实 Tag。只要指针高位 Tag 与影子表里记录的 Tag 不一致，无论是越界踩到相邻块还是 UAF（释放时立刻换掉内存的 Tag），都会直接报错。这样红区最多缩减到对齐尾部的十几字节，大幅省下内存。

<figure class="not-prose my-6">
<svg class="w-full h-auto" viewBox="0 0 820 392" role="img" aria-label="ASan/TSan/MSan 互斥根因与 HWASan 指针高位标签机制对比示意图" xmlns="http://www.w3.org/2000/svg">
  <style>
    .san2 { font-family: ui-sans-serif, system-ui, -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, "Noto Sans SC", sans-serif; }
    .san2 .t-title { font-size: 15px; font-weight: 700; fill: rgb(var(--color-neutral-800)); }
    .san2 .t-head  { font-size: 14px; font-weight: 700; fill: rgb(var(--color-neutral-800)); }
    .san2 .t-lbl   { font-size: 13px; font-weight: 600; fill: rgb(var(--color-neutral-800)); }
    .san2 .t-sub   { font-size: 12px; fill: rgb(var(--color-neutral-500)); }
    .san2 .t-code  { font-size: 12px; font-weight: 700; font-family: ui-monospace, SFMono-Regular, Menlo, Consolas, monospace; fill: rgb(var(--color-neutral-800)); }
    .san2 .t-r     { font-size: 12px; font-weight: 600; fill: #dc2626; }
    .san2 .t-g     { font-size: 12px; font-weight: 600; fill: #059669; }
    .san2 .t-b     { font-size: 12px; font-weight: 600; fill: #2563eb; }
    .san2 .t-v     { font-size: 12px; font-weight: 600; fill: #7c3aed; }
    .san2 .c-panel { fill: rgba(var(--color-neutral-200), 0.25); stroke: rgb(var(--color-neutral-300)); stroke-width: 1.2; }
    .san2 .c-red   { fill: rgba(239, 68, 68, 0.13);  stroke: #dc2626; stroke-width: 1.5; }
    .san2 .c-green { fill: rgba(16, 185, 129, 0.14); stroke: #059669; stroke-width: 1.5; }
    .san2 .c-blue  { fill: rgba(59, 130, 246, 0.14); stroke: #2563eb; stroke-width: 1.5; }
    .san2 .c-violet{ fill: rgba(139, 92, 246, 0.14); stroke: #7c3aed; stroke-width: 1.5; }
    .san2 .c-amber { fill: rgba(245, 158, 11, 0.16); stroke: #d97706; stroke-width: 1.5; }
    .san2 .line-n  { stroke: rgb(var(--color-neutral-500)); stroke-width: 1.5; fill: none; }
    .san2 .line-r  { stroke: #dc2626; stroke-width: 1.8; fill: none; }
    .san2 .line-g  { stroke: #059669; stroke-width: 1.8; fill: none; }
    .san2 .line-v  { stroke: #7c3aed; stroke-width: 1.8; fill: none; }
    html.dark .san2 .t-title { fill: rgb(var(--color-neutral-100)); }
    html.dark .san2 .t-head  { fill: rgb(var(--color-neutral-100)); }
    html.dark .san2 .t-lbl   { fill: rgb(var(--color-neutral-100)); }
    html.dark .san2 .t-sub   { fill: rgb(var(--color-neutral-400)); }
    html.dark .san2 .t-code  { fill: rgb(var(--color-neutral-100)); }
    html.dark .san2 .t-r     { fill: #f87171; }
    html.dark .san2 .t-g     { fill: #34d399; }
    html.dark .san2 .t-b     { fill: #60a5fa; }
    html.dark .san2 .t-v     { fill: #a78bfa; }
    html.dark .san2 .c-panel { fill: rgba(var(--color-neutral-800), 0.35); stroke: rgb(var(--color-neutral-700)); }
    html.dark .san2 .c-red   { fill: rgba(239, 68, 68, 0.22);  stroke: #f87171; }
    html.dark .san2 .c-green { fill: rgba(16, 185, 129, 0.22); stroke: #34d399; }
    html.dark .san2 .c-blue  { fill: rgba(59, 130, 246, 0.22); stroke: #60a5fa; }
    html.dark .san2 .c-violet{ fill: rgba(139, 92, 246, 0.24); stroke: #a78bfa; }
    html.dark .san2 .c-amber { fill: rgba(245, 158, 11, 0.22); stroke: #fbbf24; }
    html.dark .san2 .line-n  { stroke: rgb(var(--color-neutral-400)); }
    html.dark .san2 .line-r  { stroke: #f87171; }
    html.dark .san2 .line-g  { stroke: #34d399; }
    html.dark .san2 .line-v  { stroke: #a78bfa; }
  </style>
  <defs>
    <marker id="san2-arr-n" viewBox="0 0 10 10" refX="8" refY="5" markerWidth="6" markerHeight="6" orient="auto"><path d="M1,1 L9,5 L1,9 z" fill="rgb(var(--color-neutral-400))"/></marker>
    <marker id="san2-arr-r" viewBox="0 0 10 10" refX="8" refY="5" markerWidth="6" markerHeight="6" orient="auto"><path d="M1,1 L9,5 L1,9 z" fill="#ef4444"/></marker>
    <marker id="san2-arr-g" viewBox="0 0 10 10" refX="8" refY="5" markerWidth="6" markerHeight="6" orient="auto"><path d="M1,1 L9,5 L1,9 z" fill="#10b981"/></marker>
    <marker id="san2-arr-v" viewBox="0 0 10 10" refX="8" refY="5" markerWidth="6" markerHeight="6" orient="auto"><path d="M1,1 L9,5 L1,9 z" fill="#8b5cf6"/></marker>
  </defs>
  <g class="san2">
    <text x="410" y="26" text-anchor="middle" class="t-title">重型 Sanitizer 互斥根因 vs HWASan 指针高位标签机制</text>
    <rect x="18" y="46" width="380" height="328" rx="10" class="c-panel"/>
    <text x="208" y="70" text-anchor="middle" class="t-head">为何 ASan / TSan / MSan（含 LSan）互斥</text>
    <text x="208" y="88" text-anchor="middle" class="t-sub">均垄断虚拟地址影子布局与 malloc / pthread 拦截器</text>
    <rect x="34" y="104" width="110" height="72" rx="6" class="c-red"/>
    <text x="89" y="128" text-anchor="middle" class="t-lbl">ASan (+LSan)</text>
    <text x="89" y="148" text-anchor="middle" class="t-sub">1:8 影子区</text>
    <text x="89" y="165" text-anchor="middle" class="t-sub">+ 分配器接管</text>
    <rect x="153" y="104" width="110" height="72" rx="6" class="c-amber"/>
    <text x="208" y="128" text-anchor="middle" class="t-lbl">TSan</text>
    <text x="208" y="148" text-anchor="middle" class="t-sub">多倍访问历史</text>
    <text x="208" y="165" text-anchor="middle" class="t-sub">+ 线程/锁接管</text>
    <rect x="272" y="104" width="110" height="72" rx="6" class="c-violet"/>
    <text x="327" y="128" text-anchor="middle" class="t-lbl">MSan</text>
    <text x="327" y="148" text-anchor="middle" class="t-sub">1:1 比特影子</text>
    <text x="327" y="165" text-anchor="middle" class="t-sub">+ libc 拦截</text>
    <line x1="89" y1="176" x2="89" y2="210" class="line-r" marker-end="url(#san2-arr-r)"/>
    <line x1="208" y1="176" x2="208" y2="210" class="line-r" marker-end="url(#san2-arr-r)"/>
    <line x1="327" y1="176" x2="327" y2="210" class="line-r" marker-end="url(#san2-arr-r)"/>
    <rect x="34" y="214" width="348" height="48" rx="6" class="c-red"/>
    <text x="208" y="235" text-anchor="middle" class="t-r">独占冲突：无法共存两套影子区与分配器</text>
    <text x="208" y="253" text-anchor="middle" class="t-sub">需拆分独立 build 目录（LSan 亦互斥于 TSan/MSan）</text>
    <rect x="34" y="280" width="348" height="76" rx="6" class="c-green"/>
    <text x="208" y="304" text-anchor="middle" class="t-g">UBSan：纯编译期插入算术 / 边界条件检查</text>
    <text x="208" y="324" text-anchor="middle" class="t-sub">不划拨大块影子内存、不替换 malloc/free</text>
    <text x="208" y="343" text-anchor="middle" class="t-lbl">→ 可自由叠加 ASan / TSan / MSan / HWASan</text>
    <rect x="422" y="46" width="380" height="328" rx="10" class="c-panel"/>
    <text x="612" y="70" text-anchor="middle" class="t-head">HWASan：64 位指针高位 Tag（省去大红区）</text>
    <text x="612" y="88" text-anchor="middle" class="t-sub">以 ARMv8 TBI 为例忽略高 8 位（x86-64 LAM 用 6 位）</text>
    <rect x="440" y="106" width="112" height="52" rx="6" class="c-violet"/>
    <text x="496" y="128" text-anchor="middle" class="t-code">[63:56]</text>
    <text x="496" y="147" text-anchor="middle" class="t-v">Tag = 0xA3</text>
    <rect x="554" y="106" width="230" height="52" rx="6" class="c-blue"/>
    <text x="669" y="128" text-anchor="middle" class="t-code">[55:0] 实际虚拟地址</text>
    <text x="669" y="147" text-anchor="middle" class="t-b">Addr = 0x007f...1000</text>
    <line x1="669" y1="158" x2="669" y2="188" class="line-n" marker-end="url(#san2-arr-n)"/>
    <rect x="562" y="192" width="222" height="48" rx="6" class="c-blue"/>
    <text x="673" y="213" text-anchor="middle" class="t-lbl">查 1:16 影子 Tag 表</text>
    <text x="673" y="231" text-anchor="middle" class="t-sub">每 16 字节对应 1 B 内存 Tag</text>
    <path d="M496,158 L496,280 L530,280" class="line-v" marker-end="url(#san2-arr-v)"/>
    <path d="M673,240 L673,280 L642,280" class="line-n" marker-end="url(#san2-arr-n)"/>
    <rect x="534" y="260" width="104" height="42" rx="6" class="c-amber"/>
    <text x="586" y="286" text-anchor="middle" class="t-lbl">Tag 比对</text>
    <line x1="560" y1="302" x2="516" y2="322" class="line-g" marker-end="url(#san2-arr-g)"/>
    <line x1="612" y1="302" x2="666" y2="322" class="line-r" marker-end="url(#san2-arr-r)"/>
    <rect x="440" y="324" width="144" height="36" rx="6" class="c-green"/>
    <text x="512" y="346" text-anchor="middle" class="t-g">相等 → 正常访存</text>
    <rect x="600" y="324" width="184" height="36" rx="6" class="c-red"/>
    <text x="692" y="346" text-anchor="middle" class="t-r">不等 → 越界 / UAF 报错</text>
  </g>
</svg>
</figure>

---

## 三、 四类高频 Bug 实测与报错解读

以下示例均在 Linux x86-64 环境使用 `clang++ 23.1.6` 实测运行（在 `g++ 16.2.1` 下除 MSan 外其余工具的报错结构类似）。日常建议以 **`-g -O1 -fno-omit-frame-pointer`** 为调试编译基线，运行速度远高于 `-O0`，同时能保留完整的调用栈。

### 1. ASan：堆越界与释放后使用（UAF）

{{< tabs >}}
{{< tab label="堆越界（heap-buffer-overflow）" >}}

保存为 `asan_oob.cpp`：

```cpp
#include <iostream>

int main() {
    int* arr = new int[4]{10, 20, 30, 40};
    volatile int idx = 4;
    arr[idx] = 50; // 越界写入第 5 个元素（超出 16 字节合法区）
    std::cout << arr[0] << '\n';
    delete[] arr;
    return 0;
}
```

```bash
clang++ -std=c++20 -g -O1 -fno-omit-frame-pointer -fsanitize=address asan_oob.cpp -o asan_oob
./asan_oob
```

实测核心输出（节选）：

```text
=================================================================
==53==ERROR: AddressSanitizer: heap-buffer-overflow on address 0x7bec333e0020 at pc 0x00000055bf50 bp 0x7ffeceaa3a10 sp 0x7ffeceaa3a08
WRITE of size 4 at 0x7bec333e0020 thread T0
    #0 0x00000055bf4f in main /tmp/san-demo/asan_oob.cpp:6:14

0x7bec333e0020 is located 0 bytes after 16-byte region [0x7bec333e0010,0x7bec333e0020)
allocated by thread T0 here:
    #0 0x00000055a971 in operator new[](unsigned long) (/tmp/san-demo/asan_oob+0x55a971)
    #1 0x00000055bd3a in main /tmp/san-demo/asan_oob.cpp:4:16

SUMMARY: AddressSanitizer: heap-buffer-overflow /tmp/san-demo/asan_oob.cpp:6:14 in main
Shadow bytes around the buggy address:
=>0x7bec333e0000: fa fa 00 00[fa]fa fa fa fa fa fa fa fa fa fa fa
Shadow byte legend (one shadow byte represents 8 application bytes):
  Addressable:           00
  Heap left redzone:       fa
```

{{< /tab >}}
{{< tab label="释放后使用（heap-use-after-free）" >}}

保存为 `asan_uaf.cpp`：

```cpp
#include <iostream>

int main() {
    int* p = new int(42);
    delete p;
    volatile int val = *p; // 释放后读取（Use-After-Free）
    std::cout << val << '\n';
    return 0;
}
```

```bash
clang++ -std=c++20 -g -O1 -fno-omit-frame-pointer -fsanitize=address asan_uaf.cpp -o asan_uaf
./asan_uaf
```

实测核心输出（节选）：

```text
=================================================================
==58==ERROR: AddressSanitizer: heap-use-after-free on address 0x7b45b9be0010 at pc 0x00000055be92 bp 0x7ffce40fc370 sp 0x7ffce40fc368
READ of size 4 at 0x7b45b9be0010 thread T0
    #0 0x00000055be91 in main /tmp/san-demo/asan_uaf.cpp:6:24

0x7b45b9be0010 is located 0 bytes inside of 4-byte region [0x7b45b9be0010,0x7b45b9be0014)
freed by thread T0 here:
    #0 0x00000055b4b6 in operator delete(void*, unsigned long) (/tmp/san-demo/asan_uaf+0x55b4b6)
    #1 0x00000055bd68 in main /tmp/san-demo/asan_uaf.cpp:5:5

previously allocated by thread T0 here:
    #0 0x00000055a861 in operator new(unsigned long) (/tmp/san-demo/asan_uaf+0x55a861)
    #1 0x00000055bd39 in main /tmp/san-demo/asan_uaf.cpp:4:14

SUMMARY: AddressSanitizer: heap-use-after-free /tmp/san-demo/asan_uaf.cpp:6:24 in main
Shadow bytes around the buggy address:
=>0x7b45b9be0000: fa fa[fd]fa fa fa fa fa fa fa fa fa fa fa fa fa
```

{{< /tab >}}
{{< /tabs >}}

读 ASan 报告只需要顺着 4 个锚点往下看：

1. **首行错误与第一段调用栈**：直接看 `ERROR: AddressSanitizer: ...`、`READ/WRITE of size ...` 和 `#0` 行号，确定**是谁在什么地方非法读写了几字节**；
2. **偏移定位句**：例如 `0 bytes after 16-byte region`（刚好越过 16 B 数组末尾写到第 17 字节）或 `0 bytes inside of 4-byte region`（踩在已释放块首址）；
3. **`freed by` 与 `previously allocated by`**：UAF 会同时给出**释放调用栈**和**原始分配调用栈**，不用再去猜“这块内存到底是谁申请、又在哪条路径被提前释放”；
4. **方括号影子字节 `[fa]` / `[fd]`**：`=>` 指向错误地址所在行的影子字节，对照底部的 `Shadow byte legend` 即可确认踩中的是红区 `fa` 还是已释放区 `fd`（合法 16 字节数组在图中正好对应两个 `00`）。

### 2. LSan：内存泄漏定位（独立模式与 ASan 内置）

LSan 在进程退出前扫描栈、寄存器与全局区中的活跃指针，报出所有不可达的堆内存块。下面的 `lsan_demo.cpp` 故意把链表头指针覆盖为 `nullptr`，同时制造“头节点直接泄漏 + 子节点间接泄漏”：

保存为 `lsan_demo.cpp`：

```cpp
#include <iostream>

struct Node {
    int value;
    Node* next;
};

int main() {
    Node* head = new Node{1, new Node{2, nullptr}};
    std::cout << head->value << '\n';
    head = nullptr; // 丢失头节点指针：head 为直接泄漏，head->next 为间接泄漏
    return 0;
}
```

```bash
# 方式一：独立开启 LSan（极低开销，退出码默认 23）
clang++ -std=c++20 -g -O0 -fno-omit-frame-pointer -fsanitize=leak lsan_demo.cpp -o lsan_demo
./lsan_demo

# 方式二：Linux 下开启 ASan 时默认已内置 LSan（此时退出码为 1）
clang++ -std=c++20 -g -O0 -fno-omit-frame-pointer -fsanitize=address lsan_demo.cpp -o lsan_asan
./lsan_asan
```

独立 `-fsanitize=leak` 实测输出（节选）：

```text
1

=================================================================
==47==ERROR: LeakSanitizer: detected memory leaks

Direct leak of 16 byte(s) in 1 object(s) allocated from:
    #0 0x00000044f90d in operator new(unsigned long) (/tmp/san-demo/lsan_demo+0x44f90d)
    #1 0x000000451fdc in main /tmp/san-demo/lsan_demo.cpp:9:18

Indirect leak of 16 byte(s) in 1 object(s) allocated from:
    #0 0x00000044f90d in operator new(unsigned long) (/tmp/san-demo/lsan_demo+0x44f90d)
    #1 0x000000451ffa in main /tmp/san-demo/lsan_demo.cpp:9:30

SUMMARY: LeakSanitizer: 32 byte(s) leaked in 2 allocation(s).
```

> [!NOTE]
> 在 GCC 16 与 Clang 23 实测中，对于只依赖栈上局部变量且后续函数立刻退出的极简泄漏样例，`-O1` 下可能会因为指针仍残留在栈槽或寄存器中，导致 LSan 的保守扫描（Conservative Scan）将其判定为“可能仍可达”而未报告；用 `-O0` 配合显式置空（`head = nullptr`）可以避免寄存器残留带来的干扰。
>
> 另外，对于不会退出的长驻进程或单元测试夹具，可以包含 `<sanitizer/lsan_interface.h>` 主动调用 `__lsan_do_leak_check()` 或 `__lsan_do_recoverable_leak_check()` 在运行中途触发泄漏扫描。

### 3. TSan：多线程数据竞争

只要两个线程**并发访问同一块非原子内存，且至少有一个是写操作、彼此之间没有建立 happens-before 同步关系**，TSan 就能通过记录访问历史抓出数据竞争（即便本次运行最终算出来的整数碰巧没丢）：

保存为 `tsan_race.cpp`：

```cpp
#include <iostream>
#include <thread>

int counter = 0;

void worker() {
    for (int i = 0; i < 10000; ++i) {
        ++counter; // 无同步并发写，构成数据竞争
    }
}

int main() {
    std::thread t1(worker);
    std::thread t2(worker);
    t1.join();
    t2.join();
    std::cout << counter << '\n';
    return 0;
}
```

```bash
clang++ -std=c++20 -g -O1 -fno-omit-frame-pointer -fsanitize=thread -pthread tsan_race.cpp -o tsan_race
./tsan_race
```

实测核心输出（节选，注意最终打印的 `20000` 看似“结果对了”，但 TSan 仍抓出了竞争并以退出码 `66` 报错）：

```text
==================
WARNING: ThreadSanitizer: data race (pid=69)
  Write of size 4 at 0x0000018a2918 by thread T2:
    #0 worker() /tmp/san-demo/tsan_race.cpp:8:9 (tsan_race+0x526943)
...
  Previous write of size 4 at 0x0000018a2918 by thread T1:
    #0 worker() /tmp/san-demo/tsan_race.cpp:8:9 (tsan_race+0x526943)
...
  Location is global 'counter' of size 4 at 0x0000018a2918 (tsan_race+0x18a2918)

  Thread T2 (tid=72, running) created by main thread at:
    #0 pthread_create <null> (tsan_race+0x4a052e)
...
  Thread T1 (tid=71, finished) created by main thread at:
    #0 pthread_create <null> (tsan_race+0x4a052e)
...
SUMMARY: ThreadSanitizer: data race /tmp/san-demo/tsan_race.cpp:8:9 in worker()
==================
20000
ThreadSanitizer: reported 1 warnings
```

TSan 报告重点看四段：`Write of size ...`（当前冲突线程）、`Previous write/read ...`（历史冲突线程）、`Location is ...`（发生竞争的是哪个全局变量、栈变量还是堆块，若是堆块还会附带分配栈）以及下方两段 `Thread T* created by`（两个线程分别是从哪行拉起来的）。把 `int counter` 改为 `std::atomic<int> counter`（使用 `fetch_add(1, std::memory_order_relaxed)`）或加 `std::mutex` 后重新运行，TSan 告警消失且退出码为 `0`。关于 `std::atomic` 与 `memory_order` 同步关系的详细拆解，见同专栏：

{{< article link="/posts/cpp-lock-free/" showSummary=true >}}

### 4. UBSan：有符号溢出与越界移位

UBSan 专门拦截编译器通常默不作声的未定义行为（例如有符号整数溢出、移位超过位宽、空指针解引用、未对齐访问、非法多态向下转型 `vptr` 等）。**一个极易忽略的默认行为是：`-fsanitize=undefined` 默认只把错误打到标准错误然后继续跑完，进程依然返回 `0`。**

保存为 `ubsan_demo.cpp`：

```cpp
#include <iostream>
#include <limits>

int main() {
    volatile int max_val = std::numeric_limits<int>::max();
    int overflowed = max_val + 1; // 有符号整数溢出

    volatile int shift = 32;
    int shifted = 1 << shift; // 移位位数 >= int 宽度（32 位）

    std::cout << overflowed << ' ' << shifted << '\n';
    return 0;
}
```

{{< tabs >}}
{{< tab label="默认行为（只打印，退出码 0）" >}}

```bash
clang++ -std=c++20 -g -O1 -fno-omit-frame-pointer -fsanitize=undefined ubsan_demo.cpp -o ubsan_default
./ubsan_default; echo "EXIT=$?"
```

```text
/tmp/san-demo/ubsan_demo.cpp:6:30: runtime error: signed integer overflow: 2147483647 + 1 cannot be represented in type 'int'
SUMMARY: UndefinedBehaviorSanitizer: undefined-behavior /tmp/san-demo/ubsan_demo.cpp:6:30 
/tmp/san-demo/ubsan_demo.cpp:9:21: runtime error: shift exponent 32 is too large for 32-bit type 'int'
SUMMARY: UndefinedBehaviorSanitizer: undefined-behavior /tmp/san-demo/ubsan_demo.cpp:9:21 
-2147483648 1
EXIT=0
```

{{< /tab >}}
{{< tab label="严格模式（-fno-sanitize-recover=all）" >}}

```bash
clang++ -std=c++20 -g -O1 -fno-omit-frame-pointer -fsanitize=undefined -fno-sanitize-recover=all ubsan_demo.cpp -o ubsan_strict
UBSAN_OPTIONS=print_stacktrace=1 ./ubsan_strict; echo "EXIT=$?"
```

```text
/tmp/san-demo/ubsan_demo.cpp:6:30: runtime error: signed integer overflow: 2147483647 + 1 cannot be represented in type 'int'
    #0 0x0000004459a8 in main /tmp/san-demo/ubsan_demo.cpp:6:30
    ...

SUMMARY: UndefinedBehaviorSanitizer: undefined-behavior /tmp/san-demo/ubsan_demo.cpp:6:30 
EXIT=1
```

{{< /tab >}}
{{< /tabs >}}

另外需要注意，`-fsanitize=undefined` 并不包含全部隐蔽检查组。例如无符号整数回绕（在 C++ 标准中合法，但业务算法里常是意外回绕）、隐式窄化转换、局部数组边界（`local-bounds`）以及更严格的柔性数组越界（GCC 的 `bounds-strict`）默认**不在** `-fsanitize=undefined` 里，需要按需额外追加（其中 `unsigned-integer-overflow`、`implicit-conversion`、`local-bounds` 为 Clang 扩展，GCC 对应有 `bounds-strict`）：

```bash
# 按需追加：Clang 下排查局部越界与隐式整型截断
clang++ -fsanitize=undefined,local-bounds,implicit-conversion -fno-sanitize-recover=all ...
```

---

## 四、 工程落地：构建流程、运行期调优与白名单抑制

### 1. 日常开发与 CI 选型流程

因为重型 Sanitizer 彼此互斥，工程上最稳妥的做法不是来回改同一个构建目录的选项导致全量重编，而是为不同检查器维护独立的构建目录（如 `build/debug-asan`、`build/debug-tsan`）：

{{< mermaid >}}
flowchart TB
    Start(["本地调试 / CI 门禁需求"]) --> Need{"主要想抓哪类问题？"}
    Need -->|"日常功能测试、越界、UAF、泄漏、UB"| AsanDir["build/debug-asan<br/>-fsanitize=address,undefined<br/>-fno-sanitize-recover=all"]
    Need -->|"多线程并发模块、锁与无锁结构"| TsanDir["build/debug-tsan<br/>-fsanitize=thread,undefined<br/>-fno-sanitize-recover=all"]
    Need -->|"疑难随机值 / 怀疑读了未初始化内存"| CanRebuild{"能否用 Clang 重编全部<br/>依赖与标准库？"}
    CanRebuild -->|"可以"| MsanDir["build/debug-msan（仅 Clang）<br/>-fsanitize=memory,undefined<br/>-fsanitize-memory-track-origins=2"]
    CanRebuild -->|"不方便重编依赖库"| Valgrind["改用 Valgrind Memcheck<br/>--track-origins=yes 离线排查"]
    Need -->|"ARM64 内存吃紧环境测试"| HwasanDir["build/debug-hwasan<br/>-fsanitize=hwaddress,undefined"]

    classDef hw stroke:#f59e0b,stroke-width:2px
    classDef idx stroke:#2563eb,stroke-width:2px
    classDef ok stroke:#10b981,stroke-width:2px
    classDef fault stroke:#ef4444,stroke-width:2px
    class Start,Need,CanRebuild hw
    class AsanDir,TsanDir,HwasanDir ok
    class MsanDir,Valgrind idx
{{< /mermaid >}}

### 2. 推荐编译参数与 CMake / CMakePresets 接入

- **日常构建与测试**：采用 `-g -O1 -fno-omit-frame-pointer`。纯 `-O0` 下插桩代码体积和运行时开销都会放大，`-O1` 能在保持较低开销的同时提供可用调试信息；`-fno-omit-frame-pointer` 则确保 Sanitizer 的快速栈回溯（Fast Unwinder）无需每次停下来解析 DWARF 就能拿到完整调用栈。

在 CMake 项目中，推荐用一个 `INTERFACE` 目标统一管理开关，并用 `CMakePresets.json` 隔离多套构建目录（以下配置已在本地 `cmake` + `clang++ 23` 实测通过）：

{{< tabs >}}
{{< tab label="CMakeLists.txt（接口目标封装）" >}}

```cmake
cmake_minimum_required(VERSION 3.20)
project(sanitizer_demo LANGUAGES CXX)

set(CMAKE_CXX_STANDARD 20)
set(CMAKE_CXX_STANDARD_REQUIRED ON)

option(ENABLE_ASAN "Enable AddressSanitizer and UndefinedBehaviorSanitizer" OFF)
option(ENABLE_TSAN "Enable ThreadSanitizer and UndefinedBehaviorSanitizer" OFF)

add_library(project_sanitizers INTERFACE)
if(ENABLE_ASAN AND ENABLE_TSAN)
    message(FATAL_ERROR "ENABLE_ASAN and ENABLE_TSAN cannot be enabled at the same time.")
elseif(ENABLE_ASAN)
    target_compile_options(project_sanitizers INTERFACE
        -g -O1 -fno-omit-frame-pointer
        -fsanitize=address,undefined -fno-sanitize-recover=all)
    target_link_options(project_sanitizers INTERFACE
        -fsanitize=address,undefined)
elseif(ENABLE_TSAN)
    target_compile_options(project_sanitizers INTERFACE
        -g -O1 -fno-omit-frame-pointer
        -fsanitize=thread,undefined -fno-sanitize-recover=all)
    target_link_options(project_sanitizers INTERFACE
        -fsanitize=thread,undefined)
endif()

add_executable(app src/main.cpp)
target_link_libraries(app PRIVATE project_sanitizers)

enable_testing()
add_test(NAME smoke COMMAND app)
```

{{< /tab >}}
{{< tab label="CMakePresets.json（双预设目录）" >}}

```json
{
  "version": 3,
  "configurePresets": [
    {
      "name": "base",
      "hidden": true,
      "binaryDir": "${sourceDir}/build/${presetName}",
      "cacheVariables": {
        "CMAKE_BUILD_TYPE": "Debug",
        "CMAKE_CXX_COMPILER": "clang++"
      }
    },
    {
      "name": "debug-asan",
      "inherits": "base",
      "displayName": "Debug (ASan + UBSan)",
      "cacheVariables": { "ENABLE_ASAN": "ON" }
    },
    {
      "name": "debug-tsan",
      "inherits": "base",
      "displayName": "Debug (TSan + UBSan)",
      "cacheVariables": { "ENABLE_TSAN": "ON" }
    }
  ],
  "buildPresets": [
    { "name": "debug-asan", "configurePreset": "debug-asan" },
    { "name": "debug-tsan", "configurePreset": "debug-tsan" }
  ],
  "testPresets": [
    { "name": "debug-asan", "configurePreset": "debug-asan", "output": { "outputOnFailure": true } },
    { "name": "debug-tsan", "configurePreset": "debug-tsan", "output": { "outputOnFailure": true } }
  ]
}
```

配置、编译与回归测试只需三条命令（无需删改原有 build 目录）：

```bash
cmake --preset debug-asan && cmake --build --preset debug-asan && ctest --preset debug-asan
cmake --preset debug-tsan && cmake --build --preset debug-tsan && ctest --preset debug-tsan
```

{{< /tab >}}
{{< /tabs >}}

### 3. 常用运行期环境变量速查

无需重新编译，运行前通过环境变量即可调整 Sanitizer 的输出与行为（多个选项用冒号 `:` 分隔）：

| 环境变量 | 常用选项 | 作用说明 |
| :--- | :--- | :--- |
| **`ASAN_OPTIONS`** | `detect_leaks=0` | 临时跳过退出时的 LSan 泄漏检查（例如只想先修崩溃或排查 `ptrace` 受限容器） |
| **`ASAN_OPTIONS`** | `detect_stack_use_after_return=1` | 控制函数返回后使用栈变量（UAR）检测（新版 Clang/GCC 默认已为 `1`，对性能敏感时可设 `=0` 关闭；Clang 编译期可用 `-fsanitize-address-use-after-return=always` 省去运行期判断） |
| **`ASAN_OPTIONS`** | `abort_on_error=1` | 报错时调用 `abort()` 生成 Core Dump 或直接让 GDB 停住，而不是只调用 `_exit` |
| **`ASAN_OPTIONS`** | `halt_on_error=0` | **需同时在编译期加上 `-fsanitize-recover=address` 才会生效**；仅用于调试老旧代码一次性收集多条错误（正常排查建议保持报错即停） |
| **`LSAN_OPTIONS`** | `suppressions=lsan.supp` | 指定内存泄漏白名单抑制文件 |
| **`TSAN_OPTIONS`** | `halt_on_error=1` | TSan 抓到第一条数据竞争就立即终止（默认会打印完继续运行，最后以退出码 66 退出） |
| **`TSAN_OPTIONS`** | `suppressions=tsan.supp` | 指定数据竞争白名单抑制文件 |
| **`UBSAN_OPTIONS`** | `print_stacktrace=1:halt_on_error=1` | 打印完整调用栈并在触发 UB 时立刻退出 |

> [!TIP]
> 如果报错调用栈里只看见十六进制偏移而没有文件名和行号，检查系统里是否安装了 **`llvm-symbolizer`**（确保它在 `PATH` 中，或通过 `ASAN_SYMBOLIZER_PATH=/usr/bin/llvm-symbolizer` 显式指定路径）。

### 4. 白名单抑制（Suppressions）与局部跳过

当问题明确来自暂无源码修改权限的第三方闭源动态库，或者某些底层代码特意采用了无锁/自定义内存技巧且已确认安全时，可以通过抑制文件或源码属性局部屏蔽，**但不要用它来掩盖自己的业务 Bug**：

{{< tabs >}}
{{< tab label="运行期抑制文件（lsan.supp / tsan.supp）" >}}

```text
# lsan.supp —— 按函数或库名抑制已知第三方一次性全局泄漏
leak:libthirdparty.so
leak:ThirdPartyInitCache

# tsan.supp —— 按竞争点抑制已知无害的第三方库竞争
race:third_party_legacy_logger
```

```bash
LSAN_OPTIONS="suppressions=./lsan.supp" ./app
TSAN_OPTIONS="suppressions=./tsan.supp" ./app_tsan
```

{{< /tab >}}
{{< tab label="源码级局部属性跳过" >}}

```cpp
// 对确实需要做底层非常规访问的极少数函数，仅关闭指定 Sanitizer
#if defined(__clang__) || defined(__GNUC__)
__attribute__((no_sanitize("address")))
#endif
void low_level_probe() {
    // ...
}
```

{{< /tab >}}
{{< /tabs >}}

---

## 五、 常见踩坑与排错清单

{{< accordion mode="collapse" separated="true" >}}
{{< accordionItem title="1. CMake 只配了编译参数漏掉链接参数，或动态库混编报错" open="true" >}}
很多人只写了 `add_compile_options(-fsanitize=address)`，忘了给链接器也传入 `-fsanitize=address`。结果编译 `.o` 全通过，链接阶段却爆出大量 `undefined reference to __asan_report_load4` 或找不到 `libasan`/`libtsan`。正确做法是同时配置 `target_compile_options` 和 `target_link_options`。

此外，**不要把带 ASan 插桩的 `.so` 动态库 `dlopen` 进一个没开 ASan 编译的主程序**（例如给 Python 写 C++ 扩展）。ASan 运行库要求在主程序刚启动时就接管全局分配器；若主程序没带 ASan，运行前必须用 `LD_PRELOAD` 预加载对应运行库：GCC 下可用 `LD_PRELOAD=$(gcc -print-file-name=libasan.so) python3 test.py`；Clang 在 Linux 下默认静态链接运行库，构建供外部未插桩进程加载的 `.so` 时需额外加上 `-shared-libasan`，再通过 `clang++ -print-file-name=libclang_rt.asan.so` 确认实际共享库路径（部分旧版本 Clang 带有架构后缀 `-x86_64.so`）。
{{< /accordionItem >}}
{{< accordionItem title="2. 容器 / ulimit -v 下的虚拟内存映射失败与 LSan ptrace 报错" >}}
在 Linux x86-64 下，ASan 和 TSan 启动时都会通过 `mmap` 预约海量虚拟地址空间（实测 ASan 约 **20 TB**，TSan v3 可达**上百 TB**，尽管初始物理常驻内存仅十几到几十 MB）。如果你在终端或容器脚本里设置了 `ulimit -v` 限制虚拟内存上限，程序刚启动就会报 `ReserveShadowMemoryRange failed` 直接退出，排查期间需要先放开 `ulimit -v unlimited`。

另一方面，LSan 在扫描线程寄存器和全局内存时，默认需要起一个子进程执行 `StopTheWorld` 并通过 `ptrace` 暂停工作线程。在默认安全策略较严的 Docker 容器（禁用 `SYS_PTRACE`）或 `kernel.yama.ptrace_scope` 受限环境下，常见报错 `LeakSanitizer has encountered a fatal error` 或 `ptrace` 返回 `Operation not permitted`（`StopTheWorld` 附加失败）。CI 容器中需增加 `--cap-add=SYS_PTRACE`，或者临时以 `ASAN_OPTIONS=detect_leaks=0` 绕过泄漏扫描先跑内存越界检查。
{{< /accordionItem >}}
{{< accordionItem title="3. UBSan 默认只打印不终止，导致 CI / CTest 假绿灯" >}}
如第三章第 4 节实测所示，仅传 `-fsanitize=undefined` 时，程序触发有符号溢出或越界移位后只会把 `runtime error:` 打印到 `stderr`，随后**继续向下执行并返回退出码 `0`**。如果不追加 `-fno-sanitize-recover=all`（或在运行时设置 `UBSAN_OPTIONS=halt_on_error=1`），`ctest` 和 CI 流水线会把带 UB 的用例判为 **Passed**。工程配置里请务必默认带上 `-fno-sanitize-recover=all`。
{{< /accordionItem >}}
{{< accordionItem title="4. MSan 大面积误报根因，以及误把互斥检查器拼在一起" >}}
MSan 靠 1:1 影子内存按比特位（bit-level）跟踪每个数据位是否已初始化。如果程序自身开启了 `-fsanitize=memory`，但链接的 `libc++`、`libstdc++` 或第三方库（如 zlib、OpenSSL）**没有用 MSan 重新编译**，那么第三方库函数写完一块缓冲区后，对应的影子内存依然标记着“未初始化”，一回到你的代码里读取就会立刻报 `use-of-uninitialized-value`。因此只有具备完整源码或容器预编译带 MSan 标准库（如自己从源码编译 MSan 版 `libc++`）时才适合开 MSan，否则直接用 Valgrind 更省事。

最后再核对一次兼容性边界：不仅 **ASan / TSan / MSan / HWASan** 彼此不能同时编译，**LSan 也不能和 TSan 或 MSan 一起开启**。千万不要尝试往同一份构建配置里堆 `-fsanitize=address,thread`，必须拆成各自独立的 `build` 目录分别运行。
{{< /accordionItem >}}
{{< /accordion >}}

---

## 延伸阅读

关于崩溃后 Core Dump / GDB 排查流程、进程虚拟内存与堆分配器底层布局，以及原子操作与无锁同步的并发细节，可对照本专栏以下几篇笔记：

{{< article link="/posts/cpp-troubleshooting/" showSummary=true >}}

{{< article link="/posts/cpp-memory-management/" showSummary=true >}}

{{< article link="/posts/cpp-lock-free/" showSummary=true >}}
