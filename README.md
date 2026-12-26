# IP-Pullback

把 `google-ip-pullback-kit` 做成可重复部署的 Docker 工具包：在独立 Chrome Profile 中定期向 Google Search / Maps 上报目标地区经纬度，用于把代理落地 IP 的 Google 归属地拉回目标国家/地区。

- 非 root 容器运行
- 独立 `browser-sandbox` 基础镜像，后续其他浏览器任务可复用
- 独立 `mihomo` 客户端容器，只提供内部 `7904`，不启用 TUN/redir
- 首次登录通过临时 VNC 容器完成，之后纯无头常驻
- 不把 `chrome-profile/`、日志、订阅、`config.json` 提交到仓库

## 目录

```text
.
├── Dockerfile.browser          # 可复用浏览器基础镜像
├── Dockerfile.pullback         # 拉回任务镜像
├── compose.yaml                # mihomo + pullback + 临时 login
├── pullback.mjs                # 核心脚本（含 CHROME_NO_SANDBOX 开关）
├── package.json
├── config/
│   └── config.example.json     # 复制为 config.json 后修改
├── mihomo/
│   └── config.example.yaml     # 复制为 config.yaml 后修改
├── scripts/
│   ├── login-vnc.sh            # 镜像内首次登录入口
│   └── verify-egress.sh        # 验证 7904 双栈出口
├── android/                    # Android 纯 IPv6 本地拉回模块（ADB 推送）
│   ├── README.md
│   ├── android-pullback.env.example
│   ├── pullback_android.sh
│   ├── start-android.sh
│   ├── stop-android.sh
│   └── logs-android.sh
├── data/                       # 运行时生成，已忽略
│   ├── chrome-profile/
│   └── logs/
└── README.md
```

## 要求

- Docker Engine + Docker Compose v2
- Linux 主机，amd64 或 arm64 原生构建
- 建议至少 1.5 GB 可用内存、2 GB 可用磁盘（镜像约 1.5–2 GB）
- 一个可用的订阅地址，mihomo 用
- 首次登录需要临时 VNC 和 SSH 隧道

## 快速开始

### 1. 准备配置

```bash
cp config/config.example.json config/config.json
cp mihomo/config.example.yaml mihomo/config.yaml
mkdir -p data/chrome-profile data/logs

# 容器内 pullback 用户固定为 UID/GID 1001:1001
sudo chown -R 1001:1001 data/chrome-profile data/logs
sudo chown 1001:1001 config/config.json
chmod 700 data/chrome-profile
chmod 600 config/config.json mihomo/config.yaml
```

编辑 `mihomo/config.yaml`：

- 把 `proxy-providers.main.url` 改成你的订阅地址
- 把 `secret` 改成随机值（只用于本机 `127.0.0.1:9090` API）
- 保持 `listeners[0].listen: 0.0.0.0`，不要改成 `127.0.0.1`，否则 `pullback` 容器访问不到 `mihomo:7904`
- 默认 `ipv6: false`；如果目标节点是纯 IPv4，保持关闭

编辑 `config/config.json`：

- `proxy.server`: `http://mihomo:7904`
- `proxy.expectedIpv4`: 填目标节点实际 IPv4（必填，防刷错）
- `target` / `browser.locale` / `searchQueries` / `mapQueries`: 按目标地区修改
- `browser.channel` 留空，`browser.executablePath` 留空，让 Playwright 使用镜像内 `PLAYWRIGHT_BROWSERS_PATH` 下的 Chromium；不要额外安装系统 Chromium

### 2. 构建镜像

```bash
docker build -f Dockerfile.browser -t browser-sandbox:latest .
docker compose build pullback
```

`browser-sandbox` 包含 Node 20、Playwright Chromium（`playwright-core@1.52.0`）、Xvfb、x11vnc、openbox；以后其他浏览器任务可以直接 `FROM browser-sandbox:latest`。

### 3. 启动 mihomo 并选择单节点

```bash
docker compose up -d mihomo
docker compose logs -f mihomo
```

在 `mihomo/config.yaml` 的 `proxy-groups` 里，`IP-PULLBACK` 是 `select` 组；用本机 API 选中一个**单节点**（不要选自动组）：

```bash
curl -s -X PUT http://127.0.0.1:9090/proxies/IP-PULLBACK \
  -H "Authorization: Bearer change-me" \
  -H "Content-Type: application/json" \
  --data '{"name":"<目标节点名>"}'
```

确认选择：

```bash
curl -s http://127.0.0.1:9090/proxies/IP-PULLBACK \
  -H "Authorization: Bearer change-me"
```

### 4. 验证代理出口

```bash
./scripts/verify-egress.sh
```

输出必须同时满足：

- `https://api.ipify.org` 返回 `expectedIpv4`
- `https://api64.ipify.org` 也返回同一个 IPv4（`ipv6: false` 生效）

如果不一致，先不要登录或启动 daemon。

### 5. 首次 VNC 登录（只需一次）

登录前先停掉常驻容器，避免 `chrome-profile/SingletonLock` 冲突：

```bash
docker compose stop pullback
docker compose --profile login up -d login
```

本地电脑通过 SSH 隧道访问：

```bash
ssh -L 5900:127.0.0.1:5900 <user>@<host>
```

VNC 客户端连接 `127.0.0.1:5900`。在容器内的 Chrome 里完成：

1. 登录一个正常使用过的 Google 老号
2. 打开 Activity Controls，开启 Web & App Activity 和 Include Chrome history and activity
3. 在 Google 官方 IP 纠错表单提交目标 IPv4；如果节点有 IPv6，按表单要求提交完整 8 段 IPv6
4. 关闭 Chrome 窗口

完成后只停/删 `login`，**不要执行 `docker compose down`**，否则会把 mihomo 一起停掉：

```bash
docker compose --profile login stop login
docker compose --profile login rm -f login
```

然后单次验证：

```bash
docker compose run --rm pullback node pullback.mjs --once
docker compose logs -f pullback
```

确认 `data/logs/history.log` 中出口 IP 为目标 IPv4 且没有 OOM/CAPTCHA 异常后，启动常驻：

```bash
docker compose up -d pullback
```

### 6. 查看日志

```bash
docker compose logs -f pullback
tail -f data/logs/history.log
```

## 配置说明

### `config/config.json`

- `proxy.server`: 容器内固定 `http://mihomo:7904`
- `proxy.expectedIpv4`: 目标节点出口 IPv4；只校验 IPv4，不校验 IPv6
- `browser.channel` / `browser.executablePath`: 都留空，使用镜像内 Playwright Chromium
- `browser.headlessMode`: `auto`，Linux 无头模式
- `browser.lightweight`: 拦截图片/媒体/字体，降低内存和流量
- `browser.userDataDir`: `./chrome-profile`，对应容器挂载
- `target`: 目标国家、时区、经纬度、精度、抖动
- `schedule`: 每轮间隔 45–90 分钟，活跃时段 8–23 点
- `searchQueries` / `mapQueries`: 目标地区本地搜索词和地标

### 台湾示例

不要只改节点不改 target；至少同步：

```json
"browser": { "locale": "zh-TW" },
"target": {
  "country": "Taiwan",
  "timezone": "Asia/Taipei",
  "latitude": 25.0330,
  "longitude": 121.5654,
  "accuracy": 25,
  "jitter": 0.015
}
```

并把 `searchQueries` / `mapQueries` 换成台湾本地词；否则会把信号刷到错误地区。

## 设计说明

### 为什么需要 `CHROME_NO_SANDBOX=1`

Docker 默认 seccomp 配置会阻止非 root 用户使用 Chrome 的 user-namespace sandbox。当前 `pullback.mjs` 只在 `uid === 0` 时自动加 `--no-sandbox`，因此非 root 容器里通过环境变量显式开启：

```yaml
environment:
  CHROME_NO_SANDBOX: "1"
```

容器仍然保持非 root、`cap_drop: ALL`、`no-new-privileges: true`，不放开 seccomp，也不加 `SYS_ADMIN`。

### 为什么 Playwright Chromium 路径固定

`Dockerfile.browser` 设置：

```dockerfile
ENV PLAYWRIGHT_BROWSERS_PATH=/ms-playwright
```

并以 `playwright-core@1.52.0` 安装 Chromium，安装后 `chmod -R a+rX /ms-playwright`，确保非 root 用户可读。镜像不额外安装系统 Chromium，避免脚本探测到版本不一致的 `/usr/bin/chromium`。

### 网络与安全

- `mihomo` 只在内部 `pullback-net` 监听 `7904`，不发布到宿主机
- `mihomo` 不启用 TUN/redir，不接管宿主机网络
- `mihomo` 的 API 只发布到 `127.0.0.1:9090`
- `login` 的 VNC 只发布到 `127.0.0.1:5900`，用完即停
- Chromium 启动带 `--force-webrtc-ip-handling-policy=disable_non_proxied_udp`，WebRTC 不走非代理 UDP，避免泄漏真实出口 IP
- 不挂载 `/var/run/docker.sock`，不使用 `privileged`，不使用 `network_mode: host`
- 不把 `config.json`、`mihomo/config.yaml`、`chrome-profile/`、`logs/` 提交到仓库

## 常见问题

**浏览器启动失败 / `No usable sandbox`**

确认 `compose.yaml` 里设置了 `CHROME_NO_SANDBOX: "1"`；不要改用 `privileged` 或 `seccomp:unconfined`。

**找不到浏览器**

确认 `browser.channel` 和 `browser.executablePath` 为空，镜像构建时 `PLAYWRIGHT_BROWSERS_PATH=/ms-playwright` 且 Chromium 已安装；不要额外 `apt install chromium`。

**日志或 Cookie 写不进去**

宿主机 `data/chrome-profile`、`data/logs` 属主必须是 `1001:1001`；`config/config.json` 必须对容器用户可读。

**`SingletonLock` 冲突**

登录前先 `docker compose stop pullback`，登录容器退出后再启动；如果上次异常退出，检查并删除 `data/chrome-profile/SingletonLock`。

**`expectedIpv4` 告警**

`mihomo` 的 `IP-PULLBACK` 组还在 `DIRECT` 或选错节点；用 API 切到目标单节点并重新运行 `verify-egress.sh`。

**出口 IPv4 对，但 Google 地区不对**

检查 `api64.ipify.org` 是否走了 IPv6、`target` 时区/坐标/词池是否与节点地区一致。

## Android 纯 IPv6 拉回模块

上游 kit 新增了 Android 本地拉回模块，已同步到 `android/`，适用于无 SIM 卡的闲置 Android 手机 + Clash Meta 纯 IPv6 节点 + `io.appium.settings` 模拟定位的场景。它通过 ADB 推送后在手机 `/data/local/tmp/` 独立常驻，不依赖电脑持续在线。

```bash
cd android
cp android-pullback.env.example android-pullback.env
# 编辑 android-pullback.env，填写 EXPECTED_IPV6 和 ADB 路径
chmod +x *.sh
./start-android.sh   # 推送并启动手机端守护进程
./logs-android.sh    # 查看状态与实时日志
./stop-android.sh    # 停止手机端守护进程
```

真实配置 `android/android-pullback.env` 已在 `.gitignore` 中忽略，不要提交真实 IPv6。手机端必须走真·纯 IPv6 出口（服务端 `ipv6_only` + Clash DNS 用 IPv6 DoH），首次在手机 Chrome 打开 `https://www.google.com/ncr` 种下不跳 `.hk` 的 Cookie，锁屏设为无/滑动以允许自动熄屏唤醒；每轮用 `api64.ipify.org` 校验出口并探测 Google/YouTube 无 Cookie 归属地。详细前置条件和脚本说明见 `android/README.md`。
