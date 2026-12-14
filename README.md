<div align="center">

# 市场沙盘 · Market Sandbox

**一座由大模型自己运转的小镇：董事开会、经理经营、居民上班买股票、记者写新闻，价格全靠撮合涌现。**

*A small town run entirely by LLM agents — boards vote, managers run companies, residents trade stocks, reporters file stories. No price feed: every price comes out of a real order book.*

<img src="docs/town.jpg" width="820" alt="像素小城：一百多个 AI 角色在镇上上班、开会、买卖股票">

<br><br>

<a href="https://nuomii.top/town/"><img alt="▶ 在线看（免登录）" src="https://img.shields.io/badge/%E2%96%B6_%E5%9C%A8%E7%BA%BF%E7%9C%8B-nuomii.top%2Ftown-7c5cff?style=for-the-badge" height="40"></a>

[▶ 在线看（免登录）](https://nuomii.top/town/) · [怎么在本机打开](#在本机打开网页演示) · [内核](#java-内核) · [跑一次新的小镇](#跑一次新的小镇)

</div>

---

## 这是什么

小镇里有 8 家公司（含一家银行）、100 户居民、一家基金和 8 个编辑部。每个董事、经理、居民、基金经理、记者都由一个大模型扮演，各自只能看到自己该看到的东西：

- **公司**：董事会投票任命经理、批预算和分红；经理排产、签约、招人，每期出财报。
- **居民**：上班领工资、还房贷、看新闻和公告，自己决定买什么、挂什么价。
- **交易所**：连续竞价 + 集合竞价，价格优先、时间优先；开市第一天按每股净资产上市。
- **媒体和广场**：记者采访、写稿，只有公司章程和采访原话能当信源；广场上允许传闻。
- **银行**：复式记账，房贷每户单独计提风险。

Java 内核负责撮合、记账和推进时间。每一个决定、成交和现金变动都写进只能追加的事件日志，任何时刻的状态都能从日志逐帧重算出来；每一帧都核对全镇现金总额不变、银行账平。

网页把一次真实运行回放出来：

| 像素小城：跟着人看他在干什么 | 上帝视角：行情、盘口和每个人的账户 |
|---|---|
| <img src="docs/town.jpg" alt="像素小城"> | <img src="docs/god.jpg" alt="上帝视角"> |
| **数据分析：收益、交易频率和打分排行** | **董事会：每张票都带着他当时的理由** |
| <img src="docs/analysis.jpg" alt="数据分析"> | <img src="docs/board_meeting.jpg" alt="董事会投票"> |

仓库里带的是第九版完整运行：小镇过了 37 天（经营 35 天 + 开市），模型一共做了 7000 多次决定，花费约 17 元。用到的模型有 DeepSeek、千问 4（本地）、GLM、Kimi、MiMo、GPT-5 nano/mini 等，按角色分配。

## 在本机打开网页演示

```bash
cd web
python3 -m http.server 8000
# 浏览器打开 http://localhost:8000/
```

也可以直接双击 `web/index.html`（片头会退回 720p 的 mp4）。顶栏可以在 **小镇 / 股市 · 上帝视角 / 经营 / 数据分析** 之间切换，两边互跳时会带上当前时间和人物。

片头用 HLS 自适应清晰度：标题页先测网速、预加载前几秒，播放时按网速和屏幕逐段升降档，浏览器支持 HEVC 时用码率减半的 HEVC 版。仓库里只带到 1080p，[在线版](https://nuomii.top/town/) 有 1440p 和 4K。

## Java 内核

`kernel/` 是交易所和世界的全部代码：主代码 334 个文件、约 17.7 万行，JUnit 测试约 3000 项。需要 JDK 17。

```bash
cd kernel
./mvnw test                                    # 全部测试
./mvnw compile exec:java                       # 本机工作台 http://127.0.0.1:18080/
```

几个值得看的地方：

- **订单簿**：`TreeMap<BigDecimal, ArrayDeque<Order>>`，买盘降序、卖盘升序，`firstEntry()` 就是最优价；同价位先进先出；另有按订单号的索引用来撤单。金额全用 `BigDecimal`。
- **事件日志**：世界只有一条写线程，按“下一件事到期的时刻”推进；状态从日志重算，重开存档时逐帧校验。
- **角色视图**：每个人只拿到自己有权看的资料、账户和公告，提示词由内核按权限拼出来。
- **并发**：调用模型的线程池大小、各场景（交易、治理、媒体）的并发上限都可以在启动时设置；状态只由单写线程修改。

设计文档在 `kernel/docs/`。

## 跑一次新的小镇

`tools/` 是我们做实验用的运行器和网关（Python 3）：

| 文件 | 作用 |
|---|---|
| `run_native.py` | 启动世界 + 网关，按时间推进，结束时导出 |
| `gateway.py` | 模型网关：按角色分配模型、合并发问、超时先回“还在想”、记花费和上限 |
| `agentloop.py` / `opsloop.py` / `govloop.py` / `medialoop.py` | 居民、经营、董事会、编辑部各自的终端循环 |
| `export_run.py` / `build_combined.py` | 把运行日志导出成网页数据、打包网页 |
| `make_intro_hls.sh` / `make_intro_hls_hevc.sh` | 把片头转成 HLS 自适应清晰度 |

```bash
bash tools/build_java.sh                        # 编译内核到 kernel/target/classes
mkdir -p ~/.market-sandbox/keys                 # 每家一个文件：deepseek_api_key、kimi_api_key、openai_api_key ……
python3 tools/run_native.py --name my-run --target-hm 35:15:00 \
  --mode world-households-100-town-loop-listing-v8 --assign config/model-assignment-town-v11.json
```

密钥目录可以用 `SANDBOX_KEY_DIR` 换位置。不配密钥时可以用 `--force mock` 跑不调模型的版本，用来核账。这些脚本是按我们自己的机器写的，换环境可能要改几处参数。

## 来历

交易内核最早来自 Java 课程的小组项目 [stock-trading-simulation](https://github.com/Liyaqing-lyq/stock-trading-simulation)，这个仓库在它的基础上加了小镇、公司经营、银行、媒体、模型网关和网页回放。

## 协议

代码用 [MIT](LICENSE) 协议。网页里的像素字体等第三方资源按各自的协议；hls.js 是 Apache-2.0（见 `web/bridge/hls-LICENSE.txt`）。

---

<div align="center">Made by Tessel Works</div>
