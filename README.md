# 一起读

面向手机的英文绘本共读原型。《A Kite for Bao》和《The Moonlight Seed》各有四页，文字和插画均为本项目原创。两本书都可以直接播放示例音色。

## 试用

1. 用手机浏览器打开同一 Wi-Fi 的 HTTPS 录音链接，点「开始录音」。请长辈本人念屏幕上的中文，点「结束录音」，试听并确认同意后保存。
2. 家长在书架选一本绘本，点「播放本页」。使用家人音色时，第一次播放某一页会先生成音频。
3. 用「上一页」「下一页」翻页，或点下方的圆点。点当前声音可以切换示例朗读，或删除保存在浏览器里的录音。

原始录音保存在当前浏览器。使用家人音色时，录音随请求发送到运行原型的电脑，由本地模型生成该页的英文音频。服务器不写入原始录音或生成音频，浏览器只在当前打开的页面里缓存生成音频。

## AI Builders 网页录音试用

根目录的 Dockerfile 启动网页录音版，由 AI Builders 提供 HTTPS。手机用户可以在页面录音、试听、保存或删除。录音保存在当前浏览器，两本绘本使用示例朗读。

## 本地运行

需要 Node.js 20+。只试用示例朗读时，直接执行 `npm start`，然后打开 [http://localhost:4173](http://localhost:4173)。

使用家人音色需要 Apple Silicon Mac、可以访问 Metal 的终端、Python 3.10+，以及约 2 GB 的首次下载空间。以下命令适用于已安装 Python 3.13 的环境。

```sh
python3.13 -m venv .venv
.venv/bin/python -m pip install --upgrade pip
.venv/bin/python -m pip install -r requirements.txt
HF_HOME="$PWD/.runtime/hf" HF_HUB_DISABLE_IMPLICIT_TOKEN=1 .venv/bin/python -c 'from huggingface_hub import snapshot_download; snapshot_download("mlx-community/Qwen3-TTS-12Hz-0.6B-Base-4bit", local_dir=".runtime/model", allow_patterns=["*.json", "*.safetensors", "*.txt", "*.model", "*.tiktoken"])'
npm start
```

等终端显示语音引擎已就绪即可朗读。模型只合成项目内两本绘本的原文。 [Qwen3-TTS 模型](https://huggingface.co/mlx-community/Qwen3-TTS-12Hz-0.6B-Base-4bit) · [MLX Audio](https://pypi.org/project/mlx-audio/0.6.13/)

## 手机首次开启网页录音

手机和 Mac 连同一 Wi-Fi。浏览器需要信任本地 HTTPS 证书才能调用麦克风。 [浏览器麦克风访问条件](https://developer.mozilla.org/en-US/docs/Web/API/MediaDevices/getUserMedia)

1. iPhone 用隔空投送接收 Mac 生成的 `一起读-本地录音.mobileconfig`。在「设置」里点「已下载描述文件」并安装，再到「通用」→「关于本机」→「证书信任设置」，开启「一起读本地录音」的信任。 [安装描述文件](https://support.apple.com/zh-cn/102400) · [信任证书](https://support.apple.com/zh-cn/102390)
2. Android 用受信任的文件传输方式接收 `一起读-本地录音.cer`，在系统设置中安装为 CA 证书。菜单名因机型而异。 [Android 证书安装指引](https://support.google.com/pixelphone/answer/2844832)
3. 打开终端打印的「同一 Wi-Fi 网页录音」链接，点「开始录音」，并在浏览器提示时允许麦克风。旧的 HTTP 链接中也可以从「开启网页录音」跳到这个入口。

在新的 Mac 或 Wi-Fi 上，可用实际的局域网 IP 重新准备证书。下面的地址仅作示例。

```sh
node setup-local-https.mjs 192.168.1.20
HOST=0.0.0.0 npm start
```

描述文件和证书保存在 `.runtime/local-https/`。iPhone 上试用结束后，可在「设置」→「通用」→「VPN 与设备管理」移除「一起读本地录音」描述文件。 [移除描述文件](https://support.apple.com/zh-cn/guide/iphone/iph6c493b19/ios)

## 插画

[插画目录](public/art/)内的插画通过内置 ImageGen 生成，再裁切和压缩为网页用的 WebP。首页插画是奶奶和孩子坐在紫色调窗边共读的水粉画。《A Kite for Bao》是小熊和奶奶在风里放红风筝的四幕故事。《The Moonlight Seed》是戴黄围巾的小兔找种子、浇水、等待种子发芽和看花开的四幕故事。两本书采用纸张质感的水粉和彩铅插画，画面不带文字。
