# 校园网直连与独立域名

此分支的第一阶段网络改动：新构建默认本地访问，不主动连接原项目的公网服务。
寝室软路由提供独立域名入口，机房通过校园网连接寝室主机，不需要额外的公网中转服务器。
这里的“LAN-only”关闭自动公网功能，不要求客户端与主机处在同一广播域；跨网段的实际可达性仍由校园网路由和防火墙决定。

## 开发时的隔离

- 不修改、启动或替换已安装的正式版，也不复用它的数据目录。
- 新构建使用 `--dev`：独立的设置、配对记录和日志；HTTPS 默认端口为 `48443`。
- 默认将 `MW_LAN_ONLY=1` 编译进程序；复制可执行文件到其他目录也保持这个默认行为。
- 如需 `.env`，从根目录 `.env.example` 复制。不要添加域名 API 密钥、SSH 密码或证书私钥到仓库。

Windows 构建（先按 CONTRIBUTING.md 准备好 MSVC、Qt 和子模块）：

```powershell
$env:MW_LAN_ONLY = '1'
$env:BUILD_DIR = Join-Path (Get-Location) 'build-campus'
cmd /c backend\build_msvc.bat
```

构建成功后，在准备好测试时才启动：

```powershell
.\build-campus\MoonlightWeb.exe --dev
```

本机管理入口使用 `https://localhost:48443`；寝室内其他设备访问主机的 LAN IP 和同一端口。
以实际日志报告的监听端口为准，端口被占用时可能改变。

## 独立域名的路径

独立入口为 `remote.handsomedog.top`。2026 年 11 月 30 日已在软路由部署独立 Nginx 站点，使用已申请的证书，转发到当前普通模式运行的主机 HTTPS 443 端口：

```text
机房浏览器：https://remote.handsomedog.top
  → DDNS 指向软路由的校园网侧 WAN 地址
  → 软路由 Nginx：按域名选择站点，终止 HTTPS
  → 寝室主机：https://192.168.1.2:443
```

实际站点为软路由的 `/etc/nginx/conf.d/moonlight-remote.conf`。证书和私钥分别为：

```text
/etc/acme/remote.handsomedog.top_ecc/fullchain.cer
/etc/acme/remote.handsomedog.top_ecc/remote.handsomedog.top.key
```

HTTP 会跳转到 HTTPS，代理已配置 WebSocket 升级头。现有 Nginx 服务会响应 `acme.renew` 事件重新加载证书。
原 `pan` 站点、DDNS 和 ACME 配置保持不变。配置快照与回退脚本位于软路由的 `/root/moonlight-remote-backup.NnNECJ/`。

当前入口对应普通模式，直接双击启动的端口为 443；`--dev` 通常为 48443。
若以后改用 `--dev`，需要同步修改 Nginx 的 `proxy_pass` 为实际开发端口。

重建配置时检查：

1. 为 `remote.handsomedog.top` 配置独立的 DDNS 记录，读取软路由 WAN 接口地址。不要使用学校统一互联网出口的公网 IP，也不要改写现有域名的记录。
2. 给 `remote.handsomedog.top` 申请匹配的 HTTPS 证书。私有校园网地址可使用 DNS-01 验证，不依赖公网访问寝室的 80 端口。
3. 保留主机的 DHCP 静态租约。
4. 如需让程序自身声明该域名，可在对应实例的 `settings.json` 中设置；保留文件里的其他设置。此次转发部署未修改主机的设置文件：

   ```json
   {
     "domain": "remote.handsomedog.top",
     "internet_access_enabled": false
   }
   ```

   这是增改字段的示例，不要用这两行覆盖整个设置文件。设置中的 `domain` 用来声明此主机自己的入口，
   与环境变量 `MW_DOMAIN` 不同；后者配置的是 rendezvous/STUN/更新等基础设施的父域名，本方案不需要设置它。

5. 参考 `deploy/campus/nginx.conf.example` 添加独立的 Nginx 站点。该示例已使用 `remote.handsomedog.top`，部署前核对证书路径、主机地址和实际端口。
   示例已与当前部署同步，不会覆盖已有站点。多个不同域名可共用 HTTPS 443，由 `server_name` 区分。
6. 确认软路由允许校园网侧访问此 HTTPS 入口，主机防火墙允许来自软路由的后端连接。
   保持访问 PIN/设备配对启用；不要为了反向代理而把请求声明为本机管理员。

## 网页连接与串流连接分别验证

Nginx 配置同时代理网页、API 和 WebSocket，能承载程序已有的 WSS 串流回退路径。
但“网页能打开”不等于 UDP/WebRTC 一定能连上。

建议按以下顺序测试：

1. 寝室内另一设备直接访问当前主机端口，确认配对和串流；当前普通模式为 `https://192.168.1.2`。
2. 寝室内访问独立域名，确认 HTTPS、API 和 WebSocket；这一步不能代替机房侧测试。
3. 从机房访问独立域名，完成配对，确认实际出现画面、声音和输入响应。
4. 记录实际选择的传输方式和延迟。WSS 会使用代理连接；UDP/WebRTC 的媒体通路不由普通 HTTP 反向代理转发。

默认 LAN-only 模式不进行 STUN、UPnP 发现或自动端口映射。需要校园网 UDP 直连时，可单独启用下述本地 UPnP 例外。

## 本地 UPnP 与校园网 UDP

新版支持在可执行文件旁的 `.env` 中设置：

```dotenv
MW_LAN_ONLY=1
MW_LAN_UPNP=1
```

同时保持对应实例 `settings.json` 的 `upnp_enabled` 为 `true`（默认值），然后重启该实例。
此时不需要启用 Internet Access；它仍读取为 `false`，公网协调、STUN、更新与统计上报仍关闭。
`MW_LAN_UPNP` 仅在 LAN-only 模式有效，不会编译进二进制；移动构建产物时需要一起携带 `.env`。

程序向本地网关发现 UPnP 服务，只申请 UDP 媒体映射；不申请隧道、TCP 或 80/443 映射，也不清理旧的隧道/TCP 映射。
80/443 继续由软路由 Nginx 提供独立域名入口。共享媒体端口启用时，程序在启动后申请媒体映射，
通常为普通实例的 UDP `48550`；被占用时按现有媒体端口分配规则选择其他端口。
关闭共享媒体端口时，各串流在启动时申请自己的 UDP 映射。`--dev` 使用独立媒体端口，避免与普通实例冲突。

路由器返回的 WAN 地址即使属于 `10.x`，也会连同成功映射的外部端口提供给浏览器；
不再只提供主机的 `192.168.x.x`。程序每 30 秒向本地路由器重新读取 WAN 地址；
地址变化后重新确认现有映射，新建串流使用新地址。已建立的串流可能需要重新连接。
关闭 UPnP 开关后，后续串流不再申请映射。程序正常退出时回收自己本次持有的映射。

本机构建脚本 `.local/build-campus-upnp.cmd` 输出 `build-campus-upnp/MoonlightWeb.exe`，
并在其旁写入上述两个环境变量。可先用 `--dev --autostart` 启动独立测试实例。
`GET /api/internet/upnp-probe`（仅本机）返回网关、LAN 与 WAN 地址；
`GET /api/internet/status` 和串流设置接口的 `lan_upnp_enabled` 表示本地例外及 UPnP 开关是否同时启用。

仍需从机房验证实际选中的传输为 UDP，并确认 Windows 防火墙允许新版可执行文件的媒体入站。
仅能发现路由器或创建映射，不能证明校园网中间路由、防火墙已经允许双向 UDP。

网页会先读取主机的联网策略：LAN-only 时不做公网 STUN 探测，也不会因为没有 STUN 响应而跳过 UDP。
首次发现本地 UPnP 已启用时，会清理本浏览器此前记住的 UDP 失败记录；之后新发生的失败仍按原有规则退避。
更新后在机房使用 Ctrl＋F5 刷新页面，再重新进入串流，通过“统计信息”确认实际传输方式。

2026 年 11 月 30 日本机验证：独立实例关闭 UPnP 时不改路由表，开启后只新增 UDP 映射；
WAN 地址每 30 秒重新读取，正常退出后映射回收，TCP 80/443 前后保持不变。
普通模式已启动 `build-campus-upnp/MoonlightWeb.exe --autostart`，使用原有普通实例的数据目录，
成功获得 `10.72.132.127:48550/UDP → 192.168.1.2:48550`，独立域名 HTTPS 与健康检查通过。
这些结果验证的是主机及软路由侧，尚未代表机房浏览器已选中 UDP。以后重新启动时应使用这个新版目录中的 EXE。

## 固定访问密码

本次含密码功能的新版已编译到 `build-campus/MoonlightWeb.exe`，旁边的 `.env` 已启用 LAN-only 与本地 UPnP。
原来运行的 `build-campus-upnp` 实例未重启；结束串流并退出旧实例后，再启动这个新版。
后续若重新运行 `.local/build-campus.cmd`，需恢复其生成的 `.env` 中的 `MW_LAN_UPNP=1`；
也可在旧实例退出后使用 `.local/build-campus-upnp.cmd` 重建原目录。

更新后，在寝室电脑打开本机 HTTPS 管理页，找到“串流访问密码”，设置 12–256 个字符的密码，
并选择登录后连接的显示器（默认跟随主显示器）。密码与管理员密码独立，服务器只保存加盐摘要。

机房浏览器打开独立域名，输入访问密码后自动连接桌面，无需查看动态 PIN 或在寝室端确认。
该登录使用临时会话，支持当前标签页刷新和断线恢复；不会创建长期登录或主屏幕免密密钥。
连续输错会临时锁定，切换来源地址也不能重置共享尝试次数。

离开机房前使用设置中的“退出登录”；服务器撤销会话并断开串流，浏览器删除临时身份。
修改或移除访问密码也会立即撤销所有通过访问密码建立的会话；仅更换默认显示器不会断开现有连接。
移除访问密码后，新访客恢复原有 PIN / 证书登录流程。

## Windows 管理员权限与开机自启

本次管理员启动版本输出到 `build-campus-admin/MoonlightWeb.exe`，包含固定访问密码功能，
旁边的 `.env` 保留 LAN-only 与本地 UPnP。可用 `.local/build-campus-admin.cmd` 重建。
桌面服务启动时会自动请求管理员权限；
手动启动仍需同意 Windows 的 UAC 提示，取消后程序退出。
已有开机自启任务会在新版首次以管理员身份正常启动后升级为“使用最高权限运行”，
并指向当前 EXE；保留任务的启用状态、启动参数及其他设置。
尚未启用自启时，在托盘菜单开启开机自启即可；下次登录 Windows 后以管理员权限运行，
不需要每次确认 UAC。关闭旧版后再启动新版，已有运行实例不会被强制结束。

构建和后端 30,264 项检查已通过，帮助、版本及安装器身份查询命令无需 UAC。
本次未重启现有程序，也未实际修改当前 Windows 自启任务；任务迁移在上述首次启动时执行。

这能解决普通权限进程无法向管理员窗口发送输入的问题；
UAC 的安全桌面及登录前控制仍依赖原有专用服务机制。

## 刻意启用自建公网协调服务时

这是另一种部署，不是本方案的必需步骤。运行时显式设置 `MW_LAN_ONLY=0` 可以覆盖编译默认值，
也可以用 `-DMW_DEFAULT_LAN_ONLY=OFF` 构建非直连默认版本。
退出直连模式前，必须先配置自己的基础设施地址并检查外部服务的备用列表；
仅关闭 LAN-only 会恢复原有网络逻辑，其中仍保留原项目域名和部分第三方 STUN 的回退地址。

编译脚本只负责本机构建，不自动部署软路由。域名站点是单独添加、通过 Nginx 配置校验后重载的；不替换正式版程序。
