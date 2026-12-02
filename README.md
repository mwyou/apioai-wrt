# apioai-wrt

apioai-wrt 是基于 ImmortalWrt 的固件项目，使用 Linux 6.12 系列。每次发布对应一个设备、一份系统镜像和一个源码提交。LuCI 使用独立发布的 [apioai-wrt-ui](https://github.com/mwyou/apioai-wrt-ui)。

## 支持设备

| 设备 | 硬件 | 固件 | 下载与使用 |
| --- | --- | --- | --- |
| 网心云 OEC | RK3566、2 GB 内存、原装 8 GB eMMC | OECWRT，ophub RK35xx 6.12.81 | [设备说明](devices/oec/README.md) · [固件发布](https://github.com/mwyou/apioai-wrt/releases) |

选择与设备匹配的 `.img.gz`。用同一发布中的 `SHA256SUMS` 校验下载。OEC 的首次管理地址为 `192.168.1.1`，支持安卓 USB 共享、手动切换旁路由、原生 SATA 硬盘上的 Docker 和 A/B 系统升级。

## 构建与更新

在 [Firmware 工作流](https://github.com/mwyou/apioai-wrt/actions/workflows/firmware.yml) 选择 **Run workflow**，分支选择 `immortalwrt`，设备填写 `oec`。工作流构建磁盘镜像、校验系统分区和项目文件，再使用 ARM64 运行环境测试 LuCI、DHCP、IPv6、Docker 和防火墙。通过检查的镜像才进入 Releases。

每个设备在 `devices/<设备 ID>/` 内维护自己的配置、补丁和测试。OEC 将内核归档的 SHA-256、打包器、U-Boot、板级文件以及外围固件的 Git 提交固定在 [profile.json](devices/oec/profile.json) 中。构建时在临时目录检出这些来源，最后写入本项目的设备文件，并逐一比对成品。调整上游版本时，提交新的锁定值和所需的补丁。发布附件 `build-info.json` 及设备内的 `/etc/apioai-release.json` 记录项目提交和板级来源。`packages.json` 记录镜像中实际安装的软件包版本。

## 添加设备

1. 在 `devices/<设备 ID>/` 添加 `profile.json` 和设备说明。设备 ID 使用小写字母、数字或连字符。配置指定设备名称、ImmortalWrt 版本、确切的 6.12.x 内核版本和运行测试的 GitHub runner。
2. 提供 `build.sh`，仅读取本设备的启动文件、分区定义和系统配置。将一份已校验的 `.img.gz`、`build-info.json` 和 `SHA256SUMS` 写入 `results/`。构建记录中的 `project`、`device`、`commit` 和 `kernel.version` 必须对应本次发布。
3. 提供 `test.sh <镜像路径>`，检查本设备的启动布局、网络和外设。用设备 ID 运行同一工作流，并在设备说明中记录实机验证情况。

## 来源

OEC 配置迁自原固件分支的 [9211dc1](https://github.com/mwyou/amlogic-s9xxx-openwrt/commit/9211dc1cabf19c71349cc6a38f61ab72efba6a1d)。系统基于 [ImmortalWrt](https://github.com/immortalwrt/immortalwrt)，Rockchip 打包器和板级支持来自 [ophub](https://github.com/ophub/amlogic-s9xxx-openwrt)。项目沿用 [GPL v2](LICENSE)，第三方软件及资源保留各自的许可。
