---
title: "grep 命令指南"
date: 2026-12-10
lastmod: 2026-12-10
description: "Linux 文本检索与日志过滤工具 grep 的常用场景与命令速查，涵盖逐行匹配流水线与退出码机制、-F/BRE/-E/-P 四种正则模式对照、上下文与跨目录递归筛选、实时管道 --line-buffered、ripgrep 与跨平台差异以及 Shell 严格模式排坑。"
summary: "grep 命令指南：梳理 grep 逐行过滤链路与 0/1/2 退出码语义、固定字符串与 BRE/ERE/PCRE2 模式差异，结合本机实测演示四步日志排障工作流、递归代码检索、LC_ALL=C 行为与 set -euo pipefail 排坑。"
tags: ["Linux", "命令行", "文本处理", "正则表达式", "grep"]
categories: ["学习笔记"]
series: ["linux-commands"]
series_order: 13
slug: "linux-cmd-grep"
draft: false
showTableOfContents: true
showZenMode: true
---

`grep`（Global Regular Expression Print）是 Linux 下按行扫描文件或标准输入、筛选匹配记录的文本过滤工具。查线上报错日志、在源码目录定位符号，或在脚本里判断配置是否存在，通常都从它开始。本文示例基于主流 Linux 标配的 {{< badge >}}GNU grep 3.12{{< /badge >}}（编译链接 `libpcre2-8`）实测，并对照标出 {{< badge >}}POSIX{{< /badge >}} 通用写法。

---

## 一、 常用在什么地方

| 典型场景                 | 解决的问题                                                           | 常见配合工具                       |
| :----------------------- | :------------------------------------------------------------------- | :--------------------------------- |
| **线上日志排障与上下文** | 按关键字或正则定位 `ERROR`/`WARN`，附带前后几行上下文并剔除健康检查噪音 | `tail -f`、`journalctl`、`less`    |
| **源码与配置目录检索**   | 跨目录递归定位函数、宏或配置项，同时跳过 `.git`、`build` 与二进制产物 | `rg`、`find`、`xargs -0`           |
| **管道字段提取与聚合**   | 用 `-o` / `-oP` 仅输出命中片段（如错误码、IP、请求 ID），再交下游统计 | `sort`、`uniq -c`、`awk`           |
| **系统与进程输出过滤**   | 从 `ss`、`dmesg`、`env` 或配置文件中快速筛掉注释行、空行与无关条目   | `pgrep`、`ss`、`dmesg`             |
| **Shell 脚本条件判定**   | 用 `-q` 静默检查文本或命令输出中是否包含目标特征，借退出码驱动分支   | `if`、`set -euo pipefail`          |

理解 `grep` 参数组合前，先看清它内部从输入切分到输出和退出码的完整流水线：

<figure class="not-prose my-6">
<svg class="w-full h-auto" viewBox="0 0 820 374" role="img" aria-label="grep 逐行流式处理流水线示意图：从输入源切分、四种模式引擎匹配、筛选与上下文滑窗、输出视图到 0/1/2 三态退出码契约" xmlns="http://www.w3.org/2000/svg">
  <style>
    .gr1 { font-family: ui-sans-serif, system-ui, -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, "Noto Sans SC", sans-serif; }
    .gr1 .t-title { font-size: 15px; font-weight: 700; fill: rgb(var(--color-neutral-800)); }
    .gr1 .t-lbl   { font-size: 13px; font-weight: 600; fill: rgb(var(--color-neutral-800)); }
    .gr1 .t-sub   { font-size: 12px; fill: rgb(var(--color-neutral-500)); }
    .gr1 .t-code  { font-size: 12px; font-weight: 600; font-family: ui-monospace, SFMono-Regular, Menlo, Consolas, monospace; fill: rgb(var(--color-neutral-800)); }
    .gr1 .t-g     { font-size: 13px; font-weight: 700; fill: #059669; }
    .gr1 .t-a     { font-size: 13px; font-weight: 700; fill: #d97706; }
    .gr1 .t-r     { font-size: 13px; font-weight: 700; fill: #dc2626; }
    .gr1 .c-panel { fill: rgba(var(--color-neutral-200), 0.25); stroke: rgb(var(--color-neutral-300)); stroke-width: 1.2; }
    .gr1 .c-blue  { fill: rgba(59, 130, 246, 0.14); stroke: #2563eb; stroke-width: 1.5; }
    .gr1 .c-violet{ fill: rgba(139, 92, 246, 0.14); stroke: #7c3aed; stroke-width: 1.5; }
    .gr1 .c-amber { fill: rgba(245, 158, 11, 0.16); stroke: #d97706; stroke-width: 1.5; }
    .gr1 .c-green { fill: rgba(16, 185, 129, 0.14); stroke: #059669; stroke-width: 1.5; }
    .gr1 .c-red   { fill: rgba(239, 68, 68, 0.13);  stroke: #dc2626; stroke-width: 1.5; }
    .gr1 .line-b  { stroke: #2563eb; stroke-width: 1.8; fill: none; }
    .gr1 .line-v  { stroke: #7c3aed; stroke-width: 1.8; fill: none; }
    .gr1 .line-a  { stroke: #d97706; stroke-width: 1.8; fill: none; }
    html.dark .gr1 .t-title { fill: rgb(var(--color-neutral-100)); }
    html.dark .gr1 .t-lbl   { fill: rgb(var(--color-neutral-100)); }
    html.dark .gr1 .t-sub   { fill: rgb(var(--color-neutral-400)); }
    html.dark .gr1 .t-code  { fill: rgb(var(--color-neutral-100)); }
    html.dark .gr1 .t-g     { fill: #34d399; }
    html.dark .gr1 .t-a     { fill: #fbbf24; }
    html.dark .gr1 .t-r     { fill: #f87171; }
    html.dark .gr1 .c-panel { fill: rgba(var(--color-neutral-800), 0.35); stroke: rgb(var(--color-neutral-700)); }
    html.dark .gr1 .c-blue  { fill: rgba(59, 130, 246, 0.22); stroke: #60a5fa; }
    html.dark .gr1 .c-violet{ fill: rgba(139, 92, 246, 0.24); stroke: #a78bfa; }
    html.dark .gr1 .c-amber { fill: rgba(245, 158, 11, 0.22); stroke: #fbbf24; }
    html.dark .gr1 .c-green { fill: rgba(16, 185, 129, 0.22); stroke: #34d399; }
    html.dark .gr1 .c-red   { fill: rgba(239, 68, 68, 0.22);  stroke: #f87171; }
    html.dark .gr1 .line-b  { stroke: #60a5fa; }
    html.dark .gr1 .line-v  { stroke: #a78bfa; }
    html.dark .gr1 .line-a  { stroke: #fbbf24; }
  </style>
  <defs>
    <marker id="gr1-arr-b" viewBox="0 0 10 10" refX="8" refY="5" markerWidth="6" markerHeight="6" orient="auto"><path d="M1,1 L9,5 L1,9 z" fill="#3b82f6"/></marker>
    <marker id="gr1-arr-v" viewBox="0 0 10 10" refX="8" refY="5" markerWidth="6" markerHeight="6" orient="auto"><path d="M1,1 L9,5 L1,9 z" fill="#8b5cf6"/></marker>
    <marker id="gr1-arr-a" viewBox="0 0 10 10" refX="8" refY="5" markerWidth="6" markerHeight="6" orient="auto"><path d="M1,1 L9,5 L1,9 z" fill="#f59e0b"/></marker>
  </defs>
  <g class="gr1">
    <text x="410" y="26" text-anchor="middle" class="t-title">grep 逐行过滤流水线与三态退出码契约</text>
    <rect x="18" y="42" width="784" height="190" rx="10" class="c-panel"/>
    <text x="34" y="64" class="t-sub">逐行流式处理链：默认按换行符 \n 切分记录（加 -z 改为按 NUL 字节切分，可处理跨行数据）</text>
    <rect x="30" y="78" width="168" height="136" rx="8" class="c-blue"/>
    <text x="114" y="102" text-anchor="middle" class="t-lbl">1. 输入源</text>
    <text x="114" y="128" text-anchor="middle" class="t-sub">文件 / -r 递归目录</text>
    <text x="114" y="148" text-anchor="middle" class="t-sub">stdin 标准输入管道</text>
    <text x="114" y="172" text-anchor="middle" class="t-code">--include / -I</text>
    <text x="114" y="194" text-anchor="middle" class="t-sub">预筛路径与二进制</text>
    <line x1="198" y1="146" x2="225" y2="146" class="line-b" marker-end="url(#gr1-arr-b)"/>
    <rect x="227" y="78" width="168" height="136" rx="8" class="c-violet"/>
    <text x="311" y="102" text-anchor="middle" class="t-lbl">2. 模式引擎</text>
    <text x="311" y="128" text-anchor="middle" class="t-sub">-F 固定字符串</text>
    <text x="311" y="148" text-anchor="middle" class="t-sub">-G BRE（默认）</text>
    <text x="311" y="168" text-anchor="middle" class="t-sub">-E ERE 扩展正则</text>
    <text x="311" y="188" text-anchor="middle" class="t-sub">-P PCRE2（GNU）</text>
    <line x1="395" y1="146" x2="422" y2="146" class="line-v" marker-end="url(#gr1-arr-v)"/>
    <rect x="424" y="78" width="168" height="136" rx="8" class="c-amber"/>
    <text x="508" y="102" text-anchor="middle" class="t-lbl">3. 筛选与滑窗</text>
    <text x="508" y="128" text-anchor="middle" class="t-sub">-i 忽略大小写</text>
    <text x="508" y="148" text-anchor="middle" class="t-sub">-w 整词 / -x 整行</text>
    <text x="508" y="168" text-anchor="middle" class="t-sub">-v 反向选未匹配行</text>
    <text x="508" y="188" text-anchor="middle" class="t-sub">-A/-B/-C · -m 限次</text>
    <line x1="592" y1="146" x2="619" y2="146" class="line-a" marker-end="url(#gr1-arr-a)"/>
    <rect x="621" y="78" width="168" height="136" rx="8" class="c-green"/>
    <text x="705" y="102" text-anchor="middle" class="t-lbl">4. 输出视图</text>
    <text x="705" y="128" text-anchor="middle" class="t-sub">整行输出（-n -H）</text>
    <text x="705" y="148" text-anchor="middle" class="t-sub">-o 仅匹配片段</text>
    <text x="705" y="168" text-anchor="middle" class="t-sub">-l/-L 文件名 · -c 计数</text>
    <text x="705" y="188" text-anchor="middle" class="t-sub">-q 静默（专供脚本）</text>
    <rect x="18" y="248" width="784" height="112" rx="10" class="c-panel"/>
    <text x="34" y="270" class="t-sub">POSIX 三态退出码契约（写进自动化脚本与 set -euo pipefail 时务必区分 1 与 2）</text>
    <rect x="32" y="282" width="240" height="64" rx="8" class="c-green"/>
    <text x="152" y="306" text-anchor="middle" class="t-g">exit 0 · 至少命中一行</text>
    <text x="152" y="328" text-anchor="middle" class="t-sub">if grep -q ... 条件判定为真</text>
    <rect x="290" y="282" width="240" height="64" rx="8" class="c-amber"/>
    <text x="410" y="306" text-anchor="middle" class="t-a">exit 1 · 扫描正常但无匹配</text>
    <text x="410" y="328" text-anchor="middle" class="t-sub">不是报错；set -e 下需 || true</text>
    <rect x="548" y="282" width="240" height="64" rx="8" class="c-red"/>
    <text x="668" y="306" text-anchor="middle" class="t-r">exit 2 · 真正发生错误</text>
    <text x="668" y="328" text-anchor="middle" class="t-sub">非法参数、文件缺失或无权限</text>
  </g>
</svg>
</figure>

---

## 二、 最常用的命令速查

`grep` 的单字母选项可以合并连写（例如 `-rlI` 等价于 `-r -l -I`）。初学者建议先逐个认清常用单选项的作用，再看后面的高频组合。

### 1. 常用单个选项

| 选项                                      | 作用说明                                           | 单选项最简示例                              |
| :---------------------------------------- | :------------------------------------------------- | :------------------------------------------ |
| `-i` / `--ignore-case`                    | 忽略大小写匹配                                     | `grep -i 'error' app.log`                   |
| `-n` / `--line-number`                    | 在每行结果前打印行号                               | `grep -n 'ERROR' app.log`                   |
| `-v` / `--invert-match`                   | 反向选择，只输出**不匹配**的行                     | `grep -v 'healthcheck' app.log`             |
| `-w` / `--word-regexp`                    | 整词匹配（避免 `err` 误伤 `err_code`）             | `grep -w 'err' http_client.c`               |
| `-F` / `--fixed-strings`                  | 按纯字面量匹配，不解析 `.`、`*`、`[` 等正则符号    | `grep -F '10.0.1.12' app.log`               |
| `-E` / `--extended-regexp`                | 启用扩展正则（`\|`、`+`、`?`、`()` 无需反斜杠）    | `grep -E 'ERROR\|WARN' app.log`             |
| `-P` / `--perl-regexp`                    | 启用 Perl 兼容正则 PCRE2（仅 GNU，支持 `\d`、`\K`） | `grep -P 'err_code=\K[A-Z_]+' app.log`      |
| `-c` / `--count`                          | 不打印行内容，只统计每个文件的匹配行数             | `grep -c 'ERROR' app.log`                   |
| `-l` / `-L`                               | 只输出包含匹配（`-l`）或完全不含匹配（`-L`）的文件名 | `grep -l 'ERROR' logs/*.log`                |
| `-o` / `--only-matching`                  | 只输出命中的片段，不打印整行                       | `grep -o 'req_id=[a-z0-9]*' app.log`        |
| `-q` / `--quiet`                          | 静默执行，无输出，仅通过退出码供脚本判断           | `grep -q 'READY' boot.log`                  |
| `-m <N>` / `--max-count=<N>`              | 每个文件命满 `N` 行即停止扫描                      | `grep -m 3 'ERROR' app.log`                 |
| `-A` / `-B` / `-C <N>`                    | 附带命中行之后（`-A`）、之前（`-B`）或前后（`-C`）各 `N` 行 | `grep -C 2 'ERROR' app.log`                 |
| `-e <模式>` / `-f <文件>` / `--`          | 指定多个 OR 模式（`-e`）、从文件读模式（`-f`）或结束选项解析（`--`） | `grep -- '-O2' Makefile`                    |
| `-r` / `-R`                               | 递归扫描目录；`-r` 不跟随目录符号链接，`-R` 跟随全部符号链接 | `grep -r 'timeout' src/`                    |
| `-I` / `-a`                               | `-I` 直接跳过二进制文件；`-a` 强制把二进制文件按文本输出 | `grep -I 'ERROR' logs/*`                    |
| `--include` / `--exclude-dir`             | 递归时按通配符限定文件名（`--include`）或跳过指定目录 | `grep -r --exclude-dir=.git 'timeout' src/` |
| `-Z` / `--null`                           | 在输出的文件名后用 NUL 字节代替换行，配合 `xargs -0` | `grep -lZ 'timeout' src/*.c \| xargs -0 wc -l` |
| `--line-buffered`                         | 强制每行刷新输出缓冲，防止实时管道卡输出           | `tail -f app.log \| grep --line-buffered 'ERROR'` |

### 2. 高频组合速查

| 常用命令                                                                     | 作用                                                         | 典型场景                             |
| :--------------------------------------------------------------------------- | :----------------------------------------------------------- | :----------------------------------- |
| `grep -in 'timeout' app.log`                                                 | 忽略大小写（`-i`）并打印行号（`-n`）                         | 快速翻查单份日志里的异常记录         |
| `grep -F -- '-O2' Makefile`                                                  | 按纯字面量匹配（`-F`），用 `--` 结束选项解析                 | 搜索带 `.`、`[`、`-` 的 IP 或编译参数 |
| `grep -nw 'err' src/net/http_client.c`                                       | 带行号并仅匹配完整单词（`-w`），不误伤 `err_code`            | 定位短变量名、状态码或端口数字       |
| `grep -vE '^[[:space:]]*(#\|$)' /etc/nginx/nginx.conf`                       | 反向排除（`-v`）空白行与 `#` 注释行（POSIX 兼容写法）        | 只看配置文件里实际生效的指令         |
| `grep -nC 2 'ERROR' app.log`                                                 | 带行号显示命中行的前后各 2 行上下文                          | 查看报错前后的请求参数与重试记录     |
| `grep -e 'ETIMEDOUT' -e 'ECONNRESET' app.log`（或 `-F -f rules.txt`）        | 传入多个 OR 关系模式，或从文件逐行读取词表                   | 批量比对多组关键字或错误码白名单     |
| `grep -oP 'err_code=\K[A-Z_]+' app.log`                                      | 仅打印命中的子串（`-o`），配合 PCRE2 `\K` 丢弃前缀           | 提取结构化日志字段供下游聚合统计     |
| `grep -rlI --exclude-dir={.git,build} --include='*.c' 'timeout' src/`        | 递归只列出命中文件名（`-rl`），跳过二进制（`-I`）与无关目录  | 在大项目里先锁定文件再做后续处理     |
| `grep -rlZ 'timeout' src/ \| xargs -0 wc -l`                                 | 递归输出 NUL 分隔的文件名（`-rlZ`），配 `xargs -0` 安全传参  | 批量处理包含空格或特殊字符的文件路径 |
| `tail -f app.log \| grep --line-buffered 'ERROR' \| grep '504'`              | 中间级强制行缓冲，避免实时流在管道里被憋住                   | 多级实时日志管道过滤                 |

### 3. 四种匹配模式对照（`-F` / `-G` / `-E` / `-P`）

日常写 `grep` 正则时，最常遇到“明明语法没错却匹配不到”的情况，十有八九是混用了 BRE、ERE 与 PCRE 的转义规则[^1]：

<figure class="not-prose my-6">
<svg class="w-full h-auto" viewBox="0 0 820 364" role="img" aria-label="grep 四种匹配模式 -F 固定字符串、默认 -G BRE、-E ERE 与 -P PCRE2 在元字符转义规则、核心能力与跨平台兼容性上的对比矩阵" xmlns="http://www.w3.org/2000/svg">
  <style>
    .gr2 { font-family: ui-sans-serif, system-ui, -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, "Noto Sans SC", sans-serif; }
    .gr2 .t-title { font-size: 15px; font-weight: 700; fill: rgb(var(--color-neutral-800)); }
    .gr2 .t-head  { font-size: 13px; font-weight: 700; fill: rgb(var(--color-neutral-800)); }
    .gr2 .t-lbl   { font-size: 12.5px; font-weight: 600; fill: rgb(var(--color-neutral-800)); }
    .gr2 .t-sub   { font-size: 12px; fill: rgb(var(--color-neutral-500)); }
    .gr2 .t-code  { font-size: 12px; font-weight: 600; font-family: ui-monospace, SFMono-Regular, Menlo, Consolas, monospace; fill: rgb(var(--color-neutral-800)); }
    .gr2 .t-g     { font-size: 12.5px; font-weight: 700; fill: #059669; }
    .gr2 .t-b     { font-size: 12.5px; font-weight: 700; fill: #2563eb; }
    .gr2 .t-v     { font-size: 12.5px; font-weight: 700; fill: #7c3aed; }
    .gr2 .t-a     { font-size: 12.5px; font-weight: 700; fill: #d97706; }
    .gr2 .c-hdr   { fill: rgba(var(--color-neutral-200), 0.72); stroke: rgb(var(--color-neutral-400)); stroke-width: 1.2; }
    .gr2 .c-green { fill: rgba(16, 185, 129, 0.14); stroke: #059669; stroke-width: 1.4; }
    .gr2 .c-blue  { fill: rgba(59, 130, 246, 0.14); stroke: #2563eb; stroke-width: 1.4; }
    .gr2 .c-violet{ fill: rgba(139, 92, 246, 0.14); stroke: #7c3aed; stroke-width: 1.4; }
    .gr2 .c-amber { fill: rgba(245, 158, 11, 0.16); stroke: #d97706; stroke-width: 1.4; }
    html.dark .gr2 .t-title { fill: rgb(var(--color-neutral-100)); }
    html.dark .gr2 .t-head  { fill: rgb(var(--color-neutral-100)); }
    html.dark .gr2 .t-lbl   { fill: rgb(var(--color-neutral-100)); }
    html.dark .gr2 .t-sub   { fill: rgb(var(--color-neutral-400)); }
    html.dark .gr2 .t-code  { fill: rgb(var(--color-neutral-100)); }
    html.dark .gr2 .t-g     { fill: #34d399; }
    html.dark .gr2 .t-b     { fill: #60a5fa; }
    html.dark .gr2 .t-v     { fill: #a78bfa; }
    html.dark .gr2 .t-a     { fill: #fbbf24; }
    html.dark .gr2 .c-hdr   { fill: rgba(var(--color-neutral-700), 0.7); stroke: rgb(var(--color-neutral-500)); }
    html.dark .gr2 .c-green { fill: rgba(16, 185, 129, 0.22); stroke: #34d399; }
    html.dark .gr2 .c-blue  { fill: rgba(59, 130, 246, 0.22); stroke: #60a5fa; }
    html.dark .gr2 .c-violet{ fill: rgba(139, 92, 246, 0.24); stroke: #a78bfa; }
    html.dark .gr2 .c-amber { fill: rgba(245, 158, 11, 0.22); stroke: #fbbf24; }
  </style>
  <g class="gr2">
    <text x="410" y="26" text-anchor="middle" class="t-title">grep 四种匹配模式对照：元字符转义、核心能力与跨平台兼容</text>
    <rect x="18" y="42" width="156" height="30" rx="6" class="c-hdr"/>
    <text x="96" y="61" text-anchor="middle" class="t-head">模式与选项</text>
    <rect x="184" y="42" width="230" height="30" rx="6" class="c-hdr"/>
    <text x="299" y="61" text-anchor="middle" class="t-head">元字符与转义规则</text>
    <rect x="424" y="42" width="204" height="30" rx="6" class="c-hdr"/>
    <text x="526" y="61" text-anchor="middle" class="t-head">典型能力与适用场景</text>
    <rect x="638" y="42" width="164" height="30" rx="6" class="c-hdr"/>
    <text x="720" y="61" text-anchor="middle" class="t-head">POSIX 与跨平台</text>
    <rect x="18" y="82" width="156" height="60" rx="8" class="c-green"/>
    <text x="96" y="106" text-anchor="middle" class="t-lbl">-F（Fixed）</text>
    <text x="96" y="127" text-anchor="middle" class="t-sub">Fixed Strings</text>
    <rect x="184" y="82" width="230" height="60" rx="8" class="c-green"/>
    <text x="299" y="106" text-anchor="middle" class="t-lbl">全部字符按字面量匹配</text>
    <text x="299" y="127" text-anchor="middle" class="t-sub">. * [ ] ^ $ 均无需转义</text>
    <rect x="424" y="82" width="204" height="60" rx="8" class="c-green"/>
    <text x="526" y="106" text-anchor="middle" class="t-lbl">字面量与多词表速扫</text>
    <text x="526" y="127" text-anchor="middle" class="t-sub">IP、路径、代码、-f 词表</text>
    <rect x="638" y="82" width="164" height="60" rx="8" class="c-green"/>
    <text x="720" y="106" text-anchor="middle" class="t-g">POSIX 标准</text>
    <text x="720" y="127" text-anchor="middle" class="t-sub">GNU / BSD / BusyBox</text>
    <rect x="18" y="152" width="156" height="60" rx="8" class="c-blue"/>
    <text x="96" y="176" text-anchor="middle" class="t-lbl">默认 / -G（BRE）</text>
    <text x="96" y="197" text-anchor="middle" class="t-sub">Basic Regexp</text>
    <rect x="184" y="152" width="230" height="60" rx="8" class="c-blue"/>
    <text x="299" y="176" text-anchor="middle" class="t-lbl">( ) { } 须反斜杠转义</text>
    <text x="299" y="197" text-anchor="middle" class="t-sub">\+ \? \| 属 GNU 扩展</text>
    <rect x="424" y="152" width="204" height="60" rx="8" class="c-blue"/>
    <text x="526" y="176" text-anchor="middle" class="t-lbl">简单行首尾 ^ $ 匹配</text>
    <text x="526" y="197" text-anchor="middle" class="t-sub">支持反向引用 \1..\9</text>
    <rect x="638" y="152" width="164" height="60" rx="8" class="c-blue"/>
    <text x="720" y="176" text-anchor="middle" class="t-b">POSIX 基础标准</text>
    <text x="720" y="197" text-anchor="middle" class="t-sub">勿依赖 \| \+ 跨平台</text>
    <rect x="18" y="222" width="156" height="60" rx="8" class="c-violet"/>
    <text x="96" y="246" text-anchor="middle" class="t-lbl">-E（ERE）</text>
    <text x="96" y="267" text-anchor="middle" class="t-sub">Extended Regexp</text>
    <rect x="184" y="222" width="230" height="60" rx="8" class="c-violet"/>
    <text x="299" y="246" text-anchor="middle" class="t-lbl">+ ? | ( ) { } 直接生效</text>
    <text x="299" y="267" text-anchor="middle" class="t-sub">匹配字面符号才加 \</text>
    <rect x="424" y="222" width="204" height="60" rx="8" class="c-violet"/>
    <text x="526" y="246" text-anchor="middle" class="t-lbl">多分支 A|B 与量词</text>
    <text x="526" y="267" text-anchor="middle" class="t-sub">日常正则默认首选</text>
    <rect x="638" y="222" width="164" height="60" rx="8" class="c-violet"/>
    <text x="720" y="246" text-anchor="middle" class="t-v">POSIX 扩展标准</text>
    <text x="720" y="267" text-anchor="middle" class="t-sub">GNU / BSD / BusyBox</text>
    <rect x="18" y="292" width="156" height="60" rx="8" class="c-amber"/>
    <text x="96" y="316" text-anchor="middle" class="t-lbl">-P（PCRE2）</text>
    <text x="96" y="337" text-anchor="middle" class="t-sub">Perl 兼容正则</text>
    <rect x="184" y="292" width="230" height="60" rx="8" class="c-amber"/>
    <text x="299" y="316" text-anchor="middle" class="t-lbl">支持 \d \s 非贪婪 *?</text>
    <text x="299" y="337" text-anchor="middle" class="t-sub">支持环视 (?&lt;=...) 与 \K</text>
    <rect x="424" y="292" width="204" height="60" rx="8" class="c-amber"/>
    <text x="526" y="316" text-anchor="middle" class="t-lbl">配 -o 精准抠取字段值</text>
    <text x="526" y="337" text-anchor="middle" class="t-sub">减少再接 sed / awk</text>
    <rect x="638" y="292" width="164" height="60" rx="8" class="c-amber"/>
    <text x="720" y="316" text-anchor="middle" class="t-a">仅 GNU grep</text>
    <text x="720" y="337" text-anchor="middle" class="t-sub">macOS / Alpine 默认无</text>
  </g>
</svg>
</figure>

同一份模拟网关日志 `logs/api-gateway.log` 在四种模式下的典型写法与实测输出如下：

{{< tabs >}}
{{< tab label="-F 固定字符串" >}}
IP 地址、带点号的配置键或含括号的报错信息不需要正则语义，直接用 `-F` 可以彻底避免把 `.` 误当成“任意字符”：

```bash
grep -F '10.0.1.12' logs/api-gateway.log
```

```text
2026-12-10 10:01:11 INFO  req_id=a104 path=/api/v1/orders upstream=10.0.1.12:8080
```
{{< /tab >}}
{{< tab label="默认 BRE（-G）" >}}
不加模式选项时默认按基本正则解析。分组和分支必须加反斜杠转义（且 `\|`、`+`、`?` 的反斜杠形式属于 GNU BRE 扩展，不保证在精简容器的 POSIX `grep` 上可用）：

```bash
grep 'err_code=\(ETIMEDOUT\|ECONNRESET\)' logs/api-gateway.log
```

```text
2026-12-10 10:01:12 ERROR req_id=a104 path=/api/v1/orders status=504 err_code=ETIMEDOUT latency_ms=3005
2026-12-10 10:01:20 ERROR req_id=a105 path=/api/v1/pay status=502 err_code=ECONNRESET latency_ms=42
2026-12-10 10:01:25 ERROR req_id=a106 path=/api/v1/orders status=504 err_code=ETIMEDOUT latency_ms=3012
2026-12-10 10:01:34 ERROR req_id=a108 path=/api/v1/orders status=504 err_code=ETIMEDOUT latency_ms=3008
```
{{< /tab >}}
{{< tab label="-E 扩展正则（推荐）" >}}
日常需要 `|`、`(` `)`、`+`、`?`、`{m,n}` 时直接加 `-E`，既去掉繁琐的反斜杠，又完全符合 POSIX 规范：

```bash
grep -E 'err_code=(ETIMEDOUT|ECONNRESET)' logs/api-gateway.log
```

```text
2026-12-10 10:01:12 ERROR req_id=a104 path=/api/v1/orders status=504 err_code=ETIMEDOUT latency_ms=3005
2026-12-10 10:01:20 ERROR req_id=a105 path=/api/v1/pay status=502 err_code=ECONNRESET latency_ms=42
2026-12-10 10:01:25 ERROR req_id=a106 path=/api/v1/orders status=504 err_code=ETIMEDOUT latency_ms=3012
2026-12-10 10:01:34 ERROR req_id=a108 path=/api/v1/orders status=504 err_code=ETIMEDOUT latency_ms=3008
```
{{< /tab >}}
{{< tab label="-P PCRE2（仅 GNU）" >}}
在 GNU grep 里需要只提取键值对的值部分（不包含前缀 `err_code=`）时，`-oP` 配合 `\K`（重置匹配起点）或正向回顾 `(?<=err_code=)` 能省去再接一道 `cut`/`sed`：

```bash
grep -oP 'err_code=\K[A-Z_]+' logs/api-gateway.log
```

```text
UPSTREAM_WARMUP
ETIMEDOUT
ECONNRESET
ETIMEDOUT
RATE_LIMIT
ETIMEDOUT
```
{{< /tab >}}
{{< /tabs >}}

> [!TIP]- 展开速查：POSIX 字符类与 `--binary-files` 策略
> 在 `-G` / `-E`（不依赖 `-P` 的 `\d`、`\s`）下编写跨平台脚本时，应使用 POSIX 字符类（注意必须写在方括号集合内部，写作两层括号 `[[:digit:]]`）：
>
> | POSIX 写法     | 等价含义（C / ASCII 口径） | 常见替代场景             |
> | :------------- | :------------------------- | :----------------------- |
> | `[[:digit:]]`  | `[0-9]`                    | 替代 PCRE 的 `\d`        |
> | `[[:space:]]`  | 空格、`\t`、`\r`、`\n` 等  | 替代 PCRE 的 `\s`        |
> | `[[:alnum:]_]` | 字母、数字与下划线         | 替代 PCRE 的 `\w`        |
> | `[[:xdigit:]]` | `[0-9A-Fa-f]`              | 匹配十六进制地址或哈希值 |
>
> 遇到包含 NUL 字节（`\0`）的文件时，`--binary-files=TYPE` 有三种取值：默认 `binary`（仅打印 `binary file matches` 并停止读取该文件）、`without-match`（等价 `-I`，视作不匹配并直接跳过）以及 `text`（等价 `-a`，强制按文本逐行输出）。

---

## 三、 高频实战组合

### 1. 四步下钻排查服务日志

拿到一批线上日志目录时，先缩范围、再去噪看上下文、最后提字段做聚合，往往比直接拿编辑器打开大文件快得多：

{{< steps >}}
{{< step number="1" title="先跨目录锁定命中文件并跳过二进制" >}}
如果日志目录里混有转储文件或压缩追踪包（如 `trace.bin`），不加 `-I` 会把二进制文件一并列出来；加上 `-rlI` 可以只输出纯文本命中路径：

```bash
# 不加 -I 时会混入含 NUL 字节的二进制文件
grep -rl 'ERROR' logs/
# logs/trace.bin
# logs/api-gateway.log

# 加 -I 跳过二进制，干净锁定目标日志
grep -rlI 'ERROR' logs/
```

```text
logs/api-gateway.log
```
{{< /step >}}
{{< step number="2" title="先过滤噪音，再看行号与上下文" >}}
用 `-nC 1` 打印前后各 1 行上下文。先看未去噪时的直接检索输出（留意行号后的分隔符：`:` 表示真正命中行，`-` 表示上下文行，不连续的匹配块之间用 `--` 隔开）：

```bash
grep -nC 1 -E 'UPSTREAM_WARMUP|RATE_LIMIT' logs/api-gateway.log
```

```text
2-2026-12-10 10:01:05 INFO  req_id=a102 path=/api/v1/orders status=200 latency_ms=18
3:2026-12-10 10:01:08 WARN  req_id=a103 path=/healthcheck status=503 err_code=UPSTREAM_WARMUP
4-2026-12-10 10:01:11 INFO  req_id=a104 path=/api/v1/orders upstream=10.0.1.12:8080
--
8-2026-12-10 10:01:25 ERROR req_id=a106 path=/api/v1/orders status=504 err_code=ETIMEDOUT latency_ms=3012
9:2026-12-10 10:01:29 WARN  req_id=a107 path=/api/v1/pay status=429 err_code=RATE_LIMIT latency_ms=5
10-2026-12-10 10:01:34 ERROR req_id=a108 path=/api/v1/orders status=504 err_code=ETIMEDOUT latency_ms=3008
```

如果不想让第 3 行的 `/healthcheck` 干扰排查，注意过滤顺序：不要先 `-C 1` 再 `| grep -v '/healthcheck'`（那样被剔除行的上下文仍会残留），应当**先 `grep -v '/healthcheck'` 去噪，再接 `grep -C 1`**。
{{< /step >}}
{{< step number="3" title="提取字段并按频次 Top-N 聚合" >}}
确认报错字段格式后，用 `-oP` 抠出 `err_code` 的值，经 `sort | uniq -c | sort -nr` 汇总占比最高的问题类型：

```bash
grep -oP 'err_code=\K[A-Z_]+' logs/api-gateway.log | sort | uniq -c | sort -nr
```

```text
      3 ETIMEDOUT
      1 UPSTREAM_WARMUP
      1 RATE_LIMIT
      1 ECONNRESET
```
{{< /step >}}
{{< step number="4" title="实时日志多级管道加 `--line-buffered`" >}}
上线观察修复效果时，常会用 `tail -f` 或 `journalctl -f` 串联两级 `grep`。只要 `grep` 的标准输出连到管道而非终端，libc 会自动切为块缓冲（通常 4 KiB），低流量下屏幕会长时间空白。给**除最后一段外的中间 `grep`** 加上 `--line-buffered` 即可实时刷出：

```bash
tail -f logs/api-gateway.log | grep --line-buffered 'ERROR' | grep 'ETIMEDOUT'
```
{{< /step >}}
{{< /steps >}}

### 2. 特殊符号、整词边界与批量模式（`--`、`-w`、`-f`、`-m`）

排查编译脚本或短标识符时，以下几个参数能直接省去大量误匹配：

```bash
# 1. 搜索以短横线开头的编译选项：不加 -- 会把 -O2 当成 grep 自己的非法参数
grep '-O2' src/Makefile
# grep: invalid option -- 'O'
# exit=2

# 用 -- 显式声明后续不再解析选项（或改用 -e '-O2'）
grep -nF -- '-O2' src/Makefile
```

```text
1:CFLAGS = -O2 -Wall -Wextra -std=c17
2:LDFLAGS = -O2 -lpthread
```

```bash
# 2. -w 整词边界：只匹配独立单词 err，排除 err_code（注意下划线 _ 属于单词字符）
grep -nw 'err' src/net/http_client.c
```

```text
3:    int err = 0;
5:    if (err != 0) return err_code; // retry on timeout
```

```bash
# 3. -m 限制最多命中 2 行后提前停扫（查几十 GB 大日志时能明显节省耗时）
grep -m 2 -n 'ERROR' logs/api-gateway.log
```

```text
5:2026-12-10 10:01:12 ERROR req_id=a104 path=/api/v1/orders status=504 err_code=ETIMEDOUT latency_ms=3005
7:2026-12-10 10:01:20 ERROR req_id=a105 path=/api/v1/pay status=502 err_code=ECONNRESET latency_ms=42
```

```bash
# 4. -f 从规则文件批量加载多个模式（每行一条），配合 -F 做固定词表匹配
printf 'ECONNRESET\nRATE_LIMIT\n' > patterns.txt
grep -nF -f patterns.txt logs/api-gateway.log
```

```text
7:2026-12-10 10:01:20 ERROR req_id=a105 path=/api/v1/pay status=502 err_code=ECONNRESET latency_ms=42
9:2026-12-10 10:01:29 WARN  req_id=a107 path=/api/v1/pay status=429 err_code=RATE_LIMIT latency_ms=5
```

### 3. 递归代码检索、符号链接差异与安全管道联动

在代码仓库里做递归搜索，必须习惯性过滤构建产物和版本库目录；同时要注意 `-r` 和 `-R` 对符号链接的行为并不相同：

```bash
# 1. 限定只扫 .c / .h，同时跳过 .git、build 与二进制文件
grep -rnI --exclude-dir=.git --exclude-dir=build --include='*.c' --include='*.h' 'timeout' src/
```

```text
src/net/http_client.h:3:/* timeout default: 3000ms */
src/net/http_client.c:5:    if (err != 0) return err_code; // retry on timeout
```

```bash
# 2. -r 默认不跟随目录符号链接；-R 会跟随全部符号链接（遇到循环链接需留心）
grep -rn 'target_token' symtest/scan_dir/
# symtest/scan_dir/local.txt:1:target_token=local_file

grep -Rn 'target_token' symtest/scan_dir/
# symtest/scan_dir/local.txt:1:target_token=local_file
# symtest/scan_dir/link_dir/note.txt:1:target_token=found_via_symlink
```

如果要把命中的文件列表交给后续命令（如 `wc`、`sed`、`rm`），切忌直接 `xargs` 而不加 `-Z` / `-0`——路径里只要出现空格（如 `src/config/app config.conf`），普通 `xargs` 会把它拆成两个不存在的文件。用 `-lZ` 输出 NUL 分隔符配合 `xargs -0` 就能安全传递：

```bash
grep -rlZ --exclude-dir=build 'timeout' src/ | xargs -0 wc -l
```

```text
  2 src/config/app config.conf
  5 src/net/http_client.h
  7 src/net/http_client.c
 14 total
```

### 4. 参数选型决策流与跨工具 / 跨平台对照

动手输入命令前，可以按下面这条路径快速决定参数组合，或在合适的时候切到 `rg`（`ripgrep`）：

{{< mermaid >}}
flowchart TB
    Start(["明确检索需求"]) --> IsLiteral{"纯字面量或含<br>. [ ] - 符号？"}
    IsLiteral -->|是| UseF["-F 固定字符串<br>- 开头加 --"]
    IsLiteral -->|否| NeedPcre{"需环视或非贪婪<br>精准抠字段？"}
    NeedPcre -->|是| UseP["-oP（仅 GNU）<br>跨平台换 awk"]
    NeedPcre -->|否| UseE["-E 扩展正则<br>POSIX 通用"]
    UseF --> Scope{"检索场景"}
    UseP --> Scope
    UseE --> Scope
    Scope -->|单文件或日志| Single["-n / -C / -m<br>实时流加<br>--line-buffered"]
    Scope -->|仓库递归检索| Repo{"已装 ripgrep？"}
    Scope -->|脚本条件判定| Script["-q 静默判定<br>放 if 或 || true"]
    Repo -->|已装 rg| UseRg["直接用 rg<br>默认遵守<br>.gitignore"]
    Repo -->|仅带 grep| UseRec["grep -rnI 过滤<br>-lZ | xargs -0"]

    classDef hw stroke:#f59e0b,stroke-width:2px
    classDef idx stroke:#2563eb,stroke-width:2px
    classDef ok stroke:#10b981,stroke-width:2px
    classDef fault stroke:#ef4444,stroke-width:2px
    class Start,IsLiteral,NeedPcre,Scope,Repo hw
    class UseF,UseE,UseP idx
    class Single,UseRg,UseRec,Script ok
{{< /mermaid >}}

不同工具和操作系统自带的 `grep` 在参数支持上差异不小，在容器或跨平台脚本中尤为明显：

{{< tabs >}}
{{< tab label="GNU grep（主流 Linux）" >}}
所有主流 Linux 发行版（Fedora / Debian / Ubuntu / RHEL / Arch）默认预装，零额外依赖，功能最全：

- 支持 `-P`（PCRE2）、`--include` / `--exclude-dir`、`--line-buffered`、`-Z`、`-o` 与 `--color=auto`。
- 适合服务器排障、CI 环境和需要稳定可移植的 Bash 脚本。
{{< /tab >}}
{{< tab label="ripgrep（rg 15.2 实测）" >}}
在本地开发机上搜索大型代码库时，Rust 编写的 `rg` 默认递归当前目录、自动遵守 `.gitignore`、默认跳过隐藏目录和二进制文件，并启用多线程并发扫描。同一份带 `.gitignore`（忽略 `build/`）的 `src/` 样本实测对比：

```bash
# 自动跳过 .git/ 与 build/，无需手写一长串 --exclude-dir
rg --no-heading --line-number 'timeout' src/
```

```text
src/net/http_client.c:5:    if (err != 0) return err_code; // retry on timeout
src/net/http_client.h:3:/* timeout default: 3000ms */
src/config/app config.conf:1:upstream_timeout_ms = 3000
```

```bash
# 按内置语言类型 -t c 筛选（同时涵盖 .c 与 .h）
rg -t c --no-heading --line-number 'timeout' src/
```

```text
src/net/http_client.c:5:    if (err != 0) return err_code; // retry on timeout
src/net/http_client.h:3:/* timeout default: 3000ms */
```

高频参数快速映射：

| GNU grep 写法                         | `rg` 等价写法                 | 说明                                     |
| :------------------------------------ | :---------------------------- | :--------------------------------------- |
| `grep -rnI --exclude-dir=.git pat .`  | `rg pat`                      | 默认递归、带行号、跳过二进制与忽略规则   |
| `grep -rn --include='*.c' pat .`      | `rg -t c pat` / `rg -g '*.c'` | 按内置语言类型或 glob 过滤               |
| `grep -F pat` / `grep -P pat`         | `rg -F pat` / `rg -P pat`     | 默认引擎自带 `\d`/`*?`，环视才需开 `-P`  |
| 需连同隐藏与忽略文件一起搜            | `rg -uu pat`                  | `-u` 取消 `.gitignore`，`-uu` 再含隐藏文件 |
{{< /tab >}}
{{< tab label="macOS BSD & Alpine BusyBox" >}}
把 Linux 上写顺手的命令直接搬到 macOS 或 Alpine 容器里，最常撞到下面三处兼容差异：

- **不支持 `-P`（PCRE2）**：macOS 自带 BSD `grep` 与 Alpine 默认 BusyBox `grep` 均无 `-P`。写跨平台脚本时应固定用 `-E` + POSIX 字符类，复杂提取改交 `awk` 或 `perl`。
- **BusyBox `grep` 精简了大量长选项**：极简镜像里的 BusyBox 版本常不支持 `--exclude-dir`、`--include` 或 `--line-buffered`；需要过滤路径时改由 `find ... -exec grep ... +` 驱动，或在 Dockerfile 中显式安装 GNU `grep`。
- **BSD `grep` 的选项位置更严格**：GNU `grep` 允许把选项写在文件名后面（如 `grep foo file.log -n`），BSD `grep` 遇到第一个非选项参数就会停止解析后续选项，因此养成**所有选项写在模式和文件前面**的习惯最稳妥。
{{< /tab >}}
{{< /tabs >}}

---

## 四、 易错点与排坑备忘

> [!WARNING]
> **在 `set -euo pipefail` 脚本中，`grep` 未匹配返回 `1` 会直接中止脚本；`grep -q` 提前退出还会让上游触发 `SIGPIPE`（`141`）。**
> 下面两条在本机实测即可直接复现：
> ```bash
> grep -q 'ERROR' logs/api-gateway.log; echo "matched exit=$?"     # matched exit=0
> grep -q 'FATAL' logs/api-gateway.log; echo "no-match exit=$?"    # no-match exit=1
> grep -q 'ERROR' logs/not_exist.log 2>&1; echo "error exit=$?"    # error exit=2
>
> # 上游写入量超出管道缓冲区时，grep -q 命中首行立刻退出，上游收到 SIGPIPE 返回 141
> bash -c 'set -o pipefail; seq 200000 | grep -q "^1$"'; echo "pipefail+grep -q exit=$?"
> # pipefail+grep -q exit=141
> ```
> 规避方法：做条件分支时直接把 `grep -q` 放进 `if`（`if grep -q ...; then` 不触发 `-e`）；统计或允许零命中的变量赋值写成 `count=$(grep -c 'ERROR' app.log || true)`（若需区分“真报错 `2`”，显式检查 `$? -le 1`）；面对可能触发 `SIGPIPE` 的大流管道，优先让 `grep` 直接读文件或将结果先落入临时文件/进程替换，而不是把无限流或超大流直接塞进 `grep -q`。

1. **忘记给正则加单引号，被 Shell 提前展开**：写成 `grep foo* app.log` 或 `grep $PORT app.log` 时，Bash 会先把 `foo*` 展开成当前目录的文件名、把 `$PORT` 替换掉，根本没把你以为的模式传给 `grep`。只要模式不需要变量插值，一律用单引号 `'...'` 包裹。
2. **搜 `-` 开头的内容不加 `--` 或 `-e`**：像 `grep '-Wall' Makefile` 会直接被解析成无效选项返回 `2`。遇到待查关键字由变量传入且内容不可控时，脚本里应固定写 `grep -F -- "$pattern" "$file"`。
3. **误以为管道里“卡死没日志”是上游没输出**：`tail -f app.log | grep A | grep B` 在低频日志下会迟迟不打印，根因是第一个 `grep` 输出到管道时默认开启块缓冲（攒够几 KB 才 flush）。给非末尾的 `grep` 加上 `--line-buffered` 即可解除延迟。
4. **忽略二进制文件静默提示与 `-r` / `-R` 符号链接陷阱**：日志文件里偶尔混入零字节（例如进程崩溃写坏的日志）时，默认 `grep` 只会报一句 `grep: logs/trace.bin: binary file matches` 而不再打印后续文本行，确认它是坏日志时改用 `grep -a` 强制按文本扫，纯跳过二进制则用 `-I`；递归扫描外部挂载目录时注意 `-r` 不跟随符号链接而 `-R` 会跟随，误用 `-R` 碰到循环符号链接可能引起无效扫描。
5. **用 `ps aux | grep nginx` 把 `grep` 进程自己也查了出来**：因为 `grep nginx` 自身的命令行就包含 `nginx`。经典技巧是把首字母放进字符类 `ps aux | grep '[n]ginx'`（模式本身含方括号，不会匹配自己），但在日常排障里更推荐直接改用 `pgrep -af nginx`。

### 常见延伸问答

{{< accordion mode="collapse" separated="true" >}}
{{< accordionItem title="为什么老教程常说加 LC_ALL=C 能给 grep 提速？在现代 GNU grep 上还成立吗？" open="true" >}}
这要区分具体模式，不能一概而论。在本机 GNU grep 3.12 上对一份 50 万行（约 39 MB）的合成日志做三轮取最小值实测：

- **纯字面量 `-F` 与区分大小写的简单正则**：`en_US.UTF-8`（5.0 ms / 5.4 ms）与 `LC_ALL=C`（4.7 ms / 4.9 ms）几乎无差距，因为现代 GNU grep 的 DFA 对常见 UTF-8 模式已做了专门快路径优化。
- **忽略大小写叠加通配符（`grep -icE 'req_id=.*etimedout'`）**：`en_US.UTF-8` 耗时 **65.1 ms**，而 `LC_ALL=C` 降至 **18.4 ms**（提速约 3.5 倍），因为 C locale 下不必逐字符做多字节 Unicode 大小写折叠。

同时必须留意两点 locale 细节：
1. 加了 `LC_ALL=C` 后，`.` 会从“匹配一个多字节字符”变成“匹配一个单字节”，遇到多字节 UTF-8 字符会改变匹配结果：

   ```bash
   printf 'café\ncafe\n' | LC_ALL=en_US.UTF-8 grep -E '^caf.$'   # 输出 café 和 cafe
   printf 'café\ncafe\n' | LC_ALL=C grep -E '^caf.$'             # 仅输出 cafe（é 占 2 字节）
   ```

2. 早期教程还常提醒非 C locale 下 `[a-z]` 会按字典序把大写字母卷进来（如 `a A b B ...`）；现代 GNU grep（2.26+）已默认采用 Rational Range Interpretation（按码点顺序解释字符范围），在本机 `en_US.UTF-8` 下 `^[a-z]$` 仅匹配小写字母，但编写需兼容老旧系统或 `sed`/`awk` 的脚本时仍建议优先用 `[[:lower:]]`。

综上，只有**确定待检索文本是纯 ASCII 日志**且在做大文件忽略大小写或复杂正则扫描时，才建议前置 `LC_ALL=C`。
{{< /accordionItem >}}
{{< accordionItem title="什么时候该停用 grep，转而用 awk / sed / jq / rg？" >}}
- **需要按列切分、做数值比较或跨行状态统计**（例如“统计响应时间 `> 500ms` 的请求均值”）：交给 `awk`，不要把多个 `grep` 和 `cut` 堆成长管道。
- **需要原地或流式替换文本内容**：交给 `sed`（`grep` 只读过滤，不做修改）。
- **日志或接口返回本身是 JSON**：直接用 `jq`，正则解析带转义引号或字段乱序的 JSON 非常脆弱。
- **日常在本地开发机搜索 Git 源码仓库**：优先用 `rg`，省去反复手写 `--exclude-dir` 和 `-I`。
{{< /accordionItem >}}
{{< /accordion >}}

查 systemd 托管服务的日志时，可以先由 `journalctl` 按服务单元、启动批次和时间窗切出干净切片（它本身也内置 `-g` PCRE 过滤），再按需交 `grep` 二次提炼；若打算把 `grep` 写进带 `set -euo pipefail` 的自动化脚本，推荐顺带核对 Shell 严格模式与退出码规则：

{{< article link="/posts/linux-cmd-journalctl/" showSummary=true >}}

{{< article link="/posts/linux-shell-scripting/" showSummary=true >}}

[^1]: 标准 POSIX BRE 只定义了 `\(` `\)` 与 `\{m,n\}`，并未规定 `\|`、`\+`、`\?`；GNU grep 在 BRE 模式下额外接受了这三项扩展，但在严格遵循 POSIX 的环境或部分精简容器的 `grep` 中它们会按字面字符处理。需要分支或量词时直接加 `-E` 既省去转义又能保证跨平台行为一致。
