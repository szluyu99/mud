# 巡检 / 自动跑局用的运行环境：node 22 + 无头 Chromium。
# 只给开发机上的常驻任务用，不参与站点构建。
FROM registry-mirror.baidu-int.com/library/node:22-bookworm-slim

ENV DEBIAN_FRONTEND=noninteractive \
    PLAYWRIGHT_BROWSERS_PATH=/ms-playwright \
    NODE_ENV=production

RUN apt-get update && apt-get install -y --no-install-recommends \
      ca-certificates fonts-noto-cjk tzdata unzip curl git \
    && rm -rf /var/lib/apt/lists/* \
    && ln -sf /usr/share/zoneinfo/Asia/Shanghai /etc/localtime

WORKDIR /opt/runner
# playwright-core 的版本要和镜像里的浏览器一致；build.sh 会按 lock 文件安装
COPY package.json /opt/runner/package.json
RUN npm install --omit=dev --no-audit --no-fund \
    && npx playwright-core install --with-deps chromium \
    && npx playwright-core install chromium

# ops 代码不烤进镜像：运行时常驻容器把仓库里的 ops 挂到 /opt/runner/ops，
# 这样改脚本只要 push，下一轮就生效（不需要重建镜像）。
CMD ["node", "/opt/runner/ops/nightly.mjs"]
