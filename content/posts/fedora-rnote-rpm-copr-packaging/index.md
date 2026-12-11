---
title: "Fedora 45 从零打包 Rnote v0.14.2 并发布到 Copr"
date: 2026-11-27
lastmod: 2026-12-10
description: "记录在 Fedora 45 上从零打包 Rnote v0.14.2 的完整流程：离线 Rust vendor 依赖、rnote.spec 编写、mock 本地沙盒构建、发布到 Fedora Copr，以及关键排坑修正。"
summary: "在 Fedora 45 上将 Rnote v0.14.2 打包为 RPM 并发布到 Copr 的完整步骤与踩坑记录，方便后续版本升级复用。"
tags: ["Linux", "Fedora", "RPM", "Copr", "Rust", "Rnote"]
categories: ["技术实战"]
slug: "fedora-rnote-rpm-copr-packaging"
draft: false
showTableOfContents: true
showZenMode: true
---

本文记录在 {{< badge >}}Fedora 45{{< /badge >}} 上从零打包 {{< badge >}}Rnote v0.14.2{{< /badge >}}（`0.14.2-1`）并发布到 {{< badge >}}Copr{{< /badge >}} 的完整流程，同时整理了打包 Rust + Meson 桌面应用时遇到的几处常见问题与修正，方便后续升级新版本直接复用。

整个打包链路横跨“宿主机联网准备”与“离线沙盒编译”两段环境边界：

{{< mermaid >}}
flowchart TB
    Host["宿主机（联网环境）<br>下载源码包 + cargo vendor 拉齐全部 crates/Git 依赖"] --> Sr["rpmbuild -bs rnote.spec<br>打包源码、vendor.tar.zst 与 spec 为 .src.rpm"]
    Sr --> Mock["本地 mock 隔离沙盒（断网）<br>自动安装官方 rust/cargo 与系统 BuildRequires 验证编译"]
    Mock -->|构建通过且本机实测可用| Copr["上传 .src.rpm 至 Fedora Copr<br>云端 Chroot 离线编译并对外发布 dnf 源"]

    classDef hw stroke:#f59e0b,stroke-width:2px
    classDef idx stroke:#2563eb,stroke-width:2px
    classDef ok stroke:#10b981,stroke-width:2px
    class Host hw
    class Sr,Mock idx
    class Copr ok
{{< /mermaid >}}

---

## 一、 完整实战流程

### 1. 准备本地打包环境

首先安装 RPM 打包、隔离构建与 Copr 发布所需的基础工具：

```bash
sudo dnf install -y rpm-build rpmdevtools mock copr-cli curl tar zstd
```

如果本机已经通过 `rustup` 管理工具链，就不需要再用 `dnf` 安装 `rust` 和 `cargo`——在宿主机上多装一套反而多余，还会占用约 300 MiB 空间。如果宿主机还没有安装 Rust 工具链，则在上面的 `dnf install` 命令末尾补上 `rust cargo`（后续宿主机需要运行 `cargo vendor`）。而在 `mock` 或 Copr 的隔离沙盒里编译时，系统会自动安装官方版工具链。

接着在任意目录下初始化 RPM 打包目录树，并为当前用户配置免 `sudo` 运行 `mock` 的权限：

```bash
# 创建标准的 ~/rpmbuild 目录结构（SOURCES、SPECS、SRPMS、RPMS 等）
rpmdev-setuptree

# 将当前用户加入 mock 组，后续才能用 mock 做本地干净测试
# 注意：newgrp mock 会启动一个新子 Shell 且仅对当前终端生效，新开终端需重新登录桌面会话
sudo usermod -aG mock "$USER"
newgrp mock
```

### 2. 下载源码并生成离线 Rust 依赖

由于 `mock` 和 Copr 构建环境默认断网，Rust 项目的依赖需要提前通过 `cargo vendor` 下载并打包。先下载源码并拉取全部依赖（需要联网）：

```bash
# 下载 v0.14.2 源码包到 ~/rpmbuild/SOURCES/
cd ~/rpmbuild/SOURCES
curl -L -o rnote-0.14.2.tar.gz \
  https://github.com/flxzt/rnote/archive/refs/tags/v0.14.2.tar.gz

# 解压到临时目录并拉取所有 Rust 依赖（需要联网）
mkdir -p /tmp/rnote-vendor-work
tar -xf rnote-0.14.2.tar.gz -C /tmp/rnote-vendor-work
cd /tmp/rnote-vendor-work/rnote-0.14.2

# 生成 vendor 目录（把 crates.io 和 Git 依赖全部下载到本地）
cargo vendor vendor
```

运行完成后，**保存终端末尾输出的完整 `.cargo/config.toml` 片段**。以后升级新版本时，如果 Git 依赖或对应 commit 发生变化，需要以当次输出为准。

随后将 `vendor/` 压缩进 `~/rpmbuild/SOURCES/` 并清理临时工作目录：

```bash
# 将 vendor 目录压缩为 zst 包放进 ~/rpmbuild/SOURCES/
tar --zstd -cf ~/rpmbuild/SOURCES/rnote-0.14.2-vendor.tar.zst vendor

# 清理临时目录
rm -rf /tmp/rnote-vendor-work
```

### 3. 编写 `~/rpmbuild/SPECS/rnote.spec`

打包规则集中在 `~/rpmbuild/SPECS/rnote.spec`，核心结构分为五个部分：

1. **头部元数据与 `BuildRequires`**：声明包名、版本（`0.14.2-1`）、源码与 `vendor` 包来源以及构建依赖。
2. **`%prep`**：解压源码和 `vendor` 依赖包，去掉 `.rs` 文件的可执行权限，并写入 `.cargo/config.toml`。
3. **`%build`**：通过 `meson` 配合 `cargo` 执行离线编译。
4. **`%install`**：安装编译产物与多语言文件。
5. **`%files` 与 `%changelog`**：声明打进 `.rpm` 的所有文件并记录版本变更。

实际编写 `rnote.spec` 时有四处细节最容易卡住构建（具体原因见第二节踩坑表）：

- 写入 `.cargo/config.toml` 时，除了 `crates-io`，还需要补上 `cargo vendor` 输出的 `git+https://github.com/LaurenzV/hayro?rev=...` 重定向配置。
- 在 `%prep` 的 `%autosetup` 之后加上权限清理，去除 `vendor` 中 Rust 源码文件的可执行位：

    ```bash
    find vendor -type f -name '*.rs' -exec chmod -x {} +
    ```

- `%files` 中的桌面图标路径改为通配 `apps/*rnote*`，并补充缩略图生成器配置 `%{_datadir}/thumbnailers/rnote.thumbnailer`。
- `%changelog` 的版本标题行必须以 `*` 开头：

    ```spec
    * Fri Nov 27 2026 woruo03 <you@example.com> - 0.14.2-1
    ```

> [!NOTE]- 展开查看精简版 `rnote.spec` 骨架（按 Fedora Rust + Meson 规范整理，已脱敏）
>
> 下方骨架已包含本次修正的四处关键改动；升级版本时需把 `.cargo/config.toml` 中的 `hayro` 仓库 `rev` 哈希替换成当次 `cargo vendor` 实际输出的值，并按上游 `meson.build` 核对系统 `BuildRequires` 列表。
>
> ```spec
> Name:           rnote
> Version:        0.14.2
> Release:        1%{?dist}
> Summary:        Sketch and take handwritten notes
> License:        GPL-3.0-or-later
> URL:            https://github.com/flxzt/rnote
> Source0:        %{url}/archive/refs/tags/v%{version}/%{name}-%{version}.tar.gz
> Source1:        %{name}-%{version}-vendor.tar.zst
>
> BuildRequires:  cargo
> BuildRequires:  rust
> BuildRequires:  meson
> BuildRequires:  ninja-build
> BuildRequires:  gcc-c++
> BuildRequires:  clang-devel
> BuildRequires:  cmake
> BuildRequires:  desktop-file-utils
> BuildRequires:  gettext
> BuildRequires:  libappstream-glib
> BuildRequires:  pkgconfig(glib-2.0)
> BuildRequires:  pkgconfig(gtk4)
> BuildRequires:  pkgconfig(libadwaita-1)
> BuildRequires:  pkgconfig(poppler-glib)
> BuildRequires:  pkgconfig(alsa)
>
> %description
> Rnote is an open-source vector-based drawing app for sketching,
> handwritten notes and annotating documents and pictures.
>
> %prep
> %autosetup -n %{name}-%{version}
> tar --zstd -xf %{SOURCE1}
> # 去除 vendor 内 .rs 的 +x 位，避免 brp-mangle-shebangs 把 #![no_std] 误判为坏 shebang
> find vendor -type f -name '*.rs' -exec chmod -x {} +
>
> mkdir -p .cargo
> cat << 'EOF' > .cargo/config.toml
> [source.crates-io]
> replace-with = "vendored-sources"
>
> # 下列 Git 依赖片段以当次 cargo vendor 终端末尾输出为准
> [source."git+https://github.com/LaurenzV/hayro?rev=<HAYRO_REV>"]
> git = "https://github.com/LaurenzV/hayro"
> rev = "<HAYRO_REV>"
> replace-with = "vendored-sources"
>
> [source.vendored-sources]
> directory = "vendor"
> EOF
>
> %build
> %meson
> %meson_build
>
> %install
> %meson_install
> %find_lang %{name}
>
> %files -f %{name}.lang
> %license LICENSE
> %doc README.md
> %{_bindir}/%{name}
> %{_bindir}/%{name}-cli
> %{_datadir}/applications/*%{name}*.desktop
> %{_datadir}/icons/hicolor/*/apps/*rnote*
> %{_datadir}/icons/hicolor/*/mimetypes/*rnote*
> %{_datadir}/metainfo/*%{name}*.xml
> %{_datadir}/mime/packages/*%{name}*.xml
> %{_datadir}/glib-2.0/schemas/*%{name}*.gschema.xml
> %{_datadir}/thumbnailers/rnote.thumbnailer
> %{_datadir}/%{name}/
>
> %changelog
> * Fri Nov 27 2026 woruo03 <you@example.com> - 0.14.2-1
> - Initial Fedora 45 package for Rnote 0.14.2
> ```

### 4. 生成 SRPM 并在本地 `mock` 隔离验证

先生成只包含 `.spec`、源码包和 `vendor` 依赖包的 SRPM：

```bash
rpmbuild -bs ~/rpmbuild/SPECS/rnote.spec
```

命令执行后会在 `~/rpmbuild/SRPMS/` 下生成 `rnote-0.14.2-1.fc45.src.rpm`。随后在 Fedora 45 的 `mock` 沙盒中试编，验证离线构建是否能够顺利通过：

```bash
mock -r fedora-45-x86_64 ~/rpmbuild/SRPMS/rnote-0.14.2-1.*.src.rpm
```

编译通过后，可以直接把产物安装到本机实测能否正常启动与使用：

```bash
sudo dnf install /var/lib/mock/fedora-45-x86_64/result/rnote-0.14.2-1.fc45.x86_64.rpm
```

### 5. 发布到 Fedora Copr 并清理本地缓存

在 Fedora Copr 新建名为 `rnote` 的项目：

- 勾选目标 Chroot（如 `fedora-45-x86_64`）；
- `External Repositories`、`Runtime Dependencies`、`Auto-rebuild` 等其余高级选项保持默认；
- `Instructions` 填入安装说明：

```bash
sudo dnf copr enable woruo03/rnote && sudo dnf install rnote
```

提交构建时只需要上传前面生成的 `.src.rpm` 文件，可按习惯任选网页或命令行：

{{< tabs >}}
{{< tab label="copr-cli 命令行（推荐）" >}}
先到 Copr 网页的 **API** 页面复制凭证写入 `~/.config/copr` 并收紧权限（凭证默认 180 天后过期，到期重新生成即可），再提交远程构建：

```bash
chmod 600 ~/.config/copr
copr-cli build --timeout 18000 rnote ~/rpmbuild/SRPMS/rnote-0.14.2-1.*.src.rpm
```
{{< /tab >}}
{{< tab label="Copr 网页上传" >}}
进入项目页，依次点击 **Builds → New Build → Upload**，选中 `~/rpmbuild/SRPMS/rnote-0.14.2-1.*.src.rpm` 直接上传触发构建。
{{< /tab >}}
{{< /tabs >}}

{{< button href="https://copr.fedorainfracloud.org/coprs/woruo03/rnote/" target="_blank" >}}
前往 Fedora Copr 查看 woruo03/rnote 仓库
{{< /button >}}

确认不再需要本地构建沙盒后，可以清理 `/var/lib/mock` 和 `/var/cache/mock` 释放磁盘空间（不会影响已经安装的 Rnote 和 `~/rpmbuild/` 目录）：

```bash
mock -r fedora-45-x86_64 --scrub=all
```

---

## 二、 实战踩坑与修正对照

打包 Rnote v0.14.2 过程中，下面五处默认写法最容易导致失败或产生多余依赖，对照处理如下：

| 环节                 | 常见默认写法                                     | 实际踩坑 / 原因                                                                                                             | 最终改法                                                                          |
| :------------------- | :----------------------------------------------- | :-------------------------------------------------------------------------------------------------------------------------- | :-------------------------------------------------------------------------------- |
| 安装工具             | `dnf install ... rust cargo`                     | 本地已有 `rustup`，再装 `dnf` 版多余且占 300 MiB                                                                            | 跳过 `rust cargo`，宿主机沿用 `rustup`，沙盒由 `mock` 自动装                      |
| `.cargo/config.toml` | 只替换 `crates-io`                               | Rnote v0.14.2 额外依赖了 GitHub 上的 `hayro` 仓库，断网会失败                                                               | 补上 `cargo vendor` 输出的 `git+https://github.com/LaurenzV/hayro?rev=...` 重定向 |
| `%prep` 权限处理     | 无                                               | `vendor/brotli-decompressor/*.rs` 自带 `+x` 权限，在提取 `debugsource` 子包时触发 `brp-mangle-shebangs` 把 `#![no_std]` 误判为坏 shebang | `%autosetup` 后加 `find vendor -type f -name '*.rs' -exec chmod -x {} +`          |
| `%files` 文件清单    | `apps/com.github.flxzt.rnote*`，且无 thumbnailer | 实际图标名为 `rnote.svg` / `rnote-symbolic.svg`，且多装了缩略图配置                                                         | 改为 `apps/*rnote*`，并补上 `%{_datadir}/thumbnailers/rnote.thumbnailer`          |
| `%changelog` 语法    | `- Fri Nov 27 2026 ...`                          | RPM 强制要求版本记录标题行以 `*` 开头                                                                                       | 改为 `* Fri Nov 27 2026 woruo03 <you@example.com> - 0.14.2-1`                     |

---

## 三、 后续升级新版本

以后 Rnote 发布新版本（例如 `v0.15.0`）时，直接按下面四步增量更新即可：

{{< steps >}}
{{< step number="1" title="更新源码与离线 vendor 包" >}}
重跑第 2 步下载新版本源码包并执行 `cargo vendor vendor`，重新压出新的 `rnote-<新版本>-vendor.tar.zst`。
{{< /step >}}
{{< step number="2" title="同步更新 rnote.spec" >}}
修改 `Version`、新增 `%changelog` 条目，并把 `.cargo/config.toml` 中的 Git 依赖片段替换为本次 `cargo vendor` 的最新输出。
{{< /step >}}
{{< step number="3" title="本地 mock 断网试编" >}}
执行 `rpmbuild -bs` 生成新 `.src.rpm`，再用 `mock -r fedora-45-x86_64` 验证离线编译与产物文件清单。
{{< /step >}}
{{< step number="4" title="推送 Copr 构建发布" >}}
通过 `copr-cli build` 或网页端上传新的 `.src.rpm` 完成发版。
{{< /step >}}
{{< /steps >}}

---

## 参考资料

- [Rnote 上游仓库（flxzt/rnote）](https://github.com/flxzt/rnote)
- [Fedora Packaging Guidelines](https://docs.fedoraproject.org/en-US/packaging-guidelines/)
- [Fedora Rust Packaging Guidelines](https://docs.fedoraproject.org/en-US/packaging-guidelines/Rust/)
- [Fedora Copr 官方文档](https://docs.pagure.org/copr.copr/user_documentation.html)
