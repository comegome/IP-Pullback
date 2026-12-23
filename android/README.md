# Android 端纯 IPv6 Google IP 拉回模块 (`android/`)

配合闲置无 SIM 卡的 Android 手机（已安装 GMS、Google Maps、Chrome、`io.appium.settings` 与 Clash Meta），直接在手机本地 `/data/local/tmp/` 脱离电脑独立常驻运行，通过真实 Android GPS 模拟 + Google Maps 实时算路 + Chrome 两次 `near me` 本地搜索持续向 Google 上报高权重目标位置信号。

## 目录内容

- `android-pullback.env.example`：配置模板（复制为 `android-pullback.env`，注意加入 `.gitignore` 不要提交真实 IP）；`SCREEN_OFF_AFTER_ROUND=1` 可让每轮完成后自动熄屏（默认开启）
- `pullback_android.sh`：推送到手机 `/data/local/tmp/` 运行的独立守护脚本
- `start-android.sh`：推送脚本与配置到手机并后台启动（带防重复启动检查）
- `stop-android.sh`：停止手机端后台守护进程
- `logs-android.sh`：查看手机端运行状态与实时日志

## 前置准备（手机端）

1. **防泄漏**：拔掉国内 SIM 卡、关闭 Wi-Fi/蓝牙后台扫描、时区与系统语言切至目标地区（如 `Asia/Singapore` + `en-SG`）。
2. **纯 IPv6 出口**：手机 Clash Meta 切到目标纯 IPv6 节点配置（确保 `google_v6=204` 且 `google_v4=000`）。
3. **模拟定位**：安装 `io.appium.settings` 并在开发者选项中设为「模拟位置信息应用」。
4. **Google 账号与权限**：在手机上登录 Google 账号、开启「网络与应用活动记录」、为 Chrome 和 Google Maps 授予精确位置权限。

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
