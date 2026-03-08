# Xiangqi Web

一个可公开部署的在线中国象棋（象棋）Web 应用，支持：

- 用户注册/登录
- 人机对战（小白 / 爱好者 / 大师）
- 多人房间对战与观战
- 步时设置（双方同意后生效）
- 悔棋、认输、将军/将死判定

## 许可证

本项目采用 **MIT License**，见 [LICENSE](./LICENSE)。

## 技术栈

- Node.js
- Express
- Socket.IO
- SQLite3

## 本地运行

### 1) 安装依赖

```bash
cd xiangqi-web
npm install
```

### 2) 启动服务

```bash
npm start
```

默认监听：`0.0.0.0:33221`

你也可以通过环境变量修改端口：

```bash
PORT=8080 npm start
```

## 脚本管理（Linux）

项目内置了三份脚本：

```bash
./start.sh    # 后台启动（写入 server.pid）
./stop.sh     # 停止服务
./restart.sh  # 重启服务
```

## 安全说明

- 密码使用 `bcryptjs` 哈希存储（非明文）
- 若旧库中存在明文密码，用户首次登录成功后会自动升级为哈希

## 发布到 GitHub 前建议

请确认以下文件不会进入仓库：

- `node_modules/`
- `data.db`
- `server.pid`
- `server.log`

以上已在 `.gitignore` 中配置。

## 免责声明

本项目按 "AS IS" 提供，不附带任何明示或暗示担保。
