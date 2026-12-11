---
title: "objcopy 命令指南"
date: 2026-11-30
lastmod: 2026-12-10
description: "GNU binutils 工具 objcopy 的常用场景与命令速查，涵盖线上调试符号分离、程序瘦身、ELF 转裸机固件、段内容提取以及静态库符号重名治理。"
summary: "objcopy 命令指南：梳理线上符号分离、二进制瘦身、固件格式转换、提取 ELF 段与局部化静态库符号等高频用法及避坑要点。"
tags: ["Linux", "命令行", "ELF", "符号调试", "编译工具链"]
categories: ["学习笔记"]
series: ["linux-commands"]
series_order: 1
slug: "linux-cmd-objcopy"
draft: false
showTableOfContents: true
showZenMode: true
---

`objcopy` 是 GNU `binutils` 里的目标文件处理工具，负责在复制目标文件（可执行程序、`.o`、`.a`、`.so`）的过程中转换格式、增删 ELF 段或改写符号可见性，在 C/C++ 发布部署、嵌入式固件构建和静态库排障中很常用。

{{< badge >}}GNU binutils{{< /badge >}} {{< badge >}}ELF / DWARF{{< /badge >}}

---

## 一、 常用在什么地方

| 典型场景             | 解决的问题                                                           | 常见配合工具               |
| :------------------- | :------------------------------------------------------------------- | :------------------------- |
| **线上调试符号分离** | 发布包既要体积小，崩溃后又要能还原源码行号，把 `.debug_*` 剥离成独立文件 | `g++ -g`、`gdb`、`readelf` |
| **发布前程序瘦身**   | 删除调试信息或全部符号表，减小容器镜像与分发体积                     | `strip`、`ls -lh`          |
| **嵌入式固件生成**   | 剥掉 ELF 文件头与元数据，转换成可直接烧录到 Flash 的纯二进制或 HEX   | `arm-none-eabi-objcopy`    |
| **提取或嵌入数据段** | 从可执行文件导出 `.rodata` 等只读段分析，或把资源文件直接打包进目标段 | `readelf -S`、`strings`    |
| **静态库符号冲突**   | 两个 `.a` 静态库导出了同名全局符号，把其中一个改成局部符号避免链接报错 | `nm`、`ar`                 |

以最常见的 C/C++ 发布与嵌入式场景为例，原始带 `-g` 编译出的 ELF 文件经 `objcopy` 处理后会按需分流为不同产物：

<figure class="not-prose my-6">
<svg class="w-full h-auto" viewBox="0 0 820 356" role="img" aria-label="ELF 分段经由 objcopy 分流为独立调试文件、瘦身发布包与裸机固件的示意图" xmlns="http://www.w3.org/2000/svg">
  <style>
    .oc1 { font-family: ui-sans-serif, system-ui, -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, "Noto Sans SC", sans-serif; }
    .oc1 .t-title { font-size: 15px; font-weight: 700; fill: rgb(var(--color-neutral-800)); }
    .oc1 .t-head  { font-size: 13.5px; font-weight: 700; fill: rgb(var(--color-neutral-800)); }
    .oc1 .t-lbl   { font-size: 12.5px; font-weight: 600; fill: rgb(var(--color-neutral-800)); }
    .oc1 .t-sub   { font-size: 12px; fill: rgb(var(--color-neutral-500)); }
    .oc1 .t-code  { font-size: 12px; font-weight: 600; font-family: ui-monospace, SFMono-Regular, Menlo, Consolas, "Noto Sans SC", sans-serif; fill: rgb(var(--color-neutral-800)); }
    .oc1 .t-a     { font-size: 12px; font-weight: 600; fill: #d97706; }
    .oc1 .t-b     { font-size: 12px; font-weight: 600; fill: #2563eb; }
    .oc1 .t-g     { font-size: 12px; font-weight: 600; fill: #059669; }
    .oc1 .c-panel  { fill: rgba(var(--color-neutral-200), 0.25); stroke: rgb(var(--color-neutral-300)); stroke-width: 1.2; }
    .oc1 .c-blue   { fill: rgba(59, 130, 246, 0.14); stroke: #2563eb; stroke-width: 1.5; }
    .oc1 .c-green  { fill: rgba(16, 185, 129, 0.14); stroke: #059669; stroke-width: 1.5; }
    .oc1 .c-violet { fill: rgba(139, 92, 246, 0.14); stroke: #7c3aed; stroke-width: 1.5; }
    .oc1 .c-amber  { fill: rgba(245, 158, 11, 0.16); stroke: #d97706; stroke-width: 1.5; }
    .oc1 .line-n   { stroke: rgb(var(--color-neutral-500)); stroke-width: 1.8; fill: none; }
    .oc1 .line-a   { stroke: #d97706; stroke-width: 1.8; fill: none; }
    .oc1 .line-b   { stroke: #2563eb; stroke-width: 1.8; fill: none; }
    .oc1 .line-g   { stroke: #059669; stroke-width: 1.8; fill: none; }
    html.dark .oc1 .t-title { fill: rgb(var(--color-neutral-100)); }
    html.dark .oc1 .t-head  { fill: rgb(var(--color-neutral-100)); }
    html.dark .oc1 .t-lbl   { fill: rgb(var(--color-neutral-100)); }
    html.dark .oc1 .t-sub   { fill: rgb(var(--color-neutral-400)); }
    html.dark .oc1 .t-code  { fill: rgb(var(--color-neutral-100)); }
    html.dark .oc1 .t-a     { fill: #fbbf24; }
    html.dark .oc1 .t-b     { fill: #60a5fa; }
    html.dark .oc1 .t-g     { fill: #34d399; }
    html.dark .oc1 .c-panel  { fill: rgba(var(--color-neutral-800), 0.35); stroke: rgb(var(--color-neutral-700)); }
    html.dark .oc1 .c-blue   { fill: rgba(59, 130, 246, 0.22); stroke: #60a5fa; }
    html.dark .oc1 .c-green  { fill: rgba(16, 185, 129, 0.22); stroke: #34d399; }
    html.dark .oc1 .c-violet { fill: rgba(139, 92, 246, 0.24); stroke: #a78bfa; }
    html.dark .oc1 .c-amber  { fill: rgba(245, 158, 11, 0.22); stroke: #fbbf24; }
    html.dark .oc1 .line-n   { stroke: rgb(var(--color-neutral-400)); }
    html.dark .oc1 .line-a   { stroke: #fbbf24; }
    html.dark .oc1 .line-b   { stroke: #60a5fa; }
    html.dark .oc1 .line-g   { stroke: #34d399; }
  </style>
  <defs>
    <marker id="oc1-arr-n" viewBox="0 0 10 10" refX="8" refY="5" markerWidth="6" markerHeight="6" orient="auto"><path d="M1,1 L9,5 L1,9 z" fill="rgb(var(--color-neutral-400))"/></marker>
    <marker id="oc1-arr-a" viewBox="0 0 10 10" refX="8" refY="5" markerWidth="6" markerHeight="6" orient="auto"><path d="M1,1 L9,5 L1,9 z" fill="#f59e0b"/></marker>
    <marker id="oc1-arr-b" viewBox="0 0 10 10" refX="8" refY="5" markerWidth="6" markerHeight="6" orient="auto"><path d="M1,1 L9,5 L1,9 z" fill="#3b82f6"/></marker>
    <marker id="oc1-arr-g" viewBox="0 0 10 10" refX="8" refY="5" markerWidth="6" markerHeight="6" orient="auto"><path d="M1,1 L9,5 L1,9 z" fill="#10b981"/></marker>
  </defs>
  <g class="oc1">
    <text x="410" y="26" text-anchor="middle" class="t-title">objcopy 常见产物分流：符号分离、程序瘦身与裸机格式转换</text>
    <rect x="18" y="50" width="208" height="288" rx="10" class="c-panel"/>
    <text x="122" y="75" text-anchor="middle" class="t-head">原始 ELF：app (-O2 -g)</text>
    <rect x="34" y="92" width="176" height="48" rx="6" class="c-blue"/>
    <text x="122" y="112" text-anchor="middle" class="t-code">.text / .rodata</text>
    <text x="122" y="130" text-anchor="middle" class="t-sub">机器码与只读常量</text>
    <rect x="34" y="150" width="176" height="48" rx="6" class="c-green"/>
    <text x="122" y="170" text-anchor="middle" class="t-code">ELF 头 / Build-ID</text>
    <text x="122" y="188" text-anchor="middle" class="t-sub">装载元数据与校验指纹</text>
    <rect x="34" y="208" width="176" height="48" rx="6" class="c-violet"/>
    <text x="122" y="228" text-anchor="middle" class="t-code">.symtab / .strtab</text>
    <text x="122" y="246" text-anchor="middle" class="t-sub">普通符号表（函数名）</text>
    <rect x="34" y="266" width="176" height="54" rx="6" class="c-amber"/>
    <text x="122" y="288" text-anchor="middle" class="t-code">.debug_* (DWARF)</text>
    <text x="122" y="308" text-anchor="middle" class="t-sub">行号、局部变量与类型信息</text>
    <line x1="226" y1="194" x2="262" y2="194" class="line-n" marker-end="url(#oc1-arr-n)"/>
    <rect x="266" y="156" width="90" height="76" rx="8" class="c-amber"/>
    <text x="311" y="191" text-anchor="middle" class="t-head">objcopy</text>
    <text x="311" y="212" text-anchor="middle" class="t-sub">按选项加工</text>
    <path d="M356,174 L382,174 L382,92 L514,92" class="line-a" marker-end="url(#oc1-arr-a)"/>
    <text x="448" y="83" text-anchor="middle" class="t-a">--only-keep-debug</text>
    <path d="M356,194 L514,194" class="line-b" marker-end="url(#oc1-arr-b)"/>
    <text x="448" y="184" text-anchor="middle" class="t-b">--strip-debug</text>
    <text x="448" y="211" text-anchor="middle" class="t-b">+ debuglink</text>
    <path d="M356,214 L382,214 L382,296 L514,296" class="line-g" marker-end="url(#oc1-arr-g)"/>
    <text x="448" y="287" text-anchor="middle" class="t-g">-O binary</text>
    <rect x="518" y="50" width="284" height="84" rx="8" class="c-amber"/>
    <text x="660" y="75" text-anchor="middle" class="t-head">app.debug（独立符号包）</text>
    <text x="660" y="98" text-anchor="middle" class="t-lbl">保留 DWARF、段表与 Build-ID 归档</text>
    <text x="660" y="119" text-anchor="middle" class="t-sub">崩溃后供 GDB 还原源码行号与变量</text>
    <rect x="518" y="152" width="284" height="84" rx="8" class="c-blue"/>
    <text x="660" y="177" text-anchor="middle" class="t-head">线上 app（瘦身发布包）</text>
    <text x="660" y="200" text-anchor="middle" class="t-lbl">剥除 .debug_*，写入 .gnu_debuglink</text>
    <text x="660" y="221" text-anchor="middle" class="t-sub">仅保留运行段、.symtab 与链接指针</text>
    <rect x="518" y="254" width="284" height="84" rx="8" class="c-green"/>
    <text x="660" y="279" text-anchor="middle" class="t-head">app.bin（纯机器码固件）</text>
    <text x="660" y="302" text-anchor="middle" class="t-lbl">去除 ELF 头、符号表与全部调试段</text>
    <text x="660" y="323" text-anchor="middle" class="t-sub">直接烧录至 Flash 或裸机内存地址</text>
  </g>
</svg>
</figure>

---

## 二、 最常用的命令速查

`objcopy` 的选项大多是语义直白的长选项，既可单独执行，也可以串在一条命令里一次完成“剥离 + 写链接”等复合操作。

### 1. 常用单个选项

| 选项                             | 作用说明                                           | 单选项最简示例                                 |
| :------------------------------- | :------------------------------------------------- | :--------------------------------------------- |
| `--only-keep-debug`              | 将代码/数据段转为 `NOBITS` 释放载荷，保留 DWARF、段表与 `NOTE`/Build-ID[^1] | `objcopy --only-keep-debug app app.debug`      |
| `-g` / `--strip-debug`           | 删除调试段（保留普通符号表 `.symtab`）             | `objcopy --strip-debug app`                    |
| `-S` / `--strip-all`             | 删除调试段和全部符号表，最大程度瘦身               | `objcopy --strip-all app`                      |
| `--strip-unneeded`               | 只删除重定位不需要的符号与调试段（适合 `.o`/`.a`/`.so`） | `objcopy --strip-unneeded libfoo.o`        |
| `--add-gnu-debuglink=<文件>`     | 写入 `.gnu_debuglink` 段，指向外部 `.debug` 文件   | `objcopy --add-gnu-debuglink=app.debug app`    |
| `-O` / `--output-target <格式>`  | 转换输出目标格式（如裸机 `binary` 或 `ihex`）      | `objcopy -O binary app.elf app.bin`            |
| `--dump-section <段>=<文件>`     | 将指定 ELF 段的原始字节导出到独立文件（末尾加 `/dev/null` 避免原地改写原文件） | `objcopy --dump-section .rodata=out.bin app /dev/null` |
| `-R` / `--remove-section <段>`   | 从输出文件中剔除指定段（常见于清理非烧录段）       | `objcopy -R .comment app.elf app_clean.elf`    |
| `-L` / `--localize-symbol=<符号>` | 将全局符号改为局部符号，避免链接时重名冲突         | `objcopy --localize-symbol=helper liba.a`      |

### 2. 高频组合速查

| 常用命令                                                      | 作用                                             | 典型场景                       |
| :------------------------------------------------------------ | :----------------------------------------------- | :----------------------------- |
| `objcopy --strip-debug --add-gnu-debuglink=app.debug app`     | 原地剥离调试段并同步写入外部符号链接指针         | 线上发布包瘦身与符号分离       |
| `objcopy --strip-all app app.stripped`                        | 传两个文件名保留原 `app`，输出极限瘦身副本       | 保留原包同时生成分发版二进制   |
| `objcopy -O binary -R .note -R .comment app.elf app.bin`      | 剔除注释与元数据段后导出纯机器码固件             | 嵌入式烧录避免段间隙导致膨胀   |
| `objcopy -O ihex app.elf app.hex`                             | 转为带地址记录的 Intel HEX 格式                  | 含非连续 Flash 地址段的烧录    |

---

## 三、 高频实战组合

### 1. 生产环境分离调试符号（体积与可调试兼得）

构建 Release 程序时带上 `-O2 -g`，按三步把调试段拆成独立文件并写入 `.gnu_debuglink`：

{{< steps >}}
{{< step number="1" title="带调试信息编译 Release 二进制" >}}
编译时保留 `-O2 -g`（不牺牲运行期优化，同时生成完整的 `.debug_*` DWARF 段与 Build-ID）。
{{< /step >}}
{{< step number="2" title="抽离独立符号文件并去掉可执行位" >}}
用 `objcopy --only-keep-debug app app.debug` 生成符号包，并顺手 `chmod -x app.debug`（它不含可执行代码段，去除 `+x` 可防止误运行）。
{{< /step >}}
{{< step number="3" title="瘦身发布包并写入 .gnu_debuglink" >}}
执行 `objcopy --strip-debug --add-gnu-debuglink=app.debug app`，并用 `readelf -S` 核对 `.debug_*` 已移出、`.gnu_debuglink` 已写入。
{{< /step >}}
{{< /steps >}}

```bash
# 1. 带调试信息编译（包含体积较大的 .debug_* 段）
g++ -std=c++20 -O2 -g -o app app.cpp

# 2. 抽出独立调试文件并去掉可执行位，再原地清理调试段并写入 debuglink
objcopy --only-keep-debug app app.debug
chmod -x app.debug
objcopy --strip-debug --add-gnu-debuglink=app.debug app

# 3. 核对瘦身后体积与段表（.debug_* 已移出，.gnu_debuglink 与 .symtab 仍在）
ls -lh app app.debug
readelf -S app | grep -E "debug|symtab|rodata"
```

实测输出示例（原始带 `-g` 编译出的 `app` 为 `57K`，剥离调试段后降至 `14K`）：

```text
-rwxr-xr-x. 1 dev dev 14K Dec 10 20:41 app
-rwxr-xr-x. 1 dev dev 52K Dec 10 20:41 app.debug

  [10] .rodata           PROGBITS         0000000000400840  00000840
  [30] .gnu_debuglink    PROGBITS         0000000000000000  00002340
  [31] .symtab           SYMTAB           0000000000000000  00002350
```

线上只需部署瘦身后的 `app`，将 `app.debug` 按版本号归档；需要离线分析 Core Dump 时，把对应版本的 `app.debug` 放到同目录即可被 `gdb ./app core` 自动加载（原理见 [C++ 问题排查专题](/posts/cpp-troubleshooting/) 与 [gdb 命令指南](/posts/linux-cmd-gdb/)）。

> [!TIP]- GDB 查找独立 `.debug` 文件的两种匹配方式
> 1. **Build-ID 路径**（优先）：根据可执行文件 `.note.gnu.build-id` 的十六进制指纹（假设为 `a1b2c3...`），在 `debug-file-directory` 下查找 `.build-id/a1/b2c3....debug`。
> 2. **`.gnu_debuglink` 路径**：依次在二进制所在目录、同级 `.debug/` 子目录以及 `debug-file-directory` 下按文件名寻找并核对 CRC32 校验值。

### 2. 提取只读段数据与解决静态库符号冲突

{{< tabs >}}
{{< tab label="导出 .rodata 只读段" >}}

```bash
# 导出 .rodata 段的原始字节（末尾 /dev/null 防止 objcopy 原地改写 app，对只读系统文件也适用）
objcopy --dump-section .rodata=rodata.bin app /dev/null
strings rodata.bin | grep BLOG_DEMO
# BLOG_DEMO_v1.0
```

{{< /tab >}}
{{< tab label="局部化静态库冲突符号" >}}

当两个第三方静态库同时定义了全局函数 `helper`，链接时会报 `multiple definition of 'helper'`。如果不想改源码，可以用 `--localize-symbol` 将其中一个库里的 `helper` 降级为局部符号：

```bash
# 处理前：大写 T 表示全局导出符号
nm liba.a | grep helper
# 0000000000000000 T helper

# 局部化后：小写 t 表示局部符号，不再向其他库暴露
objcopy --localize-symbol=helper liba.a
nm liba.a | grep helper
# 0000000000000000 t helper
```

{{< /tab >}}
{{< /tabs >}}

---

## 四、 易错点与排坑备忘

> [!WARNING]
> **`objcopy` 在只传一个文件名时会原地修改原文件。**
> 例如 `objcopy --strip-all app` 会直接覆写 `app`。如果希望保留原始二进制，必须显式传入第二个参数作为输出文件（`objcopy --strip-all app app.stripped`）。

{{< accordion mode="collapse" separated="true" >}}
{{< accordionItem title="1. 目标文件（.o）和静态库（.a）不要用 --strip-all" open="true" >}}
`--strip-all` 会把所有符号表和重定位信息一并删空，导致后续链接直接失败；裁剪 `.o`、`.a`（以及希望稳妥瘦身的 `.so`）应使用 `--strip-unneeded`（`.so` 运行期依赖的动态符号位于 `.dynsym`，`--strip-unneeded` 或 `--strip-debug` 都能安全保留它）。
{{< /accordionItem >}}
{{< accordionItem title="2. --dump-section 漏传 /dev/null 会尝试原地重写原文件" >}}
`objcopy` 的语法是 `objcopy [选项] 输入文件 [输出文件]`。执行 `--dump-section` 时如果只写输入文件不写输出文件，`objcopy` 会顺带把输入文件原地重写一遍——不仅徒增 I/O，遇到 `/usr/bin/` 下无写权限的二进制还会直接报 `Permission denied`。养成末尾加 `/dev/null` 的习惯最安全。
{{< /accordionItem >}}
{{< accordionItem title="3. --add-gnu-debuglink 只存文件名与 CRC32，不存绝对路径" >}}
离线调试时需把 `app.debug` 放在 `app` 同目录，或在 GDB 中用 `set debug-file-directory <目录>` 指定搜索路径；如果 `app.debug` 和线上二进制不是同一次编译产物，CRC32 或 Build-ID 不一致会被 GDB 拒绝匹配。
{{< /accordionItem >}}
{{< accordionItem title="4. -O binary 遇到地址空洞会导致 .bin 体积暴涨" >}}
如果链接脚本里不同段的加载地址（LMA）隔得很远（例如相距几十 MB），转成纯二进制格式时中间空隙会被填充 `0x00`，导致 `.bin` 异常巨大，此时往往需要配合 `--remove-section` 去掉不参与烧录的段，或改用 `-O ihex`（Intel HEX）。
{{< /accordionItem >}}
{{< /accordion >}}

需要配合查看 Core Dump 导出与离线加载符号调试，可延伸阅读 [coredumpctl 命令指南](/posts/linux-cmd-coredumpctl/) 与 [gdb 命令指南](/posts/linux-cmd-gdb/)。

[^1]: GNU `objcopy --only-keep-debug` 并不会删除代码段的段头（Section Header），而是将其类型改为 `SHT_NOBITS` 以移除磁盘上的机器码载荷，同时保留 `SHT_NOTE`（如 `.note.gnu.build-id`）与 `.debug_*` 供调试器准确做地址与版本匹配。
