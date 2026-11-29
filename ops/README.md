# ops/ 开发机常驻巡检

每天在开发机（`zhenyu_dev` 的 devbox 容器，96 核，全天在线）自动做三件事，出一份网页报告：

1. **构建**：`git pull` 最新代码 → `node web/build.mjs` 出站点（失败会记进报告）。
2. **界面巡检**：把站点挂在本地静态服务上，用 headless chromium 按 7 种手机/平板尺寸打开，
   检查方向九宫格 9 格是否都在视口内、是否点得到、快捷面板有没有压住九宫格、聊天区变高后布局是否还站得住，每档留一张截图。
3. **远征跑局**：只点玩家看得见的按钮，从开局打到结算（流派/城市/难度/路线轮换），记录用时、声望、卡在哪。
4. **线上探活**：HEAD 一遍 GitHub Pages 上的站点和 mudlib 包。

5. **难度热图**（`ops/heatmap.mjs`，每天 04:30 单独跑）：把「险 1–5 × 3 流派 × 4 城」整张矩阵各打一局，
   统计每个格子的通关率、平均用时、平均声望，画成红→绿的热图，失败的局单列原因（`lost` 命用完 / `fight-stall` 敌人血 80 秒没动 /
   `fight-timeout` 打不完 / `stuck` 找不到按钮）。

报告写到 `<DATA>/runs/<时间戳>/report.html`（同一目录下有截图和 `summary.json`），`<DATA>/latest` 指向最新一次。

## 跑法

```bash
# 本地快速一轮（约 3 分钟）
node ops/nightly.mjs --mode quick

# 全量（7 种尺寸 × 2 个游戏 + 6 局远征，约 20 分钟）
node ops/nightly.mjs --mode full --loop     # 常驻：每天 03:30 一整轮
```

环境变量：`REPO`（代码，默认 `/srv/repo`）、`WWW`（构建输出，`/srv/www`）、`DATA`（产物，`/srv/data`）、
`PORT`（本地服务端口，默认 8080）、`CONCURRENCY`（并发浏览器，默认 6）、`DRIVER`（wasm 驱动目录）、
`PROD_PROXY`（探活走的代理）、`SHARE`（把报告另拷一份到内网分享目录）、`SKIP_BUILD=1`（跳过构建）。

注意：`WWW` 不能单独 bind mount（构建脚本会先 rmdir 输出目录，挂载点删不掉会 EBUSY），
要和 `repo`/`data` 一起放在同一个挂载点（`/srv`）下。

## 难度热图

```bash
node ops/heatmap.mjs                                  # 全矩阵 60 局，约 25 分钟
node ops/heatmap.mjs --styles sword --tiers 1,2 --cities city --reps 2   # 小矩阵
node ops/heatmap.mjs --loop                           # 常驻：每天 04:30（HEAT_AT=05:00 可改）
```

环境变量在 nightly 的基础上多两个：`WWW=/srv/www-heat`、`PORT=8081`（和夜巡分开，避免同时 rmSync 同一个输出目录）、
`HEAT_AT=04:30`。产物 `<DATA>/heat/<时间戳>/{heatmap.html,heatmap.json}`，`<DATA>/heat-latest` 是软链，
分享目录里是 `mud-heat-latest.html`（跳转页）和保留最近 7 轮的 `mud-heat-<时间戳>/`。

## 开发机上的部署

```bash
# 目录：/home/zhenyu/mud-ops/{repo,www,data,driver}
# 镜像：mud-ops:2（node 22 + chromium + playwright-core）
docker build -t mud-ops:2 --build-arg HTTP_PROXY=$http_proxy --build-arg HTTPS_PROXY=$https_proxy ops/

docker run -d --name mud-ops-nightly --restart unless-stopped \
  -e TZ=Asia/Shanghai -e DRIVER=/srv/driver -e PROD_PROXY=http://agent.baidu.com:8891 \
  -e http_proxy=http://agent.baidu.com:8891 -e https_proxy=http://agent.baidu.com:8891 \
  -v /home/zhenyu/mud-ops:/srv -v /home/zhenyu/share:/share \
  -v /home/zhenyu/mud-ops/repo/ops:/opt/runner/ops \
  -w /srv/repo mud-ops:2 node /opt/runner/ops/nightly.mjs --loop

# 顺手把构建产物挂成内网试玩站（http://10.54.124.145:8199/）
docker run -d --name mud-preview --restart unless-stopped -p 8199:80 \
  -v /home/zhenyu/mud-ops:/mnt:ro \
  --entrypoint sh nginx:alpine \
  -c 'sed -i "s#root   /usr/share/nginx/html;#root   /mnt/www;#" /etc/nginx/conf.d/default.conf && nginx -g "daemon off;"'
```

注意预览站要挂**父目录** `/home/zhenyu/mud-ops`（nginx 的 root 指到 `/mnt/www`）。构建时 `build.mjs` 会 `rmSync(www)` 再重建，直接挂 `www` 的话容器握着的是被删掉的旧 inode，页面会变成 403/404。

`ops` 目录是从仓库里挂进容器（`/opt/runner/ops`）的，所以改脚本只需要 push，下一轮就生效，不用重建镜像。
