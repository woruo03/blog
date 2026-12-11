---
title: "Linux Shell 脚本编写专题（Bash）"
date: 2026-12-10
lastmod: 2026-12-10
description: "整理 Linux 下编写工程级 Bash 脚本的核心语法与常见陷阱，涵盖脚本骨架与 set -euo pipefail 暗坑、引号与展开规则、数组与位置参数、[[ ]] 条件判断与 case 选项解析、I/O 重定向 dup2 顺序与 Here-Doc、管道子 Shell 陷阱、安全逐行读文件、函数与 trap 清理钩子，以及调试手段与 ShellCheck 实测对照。"
summary: "Linux 笔记专栏第五篇：面向有常规编程基础的开发者，梳理 Bash 脚本的核心语义、严格模式暗坑、引号展开矩阵、重定向顺序与 trap 清理规范，附实机验证片段与 ShellCheck 排坑速查。"
tags: ["Linux", "Shell", "Bash", "脚本编程", "ShellCheck"]
categories: ["学习笔记"]
series: ["linux-notes"]
series_order: 5
slug: "linux-shell-scripting"
draft: false
showTableOfContents: true
showZenMode: true
---

本文是「Linux 笔记」专栏的第五篇，整理在 Linux 工程环境里编写自动化 Shell 脚本（以 **Bash** 为主）的核心语法、易错边界与调试方法。日常交互终端可以用 Fish 或 Zsh，但构建脚本、部署流程和 CI 流水线普遍使用 Bash——主流 Linux 发行版和多数 CI 运行环境默认预装了它。唯一需要留意的边界是 Alpine Linux、BusyBox 这类极简容器镜像：它们往往只带 POSIX `/bin/sh`（`ash` 或 `dash`），如果脚本需要在这些镜像里跑，要么显式安装 `bash`，要么退回 POSIX `sh` 语法（不用 `[[ ]]`、数组等 Bash 扩展；注：`set -o pipefail` 虽已纳入 POSIX.1-2024，但多数老版本 `dash`/`ash` 尚未支持[^1]）。

{{< badge >}}GNU Bash 5.3{{< /badge >}} {{< badge >}}POSIX sh 对比{{< /badge >}}

如果你平时写 C/C++、Go 或 Python，上手 Bash 最需要切换的是两个底层约定：**Bash 里的值默认都是字符串，没有编译期静态类型；分支和循环的真假也不看布尔字面量，而是看命令的退出码（`0` 为真，非 `0` 为假）**。抓住这两点，后面很多容易踩坑的语法行为就好解释了。

---

## 一、 脚本骨架、执行方式与严格模式 `set -euo pipefail`

### 1. 标准开头与三种运行方式

工程里的 Bash 脚本开头通常固定写这两行：

```bash
#!/usr/bin/env bash
set -euo pipefail
```

- **Shebang（`#!`）**：告诉内核 `execve()` 用哪个解释器执行文件。`#!/usr/bin/env bash` 会在 `$PATH` 中查找 `bash`，比写死 `#!/bin/bash` 更能兼容 NixOS、BSD 或自定义工具链环境；在 `cron` 或极简环境里若 `$PATH` 受限，也可写绝对路径 `#!/usr/bin/bash` 或 `#!/bin/bash`。
- **三种运行方式的区别**：
  - `chmod +x deploy.sh && ./deploy.sh`：由内核读取 Shebang 启动独立子进程执行（最常用）。
  - `bash deploy.sh`：直接把文件交给 `bash` 解释，不要求文件具备 `+x` 权限，且会忽略文件首行的 Shebang。
  - `source env.sh`（或 `. env.sh`）：**在当前 Shell 进程内直接执行**，不创建子进程；专门用来加载环境变量或导出函数。注意不要在打算被 `source` 的文件里写 `set -e` 或 `exit`，否则报错时会把当前终端会话一并关闭。

### 2. `set -euo pipefail` 逐项拆解与 4 个常见暗坑

默认情况下，Bash 遇到某条命令失败会打印一行报错然后继续往下跑，遇到未定义变量会悄悄展开成空字符串。在自动化脚本里这容易引发误操作（例如 `rm -rf "${BUILD_DIR}/"` 里变量拼错时可能酿成事故），因此一般会在开头打开严格模式：

| 选项 | 完整写法 | 作用 |
| :-- | :-- | :-- |
| `-e` | `set -o errexit` | 任一简单命令返回非 `0` 退出码时立刻中止脚本 |
| `-u` | `set -o nounset` | 引用未定义的变量或位置参数时直接报错退出 |
| `-o pipefail` | `set -o pipefail` | 管道退出码取**最后一个非 `0` 阶段**的退出码，而非默认只看最后一段 |

不过打开 `set -euo pipefail` 并不等于不会踩坑，下面 4 个暗坑在真实脚本里经常遇到（以下均在 GNU Bash 5.3 实测验证）：

1. **`((i++))` 在 `i=0` 时直接杀掉脚本**：在 Bash 算术求值 `(( ... ))` 中，表达式结果为 `0` 时退出码是 `1`。`i=0` 执行后置自增 `((i++))` 表达式求值为 `0`，立刻触发 `set -e` 退出。计数请统一改用 **`((++i))`**、**`((i += 1))`** 或 **`i=$((i + 1))`**（后者在任意初值下退出码恒为 `0`）。
2. **`local out=$(failing_cmd)` 会静默吞掉错误**：`local`、`export`、`declare` 本身是内建命令，即使右侧命令替换失败，赋值语句的整体退出码仍是 `local` 的 `0`，`set -e` 完全捕获不到。必须拆成两行：`local out; out=$(failing_cmd)`。
3. **`pipefail` 撞上 `SIGPIPE`（退出码 `141`）**：像 `yes | head -n 1` 或大日志流接 `grep -q "OK"` 这类管道，下游提前读够数据并关闭读端后，上游继续写管道会收到内核发出的 `SIGPIPE` 并以 `141` 退出；开启 `pipefail` 后整条管道会被判定失败。遇到这类“下游提前截断”场景，需要针对该语句关闭检查或改用非流式写法。
4. **`if` 条件与 `&&` / `||` 左侧不触发 `set -e`**：在 `if cmd; then`、`cmd || fallback` 中，命令失败属于正常分支判断，不会触发中止。如果某条命令允许失败（例如 `grep` 没匹配到时返回 `1`，或清理时进程早已退出），显式加上 **`|| true`** 表达意图。

```bash
# 本机实测验证 ((i++))、local 吞错与 pipefail+SIGPIPE
bash -c 'set -e; i=0; ((i++)); echo reached'; echo "((i++)) exit=$?"
bash -c 'set -e; i=0; ((++i)); echo "reached i=$i"'; echo "((++i)) exit=$?"
bash -c 'set -e; f() { local out=$(false); echo masked; }; f'; echo "inline local exit=$?"
bash -c 'set -e; f() { local out; out=$(false); echo never; }; f'; echo "split local exit=$?"
bash -c 'set -o pipefail; yes | head -n 1 >/dev/null'; echo "pipefail+SIGPIPE exit=$?"
```

```text
((i++)) exit=1
reached i=1
((++i)) exit=0
masked
inline local exit=0
split local exit=1
pipefail+SIGPIPE exit=141
```

> [!NOTE]- 容易漏掉的第 5 个边界：`if my_func` 会整条调用链禁用 `set -e`
> 在 POSIX 与 Bash 中，一旦把函数放进条件上下文（例如 `if deploy_step; then`、`deploy_step || handle_err`），函数内部乃至它继续调用的所有子函数都会**暂时忽略 `set -e`**——即使中间某步失败，也不会提前中止，而是继续跑到函数最后一行才返回最后一条语句的退出码。如果希望函数内部保持严格中止语义，不要把它放进 `if` / `||` 条件里，或显式用 `cmd || return 1` 逐句短路。

配合下文第 5 节的 `trap cleanup EXIT`，脚本的正常退出和异常中止都会汇总到同一个清理入口：

{{< mermaid >}}
flowchart TB
    Start(["脚本启动：set -euo pipefail + trap cleanup EXIT"]) --> Run["顺序执行业务命令"]
    Run --> Branch{"执行结果 / 外部信号"}
    Branch -->|全部成功退出（退出码 0）| Trap["触发 EXIT 钩子：执行 cleanup()"]
    Branch -->|命令非 0 或未定义变量（-e / -u）| Err["立即中止后续语句（保留退出码）"]
    Branch -->|管道任一段失败（pipefail）| Err
    Branch -->|收到 SIGINT / SIGTERM| Sig["中止当前执行流（注：SIGKILL 无法捕获）"]
    Err --> Trap
    Sig --> Trap
    Trap --> Done(["停止后台进程 + 删除 mktemp 临时目录 → 退出"])

    classDef hw stroke:#f59e0b,stroke-width:2px
    classDef idx stroke:#2563eb,stroke-width:2px
    classDef ok stroke:#10b981,stroke-width:2px
    classDef fault stroke:#ef4444,stroke-width:2px
    class Start,Branch hw
    class Run,Trap idx
    class Done ok
    class Err,Sig fault
{{< /mermaid >}}

---

## 二、 变量、引号展开规则、数组与位置参数

### 1. 赋值语法与引号展开矩阵

Bash 赋值时**等号两边不能有空格**：

```bash
PORT=9008                     # 正确
# PORT = 9008                 # 错误：Bash 会把 PORT 当成命令名，把 "=" 和 "9008" 当成参数

NAME="web_api"
printf 'file: %s\n' "${NAME}_access.log"  # 后紧跟字母/数字/下划线时，用 ${} 划清变量边界
```

新手写 Shell 最容易出事的地方在于**漏加双引号**。变量不加双引号时，Bash 在展开变量值后还会追加两步动作：**词拆分**（Word Splitting，按 `$IFS` 空白切分参数）和**路径通配**（Globbing，把 `*`、`?` 展开成当前目录匹配的文件名）。

<figure class="not-prose my-6">
<svg class="w-full h-auto" viewBox="0 0 820 388" role="img" aria-label="Bash 无引号、双引号与单引号在变量展开、命令替换、词拆分与通配符展开四个维度的行为对照图" xmlns="http://www.w3.org/2000/svg">
  <style>
    .sh1 { font-family: ui-sans-serif, system-ui, -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, "Noto Sans SC", sans-serif; }
    .sh1 .t-title { font-size: 15px; font-weight: 700; fill: rgb(var(--color-neutral-800)); }
    .sh1 .t-head  { font-size: 13.5px; font-weight: 700; fill: rgb(var(--color-neutral-800)); }
    .sh1 .t-lbl   { font-size: 12.5px; font-weight: 600; fill: rgb(var(--color-neutral-800)); }
    .sh1 .t-sub   { font-size: 12px; fill: rgb(var(--color-neutral-500)); }
    .sh1 .t-code  { font-size: 12px; font-weight: 600; font-family: ui-monospace, SFMono-Regular, Menlo, Consolas, "Noto Sans SC", sans-serif; fill: rgb(var(--color-neutral-800)); }
    .sh1 .t-b     { font-size: 12.5px; font-weight: 600; fill: #2563eb; }
    .sh1 .t-g     { font-size: 12.5px; font-weight: 600; fill: #059669; }
    .sh1 .t-v     { font-size: 12.5px; font-weight: 600; fill: #7c3aed; }
    .sh1 .t-r     { font-size: 12.5px; font-weight: 600; fill: #dc2626; }
    .sh1 .t-a     { font-size: 12.5px; font-weight: 600; fill: #d97706; }
    .sh1 .c-panel  { fill: rgba(var(--color-neutral-200), 0.25); stroke: rgb(var(--color-neutral-300)); stroke-width: 1.2; }
    .sh1 .c-blue   { fill: rgba(59, 130, 246, 0.14); stroke: #2563eb; stroke-width: 1.5; }
    .sh1 .c-green  { fill: rgba(16, 185, 129, 0.14); stroke: #059669; stroke-width: 1.5; }
    .sh1 .c-violet { fill: rgba(139, 92, 246, 0.14); stroke: #7c3aed; stroke-width: 1.5; }
    .sh1 .c-red    { fill: rgba(239, 68, 68, 0.13);  stroke: #dc2626; stroke-width: 1.5; }
    .sh1 .c-amber  { fill: rgba(245, 158, 11, 0.16); stroke: #d97706; stroke-width: 1.5; }
    .sh1 .c-idle   { fill: rgba(var(--color-neutral-300), 0.35); stroke: rgb(var(--color-neutral-400)); stroke-width: 1.2; stroke-dasharray: 4 3; }
    .sh1 .c-idx    { fill: rgba(var(--color-neutral-200), 0.72); stroke: rgb(var(--color-neutral-400)); stroke-width: 1.2; }
    .sh1 .line-div { stroke: rgb(var(--color-neutral-300)); stroke-width: 1.2; fill: none; }
    html.dark .sh1 .t-title { fill: rgb(var(--color-neutral-100)); }
    html.dark .sh1 .t-head  { fill: rgb(var(--color-neutral-100)); }
    html.dark .sh1 .t-lbl   { fill: rgb(var(--color-neutral-100)); }
    html.dark .sh1 .t-sub   { fill: rgb(var(--color-neutral-400)); }
    html.dark .sh1 .t-code  { fill: rgb(var(--color-neutral-100)); }
    html.dark .sh1 .t-b     { fill: #60a5fa; }
    html.dark .sh1 .t-g     { fill: #34d399; }
    html.dark .sh1 .t-v     { fill: #a78bfa; }
    html.dark .sh1 .t-r     { fill: #f87171; }
    html.dark .sh1 .t-a     { fill: #fbbf24; }
    html.dark .sh1 .c-panel  { fill: rgba(var(--color-neutral-800), 0.35); stroke: rgb(var(--color-neutral-700)); }
    html.dark .sh1 .c-blue   { fill: rgba(59, 130, 246, 0.22); stroke: #60a5fa; }
    html.dark .sh1 .c-green  { fill: rgba(16, 185, 129, 0.22); stroke: #34d399; }
    html.dark .sh1 .c-violet { fill: rgba(139, 92, 246, 0.24); stroke: #a78bfa; }
    html.dark .sh1 .c-red    { fill: rgba(239, 68, 68, 0.22);  stroke: #f87171; }
    html.dark .sh1 .c-amber  { fill: rgba(245, 158, 11, 0.22); stroke: #fbbf24; }
    html.dark .sh1 .c-idle   { fill: rgba(var(--color-neutral-700), 0.35); stroke: rgb(var(--color-neutral-600)); }
    html.dark .sh1 .c-idx    { fill: rgba(var(--color-neutral-700), 0.7); stroke: rgb(var(--color-neutral-500)); }
    html.dark .sh1 .line-div { stroke: rgb(var(--color-neutral-700)); }
  </style>
  <g class="sh1">
    <text x="410" y="24" text-anchor="middle" class="t-title">Bash 引号与展开规则对照：为什么变量默认都要加双引号</text>
    <rect x="16" y="38" width="788" height="36" rx="8" class="c-idx"/>
    <text x="410" y="61" text-anchor="middle" class="t-code">前提：name="my app"   当前目录含 a.txt、b.txt   参数表达式：$name 与 *.txt</text>
    <rect x="16" y="86" width="788" height="230" rx="10" class="c-panel"/>
    <text x="99" y="110" text-anchor="middle" class="t-head">写法与定位</text>
    <text x="232" y="110" text-anchor="middle" class="t-head">变量展开</text>
    <text x="344" y="110" text-anchor="middle" class="t-head">命令替换</text>
    <text x="470" y="110" text-anchor="middle" class="t-head">词拆分 / 通配</text>
    <text x="669" y="110" text-anchor="middle" class="t-head">传给命令的实际参数（argv）</text>
    <line x1="26" y1="122" x2="794" y2="122" class="line-div"/>
    <rect x="26" y="132" width="146" height="52" rx="8" class="c-red"/>
    <text x="99" y="153" text-anchor="middle" class="t-code">$name *.txt</text>
    <text x="99" y="173" text-anchor="middle" class="t-r">无引号（高危）</text>
    <rect x="180" y="132" width="104" height="52" rx="8" class="c-blue"/>
    <text x="232" y="162" text-anchor="middle" class="t-b">展开</text>
    <rect x="292" y="132" width="104" height="52" rx="8" class="c-blue"/>
    <text x="344" y="162" text-anchor="middle" class="t-b">执行</text>
    <rect x="404" y="132" width="132" height="52" rx="8" class="c-red"/>
    <text x="470" y="153" text-anchor="middle" class="t-r">触发拆分</text>
    <text x="470" y="173" text-anchor="middle" class="t-sub">且展开通配符 *</text>
    <rect x="544" y="132" width="250" height="52" rx="8" class="c-red"/>
    <text x="669" y="153" text-anchor="middle" class="t-code">[my] [app] [a.txt] [b.txt]</text>
    <text x="669" y="173" text-anchor="middle" class="t-sub">1 个含空格变量被拆成了 2 个参数</text>
    <rect x="26" y="192" width="146" height="52" rx="8" class="c-green"/>
    <text x="99" y="213" text-anchor="middle" class="t-code">"$name" "*.txt"</text>
    <text x="99" y="233" text-anchor="middle" class="t-g">双引号（首选）</text>
    <rect x="180" y="192" width="104" height="52" rx="8" class="c-green"/>
    <text x="232" y="222" text-anchor="middle" class="t-g">展开</text>
    <rect x="292" y="192" width="104" height="52" rx="8" class="c-green"/>
    <text x="344" y="222" text-anchor="middle" class="t-g">执行</text>
    <rect x="404" y="192" width="132" height="52" rx="8" class="c-green"/>
    <text x="470" y="213" text-anchor="middle" class="t-g">关闭</text>
    <text x="470" y="233" text-anchor="middle" class="t-sub">保留完整边界</text>
    <rect x="544" y="192" width="250" height="52" rx="8" class="c-green"/>
    <text x="669" y="213" text-anchor="middle" class="t-code">[my app]  [*.txt]</text>
    <text x="669" y="233" text-anchor="middle" class="t-sub">空格完整保留，通配符不误展开</text>
    <rect x="26" y="252" width="146" height="52" rx="8" class="c-violet"/>
    <text x="99" y="273" text-anchor="middle" class="t-code">'$name *.txt'</text>
    <text x="99" y="293" text-anchor="middle" class="t-v">单引号（字面量）</text>
    <rect x="180" y="252" width="104" height="52" rx="8" class="c-idle"/>
    <text x="232" y="282" text-anchor="middle" class="t-sub">不展开</text>
    <rect x="292" y="252" width="104" height="52" rx="8" class="c-idle"/>
    <text x="344" y="282" text-anchor="middle" class="t-sub">不执行</text>
    <rect x="404" y="252" width="132" height="52" rx="8" class="c-idle"/>
    <text x="470" y="282" text-anchor="middle" class="t-sub">关闭（纯文本）</text>
    <rect x="544" y="252" width="250" height="52" rx="8" class="c-violet"/>
    <text x="669" y="273" text-anchor="middle" class="t-code">[$name *.txt]</text>
    <text x="669" y="293" text-anchor="middle" class="t-sub">常用于正则、awk、sed、trap 表达式</text>
    <rect x="16" y="328" width="788" height="48" rx="8" class="c-amber"/>
    <text x="410" y="348" text-anchor="middle" class="t-a">默认原则：引用变量和命令替换一律加双引号 "$var" / "$(cmd)"，纯字面量用单引号 '...'</text>
    <text x="410" y="367" text-anchor="middle" class="t-sub">需要动态拼接多段命令参数时，不要用无引号字符串变量，改用 Bash 数组 args=(...) 配合 "${args[@]}"</text>
  </g>
</svg>
</figure>

### 2. 内置特殊变量与高频参数展开

| 写法 | 含义 | 常见用法 |
| :-- | :-- | :-- |
| `$0` | 脚本路径或当前 Shell 名 | 打印帮助信息：`usage: $0 <port>` |
| `$1`, `$2`, ..., `${10}` | 第 1、2、10 个位置参数（两位数必须带花括号） | 读取命令行传入参数 |
| **`"$@"`** vs `"$*"` | `"$@"` 逐个保留参数边界；`"$*"` 把全部参数拼成 1 个字符串 | 透传参数给子命令时**永远写 `"$@"`** |
| `$#` | 传入的位置参数总数 | `if [[ $# -lt 1 ]]; then ...` |
| `$?` | 上一条前台命令的退出码（`0` 成功，非 `0` 失败） | 等价于 Fish 的 `$status` |
| `$!` | 最近一个放入后台（`&`）运行的进程 PID | 启动服务后立刻存下 `SERVER_PID=$!` |
| `$$` | 当前主 Shell 进程 PID（注意在子 Shell 内仍返回父 Shell PID） | 临时命名需唯一性时优先用 `mktemp` 而非 `$$` |

Bash 自带的**参数展开**（Parameter Expansion）可以省掉大量 `basename`、`dirname`、`sed` 子进程调用：

| 参数展开写法 | 语义 | 示例（假设 `path="/var/log/nginx/access.log.gz"`） |
| :-- | :-- | :-- |
| `${var:-default}` | `var` 未定义**或为空**时取 `default` | `PORT="${1:-9008}"` |
| `${var-default}` | 仅当 `var` **未定义**时取 `default`（空串保留为空） | 区分“没传”与“显式传空串” |
| `${var:?err_msg}` | `var` 未定义或为空时打印 `err_msg` 到 stderr 并退出 | `TOKEN="${API_TOKEN:?missing API_TOKEN}"` |
| `${#var}` | 字符串长度（数组 `${#arr[@]}` 为元素个数） | `${#path}` → `28` |
| `${path##*/}` | 贪婪删掉最左侧到最后一个 `/`（等价 `basename`） | `access.log.gz` |
| `${path%/*}` | 非贪婪删掉最右侧 `/` 及之后（近似 `dirname`；不含 `/` 时原样返回，根下 `/a` 返回空串） | `/var/log/nginx` |
| `${path%.*}` / `${path%%.*}` | 去掉最后一个后缀 / 去掉全部后缀 | `/var/log/nginx/access.log` / `/var/log/nginx/access` |
| `${str//old/new}` | 替换所有匹配子串（单斜杠 `/` 只替换首次） | 轻量字符串替换 |

### 3. 命令替换 `$(...)` 与数组安全拼参

要把一条命令的标准输出存进变量，用 **`$(命令)`**（不要用旧式反引号 `` `...` ``，反引号在嵌套和反斜杠转义时极难维护）。命令替换会自动剥离输出末尾的换行符：

```bash
now=$(date +%H:%M:%S)
body=$(curl -fsS "http://127.0.0.1:${PORT}/health")
```

如果需要动态拼接多个命令行选项（尤其是包含空格的 Header、路径或带引号的值），**不要把选项塞进普通字符串变量再裸展开**——Bash 不会把字符串里的引号重新当成语法引号，空格会被直接劈碎。正确做法是使用 **Bash 数组 + `"${arr[@]}"`**：

```bash
#!/usr/bin/env bash
set -euo pipefail

curl_args=(
    -fsS
    --max-time 5
    -H "X-Trace-Id: demo 01"
    -H "Accept: application/json"
)

# 验证每个数组元素都按原始边界传递给命令，空格不被拆散
printf '[%s]\n' "${curl_args[@]}"
# 实际调用时直接展开：curl "${curl_args[@]}" "http://127.0.0.1:8080/health"
```

```text
[-fsS]
[--max-time]
[5]
[-H]
[X-Trace-Id: demo 01]
[-H]
[Accept: application/json]
```

---

## 三、 条件判断、短路逻辑与 `case` 选项解析

### 1. `if` 接的是命令，以及 `[[ ]]` vs `[ ]` vs `(( ))`

Bash 的 `if` 后面跟的是**任意命令**——只要命令退出码为 `0` 就进 `then` 分支，非 `0` 就走 `elif` / `else`，以 `fi` 结尾。写完判断后，完全可以直接把命令放进 `if` 里，不必多此一举先接 `$?`：

```bash
# 直接判断 grep 退出码，无需先跑再查 $?
if grep -q "ERROR" app.log; then
    printf 'found errors in app.log\n' >&2
fi
```

做文件、字符串或数值条件测试时，Bash 提供了 `[[ ... ]]` 关键字（两侧必须留空格）。相比老式 POSIX 命令 `[ ... ]`（即 `test`），`[[ ... ]]` 内不会做词拆分和路径通配，原生支持 `&&`、`||`、`=~` 正则匹配，出错概率低得多。

| 类别 | 常用操作符（`[[ ... ]]` 内） | 含义 |
| :-- | :-- | :-- |
| **文件** | `-e` / `-f` / `-d` / `-x` / `-s` | 存在 / 普通文件 / 目录 / 可执行 / 存在且非空 |
| **字符串** | `==` / `!=` / `-z` / `-n` | 相等 / 不等 / 长度为 0 / 非空 |
| **整数** | `-eq` / `-ne` / `-lt` / `-le` / `-gt` / `-ge` | 等于 / 不等 / 小于 / 小于等于 / 大于 / 大于等于 |
| **正则与逻辑** | `=~` / `&&` / `\|\|` / `!` | 正则匹配（右侧不加引号） / 与 / 或 / 非 |

> [!WARNING]
> **两个高频判断误区：`<` `>` 比较数字与 `==` 右侧引号**
> 1. **不要用 `<` `>` 在 `[ ]` 或 `[[ ]]` 里比较数字**：在老式 `[ "$a" < "$b" ]` 中，裸写的 `<` `>` 会被 Shell 解析成**文件重定向**（甚至在当前目录悄悄建出空文件）；而在 `[[ "10" < "2" ]]` 中，`<` `>` 默认**按当前区域设置（`LC_COLLATE`）字典序比较字符串**（仅在 `LC_ALL=C` 下为纯 ASCII 序）[^2]，结果 `"10" < "2"` 竟然为真！比较整数要么在 `[[ ]]` 内用 `-lt` / `-gt`，要么直接用算术上下文 **`(( a < b ))`**。
> 2. **`[[ "$val" == $pat ]]` 右侧不加引号会触发通配符匹配**：想按通配符前缀匹配（如 `[[ "$file" == *.log ]]`）时右侧不加引号；想做**精确字面量比较**时，右侧变量务必加双引号 `[[ "$val" == "$expected" ]]`。

```bash
# 本机实测验证 [[ "10" < "2" ]] 的字符串比较陷阱
[[ "10" < "2" ]] && echo "string: 10 < 2 is TRUE"
[[ 10 -lt 2 ]]   || echo "int -lt: 10 < 2 is FALSE"
(( 10 < 2 ))     || echo "arith: 10 < 2 is FALSE"
```

```text
string: 10 < 2 is TRUE
int -lt: 10 < 2 is FALSE
arith: 10 < 2 is FALSE
```

### 2. 短路连接 `&&` / `||` 的边界

```bash
cmake --build build && ./build/app   # 前一条返回 0 才执行后一条
kill "$PID" 2>/dev/null || true      # 前一条失败才执行后一条（|| true 安全忽略失败）
```

不要把 `A && B || C` 当成 `if A; then B; else C; fi` 的简写：如果 `A` 成功了，但 `B` 执行失败返回非 `0`，`|| C` **同样会被触发**。真正需要二选一分支时，老老实实写 `if ...; then ...; else ...; fi`。

### 3. 命令行参数解析：`while` + `case` 骨架

当脚本需要接收 `--port`、`-v` 等长短选项时，`while [[ $# -gt 0 ]]` 配合 `case` 与 `shift` 是最清晰且兼容长选项的写法（内置 `getopts` 仅支持单字符短选项）：

```bash
#!/usr/bin/env bash
set -euo pipefail

PORT=8080
VERBOSE=0
TARGET=""

while [[ $# -gt 0 ]]; do
    case "$1" in
        -p|--port)
            PORT="${2:?missing value for $1}"
            shift 2
            ;;
        -v|--verbose)
            VERBOSE=1
            shift
            ;;
        --) # 约定：双横线之后全部作为普通位置参数，不再按选项解析
            shift
            break
            ;;
        -*)
            printf 'unknown option: %s\n' "$1" >&2
            exit 2
            ;;
        *)
            TARGET="$1"
            shift
            ;;
    esac
done

printf 'PORT=%s VERBOSE=%s TARGET=%s REST=%s\n' "$PORT" "$VERBOSE" "$TARGET" "$*"
```

实机运行 `./args_demo.sh --port 9008 -v /health -- --extra`：

```text
PORT=9008 VERBOSE=1 TARGET=/health REST=--extra
```

---

## 四、 I/O 重定向、Here-Doc 与管道子 Shell 陷阱

### 1. 标准流 FD `0`/`1`/`2` 与重定向求值顺序

Linux 进程启动时默认打开三个文件描述符：`0`（`stdin`）、`1`（`stdout`）、`2`（`stderr`）。Shell 的重定向语法底层就是在 `fork()` 之后、`execve()` 之前对子进程调用 `open()` 和 `dup2()`。关于 `dup2` / `fcntl` 与内核 `files_struct` 的关系，可对照专栏前一篇：

{{< article link="/posts/linux-fcntl/" showSummary=true >}}

| 写法 | 作用 | 说明 |
| :-- | :-- | :-- |
| `cmd > out.log` | 覆盖写入 `out.log`（等价 `1> out.log`） | 只重定向 stdout，stderr 仍打到终端 |
| `cmd >> out.log` | 追加写入 `out.log` | 适合持续追加日志 |
| `printf 'err\n' >&2` | 把消息写到 `stderr`（`fd=2`） | 脚本报错与诊断日志一律走 stderr，避免污染 stdout |
| `cmd 2>/dev/null` | 丢弃 `stderr` | 静默可预期的报错输出 |
| `cmd > run.log 2>&1` | 把 `stdout` 和 `stderr` 合并写进 `run.log` | POSIX 通用写法；**顺序必须先 `> run.log` 后 `2>&1`** |
| `cmd &> run.log` | 同上（追加写为 `&>> run.log`） | Bash 简写，不易写反，但不兼容 POSIX `/bin/sh` |

很多人记不住 `> run.log 2>&1` 为什么不能写成 `2>&1 > run.log`。记住一条规则就够了：**Shell 严格按从左到右的顺序执行每一次 `dup2()` 覆盖**。

<figure class="not-prose my-6">
<svg class="w-full h-auto" viewBox="0 0 820 426" role="img" aria-label="Bash 重定向从左到右执行 dup2 时 &gt; run.log 2&gt;&amp;1 与 2&gt;&amp;1 &gt; run.log 的文件描述符指向变化对比图" xmlns="http://www.w3.org/2000/svg">
  <style>
    .sh2 { font-family: ui-sans-serif, system-ui, -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, "Noto Sans SC", sans-serif; }
    .sh2 .t-title { font-size: 15px; font-weight: 700; fill: rgb(var(--color-neutral-800)); }
    .sh2 .t-head  { font-size: 13.5px; font-weight: 700; fill: rgb(var(--color-neutral-800)); }
    .sh2 .t-lbl   { font-size: 12.5px; font-weight: 600; fill: rgb(var(--color-neutral-800)); }
    .sh2 .t-sub   { font-size: 12px; fill: rgb(var(--color-neutral-500)); }
    .sh2 .t-code  { font-size: 12px; font-weight: 600; font-family: ui-monospace, SFMono-Regular, Menlo, Consolas, "Noto Sans SC", sans-serif; fill: rgb(var(--color-neutral-800)); }
    .sh2 .t-b     { font-size: 12px; font-weight: 600; fill: #2563eb; }
    .sh2 .t-g     { font-size: 12px; font-weight: 600; fill: #059669; }
    .sh2 .t-r     { font-size: 12px; font-weight: 600; fill: #dc2626; }
    .sh2 .t-a     { font-size: 12px; font-weight: 600; fill: #d97706; }
    .sh2 .c-panel  { fill: rgba(var(--color-neutral-200), 0.25); stroke: rgb(var(--color-neutral-300)); stroke-width: 1.2; }
    .sh2 .c-blue   { fill: rgba(59, 130, 246, 0.14); stroke: #2563eb; stroke-width: 1.5; }
    .sh2 .c-green  { fill: rgba(16, 185, 129, 0.14); stroke: #059669; stroke-width: 1.5; }
    .sh2 .c-violet { fill: rgba(139, 92, 246, 0.14); stroke: #7c3aed; stroke-width: 1.5; }
    .sh2 .c-red    { fill: rgba(239, 68, 68, 0.13);  stroke: #dc2626; stroke-width: 1.5; }
    .sh2 .c-amber  { fill: rgba(245, 158, 11, 0.16); stroke: #d97706; stroke-width: 1.5; }
    .sh2 .c-idx    { fill: rgba(var(--color-neutral-200), 0.72); stroke: rgb(var(--color-neutral-400)); stroke-width: 1.2; }
    .sh2 .line-b   { stroke: #2563eb; stroke-width: 1.8; fill: none; }
    .sh2 .line-g   { stroke: #059669; stroke-width: 1.8; fill: none; }
    .sh2 .line-r   { stroke: #dc2626; stroke-width: 1.8; fill: none; }
    .sh2 .line-a   { stroke: #d97706; stroke-width: 1.8; fill: none; }
    html.dark .sh2 .t-title { fill: rgb(var(--color-neutral-100)); }
    html.dark .sh2 .t-head  { fill: rgb(var(--color-neutral-100)); }
    html.dark .sh2 .t-lbl   { fill: rgb(var(--color-neutral-100)); }
    html.dark .sh2 .t-sub   { fill: rgb(var(--color-neutral-400)); }
    html.dark .sh2 .t-code  { fill: rgb(var(--color-neutral-100)); }
    html.dark .sh2 .t-b     { fill: #60a5fa; }
    html.dark .sh2 .t-g     { fill: #34d399; }
    html.dark .sh2 .t-r     { fill: #f87171; }
    html.dark .sh2 .t-a     { fill: #fbbf24; }
    html.dark .sh2 .c-panel  { fill: rgba(var(--color-neutral-800), 0.35); stroke: rgb(var(--color-neutral-700)); }
    html.dark .sh2 .c-blue   { fill: rgba(59, 130, 246, 0.22); stroke: #60a5fa; }
    html.dark .sh2 .c-green  { fill: rgba(16, 185, 129, 0.22); stroke: #34d399; }
    html.dark .sh2 .c-violet { fill: rgba(139, 92, 246, 0.24); stroke: #a78bfa; }
    html.dark .sh2 .c-red    { fill: rgba(239, 68, 68, 0.22);  stroke: #f87171; }
    html.dark .sh2 .c-amber  { fill: rgba(245, 158, 11, 0.22); stroke: #fbbf24; }
    html.dark .sh2 .c-idx    { fill: rgba(var(--color-neutral-700), 0.7); stroke: rgb(var(--color-neutral-500)); }
    html.dark .sh2 .line-b   { stroke: #60a5fa; }
    html.dark .sh2 .line-g   { stroke: #34d399; }
    html.dark .sh2 .line-r   { stroke: #f87171; }
    html.dark .sh2 .line-a   { stroke: #fbbf24; }
  </style>
  <defs>
    <marker id="sh2-arr-b" viewBox="0 0 10 10" refX="8" refY="5" markerWidth="6" markerHeight="6" orient="auto"><path d="M1,1 L9,5 L1,9 z" fill="#3b82f6"/></marker>
    <marker id="sh2-arr-g" viewBox="0 0 10 10" refX="8" refY="5" markerWidth="6" markerHeight="6" orient="auto"><path d="M1,1 L9,5 L1,9 z" fill="#10b981"/></marker>
    <marker id="sh2-arr-r" viewBox="0 0 10 10" refX="8" refY="5" markerWidth="6" markerHeight="6" orient="auto"><path d="M1,1 L9,5 L1,9 z" fill="#ef4444"/></marker>
    <marker id="sh2-arr-a" viewBox="0 0 10 10" refX="8" refY="5" markerWidth="6" markerHeight="6" orient="auto"><path d="M1,1 L9,5 L1,9 z" fill="#f59e0b"/></marker>
  </defs>
  <g class="sh2">
    <text x="410" y="24" text-anchor="middle" class="t-title">Bash 重定向从左到右求值（dup2）：为什么 &gt; run.log 2&gt;&amp;1 顺序不能写反</text>
    <rect x="16" y="40" width="788" height="158" rx="10" class="c-panel"/>
    <text x="30" y="63" class="t-head">正确写法：./app &gt; run.log 2&gt;&amp;1</text>
    <text x="790" y="63" text-anchor="end" class="t-g">结果：stdout 与 stderr 合并写入 run.log</text>
    <rect x="28" y="76" width="192" height="108" rx="8" class="c-idx"/>
    <text x="124" y="96" text-anchor="middle" class="t-lbl">初始 FD 表</text>
    <rect x="38" y="106" width="172" height="30" rx="6" class="c-blue"/>
    <text x="124" y="125" text-anchor="middle" class="t-code">1: stdout → /dev/tty</text>
    <rect x="38" y="142" width="172" height="30" rx="6" class="c-violet"/>
    <text x="124" y="161" text-anchor="middle" class="t-code">2: stderr → /dev/tty</text>
    <line x1="222" y1="130" x2="310" y2="130" class="line-b" marker-end="url(#sh2-arr-b)"/>
    <text x="267" y="116" text-anchor="middle" class="t-b">① &gt; run.log</text>
    <text x="267" y="148" text-anchor="middle" class="t-sub">dup2(log, 1)</text>
    <rect x="314" y="76" width="192" height="108" rx="8" class="c-blue"/>
    <text x="410" y="96" text-anchor="middle" class="t-lbl">第 1 步后</text>
    <rect x="324" y="106" width="172" height="30" rx="6" class="c-green"/>
    <text x="410" y="125" text-anchor="middle" class="t-code">1: stdout → run.log</text>
    <rect x="324" y="142" width="172" height="30" rx="6" class="c-violet"/>
    <text x="410" y="161" text-anchor="middle" class="t-code">2: stderr → /dev/tty</text>
    <line x1="508" y1="130" x2="596" y2="130" class="line-g" marker-end="url(#sh2-arr-g)"/>
    <text x="553" y="116" text-anchor="middle" class="t-g">② 2&gt;&amp;1</text>
    <text x="553" y="148" text-anchor="middle" class="t-sub">dup2(1, 2)</text>
    <rect x="600" y="76" width="192" height="108" rx="8" class="c-green"/>
    <text x="696" y="96" text-anchor="middle" class="t-g">最终生效（合并）</text>
    <rect x="610" y="106" width="172" height="30" rx="6" class="c-green"/>
    <text x="696" y="125" text-anchor="middle" class="t-code">1: stdout → run.log</text>
    <rect x="610" y="142" width="172" height="30" rx="6" class="c-green"/>
    <text x="696" y="161" text-anchor="middle" class="t-code">2: stderr → run.log</text>
    <rect x="16" y="210" width="788" height="158" rx="10" class="c-panel"/>
    <text x="30" y="233" class="t-head">写反顺序：./app 2&gt;&amp;1 &gt; run.log</text>
    <text x="790" y="233" text-anchor="end" class="t-r">结果：仅 stdout 进文件，stderr 仍留在终端</text>
    <rect x="28" y="246" width="192" height="108" rx="8" class="c-idx"/>
    <text x="124" y="266" text-anchor="middle" class="t-lbl">初始 FD 表</text>
    <rect x="38" y="276" width="172" height="30" rx="6" class="c-blue"/>
    <text x="124" y="295" text-anchor="middle" class="t-code">1: stdout → /dev/tty</text>
    <rect x="38" y="312" width="172" height="30" rx="6" class="c-violet"/>
    <text x="124" y="331" text-anchor="middle" class="t-code">2: stderr → /dev/tty</text>
    <line x1="222" y1="300" x2="310" y2="300" class="line-a" marker-end="url(#sh2-arr-a)"/>
    <text x="267" y="286" text-anchor="middle" class="t-a">① 2&gt;&amp;1</text>
    <text x="267" y="318" text-anchor="middle" class="t-sub">dup2(1, 2)</text>
    <rect x="314" y="246" width="192" height="108" rx="8" class="c-amber"/>
    <text x="410" y="266" text-anchor="middle" class="t-lbl">第 1 步后（1 还是 tty）</text>
    <rect x="324" y="276" width="172" height="30" rx="6" class="c-blue"/>
    <text x="410" y="295" text-anchor="middle" class="t-code">1: stdout → /dev/tty</text>
    <rect x="324" y="312" width="172" height="30" rx="6" class="c-amber"/>
    <text x="410" y="331" text-anchor="middle" class="t-code">2: stderr → /dev/tty</text>
    <line x1="508" y1="300" x2="596" y2="300" class="line-r" marker-end="url(#sh2-arr-r)"/>
    <text x="553" y="286" text-anchor="middle" class="t-r">② &gt; run.log</text>
    <text x="553" y="318" text-anchor="middle" class="t-sub">dup2(log, 1)</text>
    <rect x="600" y="246" width="192" height="108" rx="8" class="c-red"/>
    <text x="696" y="266" text-anchor="middle" class="t-r">最终生效（分离）</text>
    <rect x="610" y="276" width="172" height="30" rx="6" class="c-green"/>
    <text x="696" y="295" text-anchor="middle" class="t-code">1: stdout → run.log</text>
    <rect x="610" y="312" width="172" height="30" rx="6" class="c-red"/>
    <text x="696" y="331" text-anchor="middle" class="t-code">2: stderr → /dev/tty</text>
    <rect x="16" y="380" width="788" height="34" rx="8" class="c-idx"/>
    <text x="410" y="401" text-anchor="middle" class="t-sub">巧用顺序：cmd 2&gt;&amp;1 &gt;/dev/null | grep "ERR" 可丢弃 stdout、只把 stderr 送入下游管道</text>
  </g>
</svg>
</figure>

### 2. Here-Doc（`<<'EOF'`）与 Here-String（`<<<`）

在脚本里生成多行配置文件、SQL 或 JSON 模板时，用 Here-Doc 比反复拼 `echo` 清爽得多。关键在于**结束标记加不加单引号**：

{{< tabs >}}
{{< tab label="禁展开：<<'EOF'（生成原样模板首选）" >}}
```bash
# 结束标记加单引号 'EOF'：内部所有 $VAR 和 $(...) 都按纯字面量写入
cat <<'EOF' > nginx_snippet.conf
location /api/ {
    proxy_set_header Host $host;
    proxy_set_header X-Real-IP $remote_addr;
}
EOF
```
{{< /tab >}}
{{< tab label="允许展开：<<EOF 与 Here-String <<<" >}}
```bash
# 结束标记不加引号：内部变量与命令替换会正常展开
PORT=9008
cat <<EOF > service.env
LISTEN_PORT=${PORT}
GENERATED_AT=$(date +%F)
EOF

# 单行字符串直接喂给命令 stdin，省去 echo "$line" | ... 的额外管道子进程
read -r host port <<< "127.0.0.1 9008"
```
{{< /tab >}}
{{< /tabs >}}

### 3. 管道与子 Shell 变量丢失陷阱

在 Bash 默认配置下，**管道 `|` 连接的每一段都运行在独立的子 Shell（`fork` 出的子进程）里**。子进程里修改的变量无法回传给父 Shell，因此下面这段看起来再正常不过的统计代码，跑出来的 `count` 会是 `0`：

```bash
# 错误：while 循环跑在管道右侧的子 Shell 里，退出后 count 改动全部丢弃
count=0
seq 3 | while IFS= read -r n; do
    ((++count))
done
echo "pipe count=$count"

# 正确：用重定向 < file 或进程替换 < <(cmd)，让 while 留在当前 Shell 执行
count=0
while IFS= read -r n; do
    ((++count))
done < <(seq 3)
echo "procsub count=$count"
```

```text
pipe count=0
procsub count=3
```

管道底层依赖内核匿名管道缓冲区的机制，可结合专栏第二篇查阅：

{{< article link="/posts/linux-ipc/" showSummary=true >}}

---

## 五、 循环、函数与 `trap` 清理钩子

### 1. 遍历与安全逐行读文件

日常循环最常用的三种写法：

```bash
# 1. 遍历列表或数组
for port in 8080 8081 8082; do
    printf 'checking port %s\n' "$port"
done

# 2. C 风格计数循环（(( )) 内可直接写算术比较和自增）
for ((i = 1; i <= 3; i++)); do
    printf 'attempt %d\n' "$i"
done

# 3. 遍历目录通配符：先开 nullglob，防止目录里没有 .log 文件时字面量 "*.log" 被传进去
shopt -s nullglob
for f in /var/log/app/*.log; do
    printf 'found: %s\n' "$f"
done
```

按行读取文件或日志时，**不要写 `for line in $(cat file)`**（空格会被拆行、通配符会被误展开、整文件会一次塞进内存）。标准且安全的逐行读取写法如下：

```bash
#!/usr/bin/env bash
set -euo pipefail

tmp=$(mktemp)
trap 'rm -f "$tmp"' EXIT

# 构造包含前导空格、反斜杠，且末尾无换行符的边界测试文件
printf '  leading space\npath\\to\\file\nlast line without newline' > "$tmp"

# IFS= 保留行首尾空白；-r 禁止反斜杠转义；|| [[ -n "$line" ]] 兜底最后一行无换行符
while IFS= read -r line || [[ -n "$line" ]]; do
    printf '[%s]\n' "$line"
done < "$tmp"
```

```text
[  leading space]
[path\to\file]
[last line without newline]
```

### 2. 函数规范：作用域与返回值边界

Bash 函数的传参与脚本一致，内部通过 `$1`、`$2`、`"$@"` 接收，调用时直接写函数名加空格传参（不加括号）：

```bash
check_health() {
    local url="${1:?missing url}"
    local code
    code=$(curl -sS -o /dev/null -w '%{http_code}' "$url")
    printf '%s\n' "$code"
}

status=$(check_health "http://127.0.0.1:8080/health")
```

写函数时记住三条边界：

1. **变量默认全局**：函数里不加 `local` 声明的变量会直接污染全局命名空间，尤其在嵌套循环里误用同名 `i` 时极难排查；同时遵守前文规则，带命令替换的局部变量写成 `local code; code=$(...)`。
2. **`return` 只能返回 `0..255` 的整数退出码**：它对应的是成功/失败状态，不能用来返回字符串或大整数（比如 `return 256` 会截断成 `0`）。
3. **返回数据走 `stdout`，日志走 `stderr`**：函数通过 `printf '%s\n' "$result"` 把值输出到标准输出，调用方用 `val=$(func)` 捕获。因此函数内部的提示和调试日志必须加 `>&2`，否则会混进返回值里。

### 3. `trap` 清理钩子（Bash 版的 RAII）与本地冒烟测试片段

脚本启动了临时后台进程或用 `mktemp -d` 建了临时目录时，可以把它类比成 C++ 的 RAII 析构函数：在资源创建前就先用 `trap cleanup EXIT` 注册退出清理回调。不管脚本是正常跑完、触发 `set -e` 报错中止，还是在终端被 `Ctrl+C`（`SIGINT`）/ `SIGTERM` 中断，Bash 退出前都会执行 `cleanup`（写 `trap - EXIT` 可显式取消钩子；注意若编写 POSIX `/bin/sh` 脚本，不同实现对信号触发 `EXIT` 的行为不一，通常需显式同时注册 `trap cleanup EXIT INT TERM`）。

写 `trap` 有三个实用规范：
- **优先封装成 `cleanup()` 函数再写 `trap cleanup EXIT`**，避免在 `trap '...'` 字符串里处理多层引号嵌套；
- **如果必须内联命令，务必用单引号 `trap 'rm -f "$tmp"' EXIT`**——双引号会在注册 `trap` 的瞬间提前展开变量（如果变量此时为空，退出时删的就不是预期目标）；
- **后台进程清理先发 `SIGTERM`（`kill "$PID"`）而非无脑 `kill -9`**，且用 `${SERVER_PID:-}` 兜底“进程还没启动就提前失败”时撞上 `set -u` 报错。

下面是一段串联了 `mktemp -d`、`trap cleanup EXIT`、后台启动临时 HTTP 服务和 `curl` 轮询探活的独立实测片段（已通过本机运行与 `shellcheck` 零告警验证）：

```bash
#!/usr/bin/env bash
set -euo pipefail

PORT="${1:-18080}"
WORKDIR=""
SERVER_PID=""

cleanup() {
    if [[ -n "${SERVER_PID:-}" ]]; then
        kill "$SERVER_PID" 2>/dev/null || true
        wait "$SERVER_PID" 2>/dev/null || true
    fi
    if [[ -n "${WORKDIR:-}" ]]; then
        rm -rf "$WORKDIR"
    fi
}
trap cleanup EXIT

WORKDIR=$(mktemp -d)

printf '{"status":"ok"}\n' > "${WORKDIR}/health.json"
python3 -m http.server "$PORT" --bind 127.0.0.1 --directory "$WORKDIR" >/dev/null 2>&1 &
SERVER_PID=$!

# 轮询等待本地端口就绪，最多等待约 2 秒
for ((i = 1; i <= 20; i++)); do
    if curl -fsS "http://127.0.0.1:${PORT}/health.json" >/dev/null 2>&1; then
        break
    fi
    sleep 0.1
done

body=$(curl -fsS "http://127.0.0.1:${PORT}/health.json")
printf '[ok] GET /health.json -> %s\n' "$body"
```

```text
[ok] GET /health.json -> {"status":"ok"}
```

关于 `curl -fsS` 静默报错、`--fail-with-body`、`-w` 耗时拆解与常见退出码的用法，见 Linux 命令专栏：

{{< article link="/posts/linux-cmd-curl/" showSummary=true >}}

---

## 六、 调试手段、`shellcheck` 实测与高频排坑备忘

### 1. 调试三板斧速查

| 命令 / 写法 | 作用 | 适用时机 |
| :-- | :-- | :-- |
| `bash -n script.sh` | 仅做语法检查，**不执行**脚本 | 改完复杂引号、`if/fi` 或循环后先快速排语法错 |
| `PS4='+${BASH_SOURCE}:${LINENO}: ' bash -x script.sh` | 逐行打印展开后的真实命令并带上文件名和行号 | 定位变量展开异常、分支走错或哪一行触发了 `set -e` |
| 在脚本局部加 `set -x` ... `set +x` | 只对怀疑出错的几行开启执行追踪 | 大脚本里不想被全量日志刷屏 |

### 2. 静态检查工具 `shellcheck` 实测对照

**`shellcheck`** 相当于 Bash 界的 `clang-tidy`（Fedora 可用 `sudo dnf install ShellCheck`，Debian/Ubuntu 用 `sudo apt install shellcheck`），能在运行前把漏引号、提前展开、吞退出码、POSIX 兼容问题提前揪出来。

把新脚本放进生产或 CI 之前，建议顺手过一遍这四步自检：

{{< steps >}}
{{< step number="1" title="静态语法检查 bash -n" >}}
运行 `bash -n deploy.sh` 快速排除漏 `fi`/`done`、未闭合引号等语法错误，不真正执行任何命令。
{{< /step >}}
{{< step number="2" title="静态规则扫描 shellcheck" >}}
运行 `shellcheck deploy.sh`（写 POSIX 脚本则加 `-s sh`），逐条消灭未加引号（`SC2086`）、`local` 吞错（`SC2155`）与 `trap` 提前展开（`SC2064`）。
{{< /step >}}
{{< step number="3" title="开启追踪做边界实测 bash -x" >}}
用带空格的文件名、空参数和不存在的路径跑一遍 `PS4='+${BASH_SOURCE}:${LINENO}: ' bash -x deploy.sh`，核对每条展开后的真实命令与退出码。
{{< /step >}}
{{< step number="4" title="确认 LF 换行与可执行权限" >}}
用 `file deploy.sh` 确认无 Windows CRLF 残留，最后 `chmod +x deploy.sh` 并验证 `./deploy.sh` 直接通过 Shebang 正常启动。
{{< /step >}}
{{< /steps >}}

下面是一段故意保留了典型新手毛病的 `bad_demo.sh`，以及本机 `shellcheck 0.11.0` 的真实检查输出与修复对照：

{{< tabs >}}
{{< tab label="问题脚本（bad_demo.sh）" >}}
```bash
#!/usr/bin/env bash
set -euo pipefail

LOG_FILE=$1
PID_FILE="/tmp/app.pid"
trap "rm -f $PID_FILE" EXIT

get_err_count() {
    local cnt=$(cat $LOG_FILE | grep -c "ERROR")
    echo $cnt
}

get_err_count
```
{{< /tab >}}
{{< tab label="本机 shellcheck 真实输出" >}}
```text
In bad_demo.sh line 6:
trap "rm -f $PID_FILE" EXIT
            ^-------^ SC2064 (warning): Use single quotes, otherwise this expands now rather than when signalled.


In bad_demo.sh line 9:
    local cnt=$(cat $LOG_FILE | grep -c "ERROR")
          ^-^ SC2155 (warning): Declare and assign separately to avoid masking return values.
                    ^-------^ SC2086 (info): Double quote to prevent globbing and word splitting.

Did you mean:
    local cnt=$(cat "$LOG_FILE" | grep -c "ERROR")


In bad_demo.sh line 10:
    echo $cnt
         ^--^ SC2086 (info): Double quote to prevent globbing and word splitting.

Did you mean:
    echo "$cnt"
```
{{< /tab >}}
{{< tab label="修复后（good_demo.sh，0 告警）" >}}
```bash
#!/usr/bin/env bash
set -euo pipefail

LOG_FILE="${1:?usage: $0 <log_file>}"
PID_FILE="/tmp/app.pid"

cleanup() {
    rm -f "$PID_FILE"
}
trap cleanup EXIT

get_err_count() {
    local cnt rc=0
    # 直接把文件传给 grep（省掉无意义的 cat）：0=有匹配、1=0 条匹配、2=文件不存在或读取出错
    # 仅放行 0/1，避免用 || true 把真实的 I/O 错误（exit 2）悄悄吞掉
    cnt=$(grep -c "ERROR" "$LOG_FILE") || rc=$?
    if (( rc > 1 )); then
        return "$rc"
    fi
    printf '%s\n' "$cnt"
}

get_err_count
```
{{< /tab >}}
{{< /tabs >}}

对修复后的 `good_demo.sh` 执行 `shellcheck good_demo.sh`，无任何输出且退出码为 `0`。工程里建议把 `shellcheck *.sh` 直接放进 CI 或 Git pre-commit 钩子里。

### 3. 高频排坑备忘

{{< accordion mode="collapse" separated="true" >}}
{{< accordionItem title="1. Windows 编辑过的脚本在 Linux 上报 bad interpreter 或 $'\r': command not found" open="true" >}}
这是 CRLF（`\r\n`）换行符导致的：内核解析首行 `#!/usr/bin/env bash\r` 时会把 `\r` 当成解释器名字的一部分。用 `file script.sh` 可以立刻看到 `with CRLF line terminators`；通过 `sed -i 's/\r$//' script.sh` 或 `dos2unix script.sh` 转成 LF 即可，并在仓库 `.gitattributes` 里对 `*.sh` 固定 `eol=lf`。
{{< /accordionItem >}}
{{< accordionItem title="2. set -euo pipefail 下 ((i++)) 或 grep 未命中导致脚本莫名退出" >}}
`((i++))` 在 `i=0` 时求值为 `0`，退出码为 `1`；`grep` 没匹配到任何行时退出码也是 `1`。前者改写为 `((++i))`、`((i += 1))` 或 `i=$((i + 1))`；后者在明确允许“0 条匹配”时建议区分退出码 `1`（无匹配）与 `2`（文件不存在等真实错误），如 `rc=0; cnt=$(grep -c "ERROR" "$file") || rc=$?; (( rc <= 1 )) || return "$rc"`，避免直接写 `|| true` 吞掉文件读取报错。
{{< /accordionItem >}}
{{< accordionItem title="3. 函数里写 local x=$(cmd) 导致 cmd 报错却没有中止" >}}
`local` / `export` / `declare` 在同行内建赋值时会用自身的退出码 `0` 覆盖掉 `$(cmd)` 的非零退出码（ShellCheck `SC2155`）。凡是右值包含命令替换，一律拆成 `local x; x=$(cmd)` 两行写。
{{< /accordionItem >}}
{{< accordionItem title="4. 用 cat file | while read 统计或改变量，循环结束后变量值归零" >}}
管道两端的命令运行在各自独立的子 Shell 中，右侧 `while` 里的赋值不会回写到父 Shell。读文件请直接用重定向 `while IFS= read -r line; do ... done < "$file"`，读命令输出请用 Bash 进程替换 `done < <(cmd)`。
{{< /accordionItem >}}
{{< accordionItem title="5. 把脚本写给 Alpine / BusyBox 容器跑，结果报 [[ not found 或 pipefail invalid" >}}
极简容器镜像通常只带 POSIX `/bin/sh`（`ash` / `dash`），没有预装 `bash`。面向这类环境的脚本要么在 Dockerfile 里显式安装 `bash`，要么改用 `#!/bin/sh` + `set -eu`，并用 `shellcheck -s sh script.sh` 检查是否误用了 Bash 专属扩展（`[[ ]]`、数组、`local`、`pipefail`、进程替换）。
{{< /accordionItem >}}
{{< accordionItem title="6. 在 trap EXIT 里写双引号或引用未初始化变量撞上 set -u" >}}
`trap "rm -rf $WORKDIR" EXIT` 在注册瞬间就会把 `$WORKDIR` 展开，后续修改无效（`SC2064`）；如果脚本在给 `SERVER_PID` 赋值前就提前报错退出，`trap` 回调里裸写 `"$SERVER_PID"` 还会触发 `set -u` 的 unbound variable 报错。统一把清理逻辑写成 `cleanup()` 函数并在内部用 `${SERVER_PID:-}` 判空是最稳妥的做法。
{{< /accordionItem >}}
{{< /accordion >}}

[^1]: POSIX.1-2024（IEEE Std 1003.1-2024）已将 `set -o pipefail` 正式纳入标准，但 Debian/Ubuntu 常见的旧版本 `dash` 及部分 BusyBox `ash` 构建尚未实现，跨容器脚本仍需实测目标镜像。
[^2]: Bash 4.1 起在 `[[ a < b ]]` 中默认按当前区域设置（`LC_COLLATE`）比较字符串顺序；若需严格按字节/ASCII 码点比较，可显式设置 `LC_ALL=C` 或开启 `shopt -s compat31`。
