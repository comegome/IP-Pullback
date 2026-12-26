# Android 端纯 IPv6 Google IP 拉回模块 (`android/`)

配合闲置无 SIM 卡的 Android 手机（已安装 GMS、Google Maps、Chrome、`io.appium.settings` 与 Clash Meta），直接在手机本地 `/data/local/tmp/` 脱离电脑独立常驻运行，通过真实 Android GPS 模拟 + Google Maps 实时算路 + Chrome 两次 `near me` 本地搜索持续向 Google 上报高权重目标位置信号。

## 目录内容

- `android-pullback.env.example`：配置模板（复制为 `android-pullback.env`，注意加入 `.gitignore` 不要提交真实 IP）
- `pullback_android.sh`：推送到手机 `/data/local/tmp/` 运行的独立守护脚本（支持每轮校验纯 IPv6 出口、记录无 Cookie 的 Google / YouTube IPv6 归属地、模拟定位拉回以及完成后自动熄屏）
- `start-android.sh`：推送脚本与配置到手机并后台启动（带防重复启动检查）
- `stop-android.sh`：停止手机端后台守护进程
- `logs-android.sh`：查看手机端运行状态与实时日志

## 前置准备（手机端）

1. **防泄漏与锁屏设置**：
   - 拔掉国内 SIM 卡、关闭 Wi-Fi/蓝牙后台扫描、时区与系统语言切至目标地区（如 `Asia/Singapore` + `en-SG`）。
   - **锁屏方式设为「无（None）」或「滑动（Swipe）」**：脚本支持每轮跑完后自动 `KEYCODE_SLEEP` 熄屏防烧屏；如果手机设了 PIN/密码锁屏，熄屏上锁后会挡住下一轮 Maps/Chrome 进入前台。
2. **真·纯 IPv6 出口（关键避坑！）**：
   - **服务端必须强制 `ipv6_only` / `UseIPv6`**：仅在手机端用 `curl -6` 或屏蔽 Google IPv4 CIDR 还不够，如果远端代理服务端（Sing-box / Xray）访问双栈域名默认走 IPv4，实际定位信号全会打在 IPv4 上。
   - **手机 Clash DNS 必须用 IPv6 DoH**：在纯 IPv6 出口下，`nameserver` 不能写 `1.1.1.1`（IPv4 不可达），必须改用 IPv6 DoH（如 `https://[2606:4700:4700::1111]/dns-query`）。
   - **验收标准**：在手机上测双栈接口 `curl -s https://api64.ipify.org`，**必须直接返回目标 IPv6**（脚本已默认使用 `api64.ipify.org` 校验，杜绝假 IPv6 误判）。
3. **模拟定位**：安装 `io.appium.settings` 并在开发者选项中设为「模拟位置信息应用」。
4. **Google 账号、权限与防 `.hk` 跳转**：
   - 在手机上登录 Google 账号、开启「网络与应用活动记录」、为 Chrome 和 Google Maps 授予精确位置权限。
   - **送中 IPv6 必做**：首次在手机 Chrome 里访问一次 `https://www.google.com/ncr` 种下不跳转 Cookie，避免送中 IPv6 自动重定向到 `google.com.hk`（不同域名会拿不到 `google.com` 的定位授权）。

## 已内置的稳定性处理

- 每轮在 Google Maps、Chrome 搜索 #1、Chrome 搜索 #2 前均会自动触发 `KEYCODE_WAKEUP`，避免手机默认 15 秒息屏中途熄灭；
- Chrome 搜索完成后采用连续 `Page Down`（`93`）+ `KEYCODE_MOVE_END` 稳定滚至页脚；
- 每轮结束后按 `SCREEN_OFF_AFTER_ROUND=1` 自动执行幂等 `KEYCODE_SLEEP` 熄屏。
- 建议执行一次 `adb shell settings put system screen_off_timeout 120000`（系统默认息屏调到 2 分钟），与脚本跑完主动熄屏搭配更稳。
- 跑 1～2 周后顺手在手机 Chrome 里一键关闭积累的旧标签页，避免常驻上百个标签占用内存。

## 快速使用

```bash
cd android
cp android-pullback.env.example android-pullback.env
# 编辑 android-pullback.env，填入你的 EXPECTED_IPV6 与 ADB 路径

chmod +x *.sh
./start-android.sh   # 推送并启动手机端守护进程（启动后可拔线独立跑）
./logs-android.sh    # 查看状态与实时日志
./stop-android.sh    # 停止手机端守护进程
```

## 仓库内位置

`android/` 目录已整合进本仓库；真实配置 `android/android-pullback.env` 已在 `.gitignore` 中忽略，不要提交真实 IPv6。

- 纯 IPv6 出口可用 rak 订阅的 `RakSmart-CN2-TCP-SG1v6`（sh 独立 `sing-box-v6` 实例，出口只走 sh 的 IPv6）。
- `EXPECTED_IPV6` 填手机 `curl -s https://api64.ipify.org` 实际返回的地址（应直接是目标 IPv6）。
