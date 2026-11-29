---
name: blog-diagram
description: >-
  为本 Hugo + Blowfish 博客设计、重构并视觉验收技术原理图（响应式亮/暗色自适应内联 SVG
  与纵向 Mermaid 流程图）。当用户要求画技术图/原理图/内存布局图/指针与映射图、优化或修复
  博客里的 Mermaid 图表（如横向过长看不清）、或根据上传的参考图重绘高清矢量图时调用本技能。
  Design, refactor, and visually verify responsive theme-adaptive inline SVG and
  crisp vertical Mermaid diagrams for this Hugo + Blowfish blog.
---

# Blog Diagram（博客技术矢量图绘制与验收）

为本 Hugo + Blowfish 博客产出**1:1 清晰大字号、亮/暗色主题无缝自适应、经工具与肉眼双重验收**的技术原理图。

---

## 工作流程（按顺序执行）

### Step 0：审图纠错与载体选型

1. **参考图先纠错再重绘**（当用户提供参考图或草图时）：
   - 先核查图中的常见教科书误差（例如：把数组下标画进页表项内、把“物理内存”标成“物理地址”、箭头方向画反、上下倒序导致无意义的交叉连线）。
   - 保留原图最直观的空间布局，修正技术瑕疵，并在交付回复中简明点出修正之处。
2. **选对载体**：

| 场景类型 | 选用载体 | 判断依据 |
| :-- | :-- | :-- |
| 内存布局、连续页/栈帧、对象模型（`vptr`/`vtable`、智能指针控制块）、多栏映射（虚拟内存 ↔ 页表 ↔ 物理内存）、带偏移括弧或高/低地址刻度 | **响应式内联 `<svg>`**（包在 `<figure class="not-prose my-6">` 内） | Mermaid 无法画紧贴连续内存块，且 `flowchart LR` 跨子图连线会忽略 `direction TB` 导致整图压扁成超长条 |
| 条件分支、多级流水线、状态机、调用链路、时序图 | **`{{< mermaid >}}`**（站点内置 Mermaid 12.3.0，自动懒加载并切换亮/暗色） | 语法简洁，适合无需精确像素对齐的逻辑流 |

---

### Step 1：按规范绘制

详细配色令牌、CJK 字符尺寸估算公式及 4 套可直接复用的模板见 [references/svg-templates.md](./references/svg-templates.md)。

#### A. 响应式内联 `<svg>` 硬性规则

1. **零空行铁律**：`<figure class="not-prose my-6">` 到 `</figure>` 之间**严禁出现任何空行**（CommonMark 遇到空行会提前截断 HTML 块，把后续缩进标签渲染成 `<pre><code>`）。
2. **画布与字号下限**：
   - 本站正文列宽 `56rem`（约 `896px`），`viewBox` 宽度统一取 **`800` ~ `840`**（推荐 `820`），外层固定写 `<svg class="w-full h-auto" viewBox="0 0 820 H" role="img" aria-label="...">`。
   - 字号不低于 `12px`（栏标题 `15px` 加粗、正文节点 `13.5px`、副标题与边标签 `12px`），必须按模板里的 CJK 字符宽度公式预留 ≥ `14px` 框内左右留白与 ≥ `10px` 边标签净空。
3. **同页多图严格隔离**：每张 SVG 使用唯一 CSS 根类前缀（如 `.dg1`、`.dg2`）与唯一 `<marker id="...">` 前缀（如 `dg1-arr-b`）。
4. **亮 / 暗双模式原生适配**：
   - 中性文字与线条绑定 Blowfish 变量 `rgb(var(--color-neutral-800))` / `rgb(var(--color-neutral-500))`，在 `html.dark` 下切为 `--color-neutral-100` / `--color-neutral-400`；
   - 语义色块用低透明填充 + 清晰边框（亮色 `0.13~0.16` 透明底 + 600 色阶框；暗色 `0.20~0.24` 透明底 + 400 色阶框），**禁止硬编码不透明 `#fff` / `#000` 填充**；
   - `<marker>` 箭头统一使用 500 中间色阶（`#3b82f6` / `#10b981` / `#8b5cf6` / `#ef4444` / `#f59e0b`），兼容全部浏览器与 ImageMagick 且双主题清晰。
5. **布线防交叉**：异常 / 次要路径优先安排在最底行或外侧独立通道，不横穿主映射曲线。

#### B. `{{< mermaid >}}` 硬性规则

1. **默认纵向 `flowchart TB`**：超过 4 个节点的流程一律纵向排布；严禁在 `flowchart LR` 中对多列子图混用 `direction TB` + `~~~`。
2. **语法安全**：含括号、冒号、斜杠的节点文本统一用双引号 `["..."]` 包裹；无箭头带标签虚线写 `A -. 标签 .- B`（禁止写 `A -.-|标签| B`）。
3. **仅用 `stroke` 高亮**：`classDef` 里只设 `stroke` / `stroke-width` / `stroke-dasharray`，**不要写死 `fill:`**，让底色和文字色由 Blowfish 主题自动接管。

---

### Step 2：自动化静态检查与双主题导出

每完成一次图表编写或修改，必须执行两步校验：

```bash
# 1. 构建草稿站验证 Hugo 编译
hugo -D --gc -d /tmp/blog-diagram-check

# 2. 运行统一静态检查 + 构建产物校验 + 亮/暗色 PNG 导出
python3 .agents/skills/blog-diagram/scripts/verify_diagrams.py \
  content/posts/<slug>/index.md \
  --html /tmp/blog-diagram-check/posts/<slug>/index.html \
  --out /tmp/svg-preview
```

脚本会自动检查：空行截断、SVG XML 合法性、同页重复前缀 / marker ID、`aria-label` 无障碍属性、`viewBox` 与字号下限、硬编码白/黑底色、文本越界、Mermaid 常见排版/语法坑，以及构建 HTML 与源码 `<svg>` 数量一致性，并导出所有内联 SVG 的 `*_dark.png` 与 `*_light.png`。

---

### Step 3：肉眼视觉验收与清理

1. 凡包含内联 `<svg>`，**必须用 `read_file` 逐张查看**脚本生成的 `diagram_*_dark.png` 与 `diagram_*_light.png`。
2. 逐项核对：整图完整无截断、无文字压框/压线、箭头精准落到目标边界、亮色和暗色模式下对比度均清晰。发现任何轻微压字立即微调坐标并重跑 Step 2 复查。
3. 验收通过后，确认生产构建不受草稿污染（如修改的是草稿）并清理临时目录：
   ```bash
   rm -rf /tmp/blog-diagram-check /tmp/svg-preview
   ```
