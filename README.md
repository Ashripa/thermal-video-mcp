# Thermal Video MCP

给支持 MCP 的智能体接入 MP4 视频。智能体上传附件后获得临时链接，再调用 `get_frames` 提取 JPEG，由视觉模型解读采样画面。最初用于养老机构的消防巡检。服务本身不包含视觉模型，也不会从普通视频测量温度。

本项目提供上传中转、网关配置、可选鉴权适配和测试脚本。抽帧工具来自 [mcp-video-analyzer 0.11.0](https://github.com/guimatheus92/mcp-video-analyzer)，由 [Supergateway](https://github.com/supercorp-ai/supergateway) 4.2.0 转为 Streamable HTTP。镜像使用系统 FFmpeg，不包含浏览器和 yt-dlp。建议使用 MP4 直链。

## 启动

安装 Docker Compose v2。在项目目录执行以下 Bash 命令，首次运行时创建本地配置。

```bash
umask 077
printf 'MCP_API_KEY=%s\nPUBLIC_BASE=http://127.0.0.1:18080\n' "$(openssl rand -hex 32)" > .env
docker compose up -d --build
source .env
curl -fsS -H "Authorization: Bearer $MCP_API_KEY" http://127.0.0.1:18080/relay-healthz
```

也可复制 .env.example，将 MCP_API_KEY 填为随机生成的 64 位十六进制字符串。网关默认仅绑定宿主机回环地址。客户端选择 Streamable HTTP，地址为 `http://127.0.0.1:18080/mcp`，请求头为 `Authorization: Bearer <MCP_API_KEY>`。

## 传入视频

已有可访问的 HTTPS 视频直链时可以跳过中转。使用附件时，先将 PUBLIC_BASE 改为 MCP 容器能访问的 HTTPS 域名（不带末尾斜杠），再执行 `docker compose up -d`。默认回环地址只适合宿主机验证上传和下载，容器无法用它读取宿主机文件，上游也可能拒绝内网目标。反向代理应保留路径，允许上传并关闭 MCP 响应缓冲。

```bash
curl -fsS -H "Authorization: Bearer $MCP_API_KEY" \
  -F 'file=@clip.mp4;type=video/mp4' http://127.0.0.1:18080/thermal-session-upload
```

上传工具须支持鉴权请求头和 multipart/form-data，首个字段为 file。请求体上限 100 MiB。将响应中的 url 原样传给 get_frames，例如

```json
{"url":"https://media.example.org/thermal-media/REPLACE_WITH_ID.mp4","options":{"dense":true,"maxFrames":5}}
```

默认按场景变化采样。dense 模式按每秒约一帧采样，去重和空白帧过滤可能减少实际数量。maxFrames 是上限。采样可能遗漏短暂事件，涉及消防安全时需人工复核原片。

## 部署注意事项

- 仅向可信客户端开放 MCP 和上传接口。网关使用独立 Bearer 密钥。不要直接暴露容器端口。可选的 auth-validator.mjs 和 Dockerfile.auth 供已有上游身份服务的部署参考，默认未启用。仅配置可信的 VALIDATION_MCP_URL 和 OWNAGENT_VALIDATION_URL，验证器会转发凭据并缓存成功结果 30 分钟。
- 下载路径 /thermal-media/ 下的临时链接无需额外鉴权，持有链接即可读取。避免记录完整链接。中转文件存放在内存文件系统，链接 30 分钟后失效，每分钟清理一次。停止容器会丢失文件。分析器缓存独立于中转，停止服务可清空临时存储。
- 可选的 /thermal-upload/{id} 接收原始 MP4 请求体，上限 750 MiB。调用方须生成不可预测的随机 ID（32 至 128 个 URL 安全字符）。限制上传并发及服务出站网络，避免挂载宿主机敏感文件。
- 使用 `docker compose down` 停止服务。不要提交 .env、部署凭据或真实视频。

## 本地测试

需要 Node.js 22.14+、FFmpeg 和 FFprobe。以下命令使用 Bash。

```bash
npm install --no-save --ignore-scripts mcp-video-analyzer@0.11.0 @modelcontextprotocol/sdk@1.32.1
FFMPEG_BIN="$(command -v ffmpeg)" node test.mjs
```

测试生成 5 秒合成视频，在本机 19872 端口验证中转往返，再通过 stdio 调用 MCP 读取本地视频并断言返回多帧 JPEG。测试不覆盖生产域名、网关或容器间网络。
