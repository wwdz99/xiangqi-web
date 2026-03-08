# Xiangqi Web

![License](https://img.shields.io/badge/license-MIT-green.svg)
![Node](https://img.shields.io/badge/node-%3E%3D18-339933.svg)
![PRs Welcome](https://img.shields.io/badge/PRs-welcome-brightgreen.svg)

一个可公开部署的在线中国象棋（象棋）Web 应用。

> 支持人机对战、真人联机、观战、步时、悔棋、认输、将军/将死判定。

## 功能特性

- 用户注册 / 登录
- 人机对战（小白 / 爱好者 / 大师）
- 多人房间对战与观战
- 步时设置（双方同意后生效）
- 悔棋、认输、将军/将死判定

## 演示截图（可选）

你可以放一张项目截图到 `./docs/screenshot.png`，README 会自动展示：

```md
![Xiangqi Web Screenshot](./docs/screenshot.png)
```

## 快速开始

### 1) 安装 Node.js 环境

本项目建议使用 **Node.js 18 及以上版本**。

先检查本机是否已安装：

```bash
node -v
npm -v
```

如果未安装，可以按系统选择以下方式：

#### Ubuntu / Debian

```bash
sudo apt update
sudo apt install -y nodejs npm
```

如果你希望安装更新版本，推荐使用 [NodeSource](https://github.com/nodesource/distributions) 或 `nvm`。

#### 使用 nvm（推荐）

安装 nvm 后执行：

```bash
nvm install 18
nvm use 18
```

#### Windows

到 Node.js 官网下载安装包：

- <https://nodejs.org/>

安装完成后重新打开终端，再执行：

```bash
node -v
npm -v
```

### 2) 安装项目依赖

```bash
cd xiangqi-web
npm install
```

### 3) 启动服务

```bash
npm start
```

默认监听：`0.0.0.0:33221`

你也可以通过环境变量修改端口：

```bash
PORT=8080 npm start
```

## 运行脚本（Linux）

```bash
./start.sh    # 后台启动（写入 server.pid）
./stop.sh     # 停止服务
./restart.sh  # 重启服务
```

## 一键部署思路（VPS 推荐）

### 方案 A：Node + PM2

已提供 `ecosystem.config.js`：

```bash
npm i -g pm2
pm2 start ecosystem.config.js
pm2 save
pm2 startup
```

### 方案 B：Nginx 反向代理（支持 WebSocket）

仓库已提供模板：

- `deploy/nginx-xiangqi.conf`

把其中 `your_domain.com` 改成你的域名后启用即可。

## 安全说明

- 密码使用 `bcryptjs` 哈希存储（非明文）
- 若旧库中存在明文密码，用户首次登录成功后会自动升级为哈希

## .gitignore 已覆盖

以下文件默认不会进入仓库：

- `node_modules/`
- `data.db`
- `server.pid`
- `server.log`
- `*.tgz`

## License

本项目采用 **MIT License**，见 [LICENSE](./LICENSE)。

## 贡献

欢迎 Issue / PR：

1. Fork 本仓库
2. 新建分支
3. 提交变更
4. 发起 Pull Request

## 免责声明

本项目按 "AS IS" 提供，不附带任何明示或暗示担保。
