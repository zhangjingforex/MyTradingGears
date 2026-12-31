# MyTradingGears

[English](README.md) | **简体中文**

一个轻量级、完全自包含的多资产金融图表与行情分析工具包，基于 **纯 Python 3 标准库** 与 **零外部依赖 HTML5 Canvas** 前端构建。

主产物 `market_charts.html` 可直接在任意现代桌面浏览器（包括 Chromebook）中通过 `file://` 打开运行，**无需后端服务器、无需 API Key、无需任何外部 JavaScript 库**，并内置 **English / 简体中文** 一键实时语言切换。

> **完整用户手册：** 请查阅 **[完整使用指南 (`docs/USER_GUIDE_zh.md`)](docs/USER_GUIDE_zh.md)**（或在图表中点击工具栏 **`?`** 图标、右键菜单 **`使用指南`** 或按 **`F1`** 直接打开），获取每项功能的分步实战示例、高清截图与动态演示视频。

---

## 核心功能

### 多资产覆盖与深度历史数据
- **加密货币（自动故障转移与异常修复）：** 支持全部 Coinbase USD 现货交易对（`BTC/USD`、`ETH/USD`、`SOL/USD`、`XRP/USD`、`DOGE/USD` 等），通过 Coinbase Exchange 实时 WebSocket 推送 + REST 历史数据按需加载（IndexedDB 本地缓存），并自动通过 Bitstamp 补全早期日线历史（`BTC/USD` 最早至 `2011-08-18`，`XRP/USD` 至 `2017-01-01`）。当主数据源不可用、卡顿或出现零成交量停滞区间时，自动无缝切换至 **Binance Vision / OKX / Kraken / Bitstamp / Binance.US** 并进行无损数据修复，同时每 30 秒探测主源健康状态以自动恢复。
- **加密指数、基准与市场情绪：** `TOTAL`、`TOTALES`、`TOTAL2`、`TOTAL2ES`、`TOTAL3`、`TOTAL3ES`、`STABLES`、市值占比指数（`BTC.D`、`ETH.D`、`SOL.D` 等）、机构及宽基基准（`CMC100`、`CMC20`、`ALTSEASON`、十大及宽基加密篮子）、DeFi TVL/DEX 交易量，以及 **加密货币 & 美股恐惧贪婪指数**。
- **美股与 ETF：** 内置 `13,280` 只美股及 ETF 目录（`us_stocks_list.csv`），实时与历史数据来自 CNBC（首次搜索时懒加载，启动极速）。
- **港股与 A 股：** 内置 `10,705` 只港股/沪深/科创/创业/北交所标的目录（`hk_cn_stocks_list.csv`），通过腾讯财经获取前复权（`qfq`）行情。
- **全球股指、大宗商品、外汇与期货：** 涵盖美、中、港、日、韩、德主要股指（如 `DJI` 最早回溯至 `1896-05-26`、`SPX` 至 `1928-01-03`）、原油/天然气/黄金/白银/铜/小麦/玉米等大宗商品及商品指数、外汇与期货；对主源缺失成交量的指数（如 `SSEC`、`CSI300`、`SPX`）自动从备用源补全成交量。
- **小时级历史缓存、分红复权与异常修复：** 向左拖拽自动加载更早小时 K 线并缓存在 IndexedDB（`tv_candles_v1`、`tv_dividends_v1`）；后台自动分红复权（`ADJ`，默认开启）；在 `≥ 1D` 周期自动检测并无损修复极端价格/成交量异常与停滞区间（图表标记可随时切换开关）。

### 图表渲染、分析与性能
- **双层合批 HTML5 Canvas 渲染器：** 将静态图表几何层（合批绘制的网格、K 线、均线、MACD、成交量、画线于 `#chart`）与交互叠加层（十字线、坐标标签、图例、悬浮提示于 `#chart-overlay`）彻底分离，实现满帧 60 FPS 丝滑跟手且零布局重排。
- **20 种 K 线周期：** `1H`、`2H`、`3H`、`4H`、`6H`、`8H`、`12H`、`1D`、`2D`、`3D`、`4D`、`1W`、`2W`、`3W`、`1M`、`2M`、`3M`、`4M`、`6M`、`1Y`（右键支持 **更小周期 / 更大周期** 快捷步进）。
- **坐标、双轴对比与界面：** 支持线性、对数（默认）及百分比坐标；**叠加对比** 自动为价差悬殊的标的启用独立双 Y 轴，避免曲线被压缩；白色高对比图表画布搭配跟随系统的浅/深色外框；面板顺序 **主图 → MACD → 成交量 → RSI → Stoch → ATR**（无成交量标的自动隐藏成交量面板）；顶部单行大图标工具栏支持自动溢出折叠。
- **均线 (MA)、MACD 与技术指标：** 支持按周期分组自定义 `MA1–MA5` 与 `MACD (12, 26, 9)`，交叉点自动绘制 `×` 标记（**当根 K 线发生的交叉以加粗蓝色高亮**）；`Fx` 菜单内置布林带、EMA 均线带、VWAP、Supertrend、RSI、Stochastic 与 ATR。
- **交互式分析弹窗：**
  - **相关性图表 (`Alt+K`)：** 任意双标的滚动 Pearson 相关系数 `r`、归一化百分比走势对比、散点与 OLS 回归，以及 6 级相关性强度标签（强/中度/弱正/负相关）。
  - **波动率图表 (`Alt+U`)：** 历史年化波动率 (HV)、Parkinson 高低波动、Wilder ATR%、多周期横向对比（`1H`–`1M`）、期限结构与收益分布。
  - **交易历史复盘 (`Alt+Y`)：** 导入并自动整理 Fidelity/通用交易 CSV（多空 FIFO 核算、自动过滤期权与货币基金、2×/3× 杠杆 ETF 自动跳转至底层标的图表、切换周期自动锚定交易区间与大号复盘弹窗）。
- **预测 K 线与 K 线详情弹窗：** 按标的独立保存 **预测 K 线**，支持可拖拽转折点的艾略特波浪（直线、驱动 5 浪、楔形、锯齿 3 浪、平台、三角形）；点击任意 K 线弹出 OHLC、涨跌幅、振幅与成交量卡片。
- **多标签、多图同屏、K 线回放与模拟交易：** 独立 URL Hash（`#BTC-USD`、`#US:AAPL`、`#SPX`）；`1×2` / `2×1` / `2×2` 多图同屏；手动与盲测随机 K 线回放及内置模拟交易系统。

### 画线与标注工具
- **专业画线与经典形态：** 趋势线、射线、平行通道（6 控制点、独立左/右延伸）、水平线、水平射线、垂直线、文本标签、笔记标记（支持任意子面板、可调字号、绑定创建周期）、价格区间、4 点目标价位测算（`top`/`left`/`right`/`break` 颈线约束）、**9 种经典形态**（左侧形态弹出菜单与 Android 画图面板：下降/上升楔形、看涨/看跌旗形、看涨/看跌三角旗、上升/下降/对称三角形，内置等幅目标位测算、可拖动突破锚点、**虚线水平目标位**与右侧价格轴标签、`目标位`/`延伸` 开关以及对称三角形向上/向下翻转）以及测距标尺。
- **层级控制与画线锁定：**
  - **画线层级（置顶 / 置底）：** 可将任意画线或笔记置于 **K 线下方**，确保实体与影线完全不被遮挡；选中时手柄自动浮于顶层方便调整。
  - **单条画线锁定（锁定 / 已锁定）：** 除左侧“锁定全部画线”外，可单独锁定任意画线或笔记（禁用拖动、样式、层级、编辑与删除，清空全部时自动保留已锁定项），解锁前绝不误改。
- **易用性增强：** 强/弱磁铁 OHLC 吸附、悬停标签 2 倍放大、单条画线周期可见性设置、删除二次确认弹窗及完整撤销/重做。

### 自选列表、笔记列表与状态持久化
- **多分组自选列表：** 内置 **自选列表**、**加密货币**（按市值降序）、**全球股指**（美/中/港/日/韩）、**大宗商品** 默认分组；支持新建/重命名/拖拽排序、1.5 倍悬停预览弹窗（当前主图不重复弹出）、右键菜单 **移至顶部 / 移至底部**（保持当前滚动位置）以及可折叠详情栏。
- **笔记列表 (`Alt+L`)：** 按标的/周期筛选并按时间排序全部笔记，一键跳转至对应标的、周期、子面板与具体 K 线。
- **便携状态持久化 (`user_state.json`)：** 通过顶部 **数据与备份** 菜单管理：
  - 纯 `file://` 模式下支持浏览器 **File System Access API** 自动保存到本地文件（*关联文件… / 新建文件… / 重新连接 / 取消关联*）与手动导入/导出。
  - 或运行可选本地服务（`serve_market_charts.py`），直接原子写入磁盘 `user_state.json`。

---

## K 线回放与模拟交易

使用历史 K 线训练盘感与交易执行——既可自选标的与日期（**手动回放**），也可在隐藏标的的随机历史片段中进行无后视偏差的 **盲测随机回放** 并配合 **模拟交易**。

![K 线回放与模拟交易动态演示](docs/replay_paper_demo.gif)

1. **手动 K 线回放：** 点击顶部 **K 线回放** 打开底部停靠控制栏（不遮挡 MACD 或成交量）→ 点击任意 K 线截断历史 → 使用 **`‹` / `›`** 单步推进或 **`播放`**（默认 `1×`，可选 `2×`/`5×`）。跨周期严格一致：先截断底层日/小时数据再聚合周/月线，切换 `1D` / `1W` / `1M` 收盘价完全一致、零未来数据泄露。
2. **盲测随机回放：** 选择标的池（`综合池`、`自选列表`、`全部 (2.4万)`、`美股`、`港/A股`、`加密货币`、`外汇/期货`、`指数`）并点击 **`随机盲测`**。程序在历史前 35%–50% 区间随机起步，隐藏标的名称、价格（起始收盘归一化为 `100.00`）与年份（日期显示为 `Mon 5/Dec` 并固定最新 K 线日期标签）。随时点击 **`揭晓标的`** 即可无缝还原真实行情与同等盈亏。
3. **内置模拟交易：** 自动在右侧打开 `$100,000` 模拟账户，支持市价/限价/止损单、权益百分比仓位、图表选价 (`⌖`) 与右键快捷挂单/设止盈止损、多 K 线按时间顺序撮合与单步回退、`1D` 专属成交标记以及胜率/盈亏比/最大回撤统计。

**1. 1D 盲测随机回放与模拟持仓、止损线、成交标记及交易记录：**
![1D 盲测回放与模拟交易](docs/blind_replay_paper_trading.png)

**2. 切换至 1W 周期（收盘价与盈亏完全一致，1D 专属标记自动隐藏）：**
![1W 多周期回放一致视图](docs/replay_multi_timeframe.png)

**3. 点击“揭晓标的”后无缝还原真实标的、日期与价格：**
![揭晓标的后的回放视图](docs/replay_revealed.png)

---

## 快速开始

### 1. 直接打开（无需服务器）
在 Chrome 或任意 Chromium 内核浏览器中通过 `file://` 直接打开 `market_charts.html` 即可使用。

### 2. 可选：启动本地自动保存服务
```bash
python3 serve_market_charts.py
```

### 2b. 独立桌面应用与一键快捷方式（ChromeOS / Linux / macOS）
像独立应用一样一键运行 MyTradingGears：自动内嵌本地自动保存服务与 SQLite 缓存、以无地址栏独立应用窗口（Chrome/Chromium `--app` 模式 + 独立配置文件）打开、自动单实例复用，并在关闭窗口时自动停止后台引擎：
```bash
python3 mytradinggears_app.py                     # 直接启动独立桌面应用
python3 desktop/install_desktop_launcher.py       # 安装一键桌面/启动器快捷方式（亦支持 python3 install_chromeos.py）
python3 desktop/install_desktop_launcher.py --uninstall
```
在 **ChromeOS (Crostini)** 中安装后，打开 **启动器 → Linux 应用 → 右键 MyTradingGears → 固定到任务栏** 即可一键启动。*（若 Crostini 内未安装 Linux Chromium，会自动回退通过 `garcon-url-handler` 在 ChromeOS 宿主浏览器中打开；可 `sudo apt install chromium` 或在 Chrome 中选择“创建快捷方式… → 作为窗口打开”以获得独立应用窗口。）*
在 `http://127.0.0.1:8765` 启动本地服务并自动将状态原子保存至 `user_state.json`（支持 `--no-open` 与 `--port <N>`）。

### 3. 修改源码或数据后重新构建
```bash
python3 build_market_charts.py
```
同时生成独立单文件 `market_charts.html` 以及中英文 HTML 用户手册（`docs/user_guide.html` 与 `docs/user_guide_zh.html`）。

### 4. 更新本地 CSV 数据集（仅需 Python 3 标准库）
```bash
python3 update_crypto_data.py                   # 更新加密指数与基准历史 CSV
python3 update_crypto_data.py --pair BTC-USD    # 可选：更新任意加密现货日线 CSV
python3 update_us_stocks.py                     # 更新美股/ETF 目录 -> us_stocks_list.csv
python3 update_hk_cn_stocks.py                  # 更新港/A股目录 -> hk_cn_stocks_list.csv
```

### 5. 运行加密货币日线策略信号 CLI
```bash
python3 crypto_signal.py                              # 默认 BTC-USD hybrid 策略 + 抄底观察
python3 crypto_signal.py -p ETH-USD SOL-USD -s all    # 多币种多策略评估
```

### 6. 运行自动化测试套件
```bash
python3 tests/test_python_suite.py    # Python 单元测试、本地服务与 Schema 校验
python3 tests/verify_chrome.py        # 无头 Chrome 端到端全功能验证
```

> **免责声明：** `crypto_signal.py` 及图表策略信号仅供研究与提醒参考，不执行实盘下单，亦不构成投资建议。

---

## 常用快捷键

| 快捷键 | 功能 |
| --- | --- |
| `/` | 打开标的搜索框 |
| `F1` | 打开用户使用指南（随当前界面语言自动打开英文/中文版） |
| `L` | 切换对数 / 线性坐标 |
| `M` | 显示 / 隐藏 MACD 面板 |
| `Alt+W` / `Alt+L` / `Alt+Y` | 切换自选列表 / 笔记列表 / 交易历史复盘面板 |
| `Alt+K` / `Alt+U` | 打开相关性图表 / 波动率图表弹窗 |
| `Alt+G` | 跳转到指定日期 |
| `Alt+T` / `Alt+E` / `Alt+C` | 趋势线 / 射线 / 平行通道 |
| `Alt+H` / `Alt+J` / `Alt+V` | 水平线 / 水平射线 / 垂直线 |
| `Alt+N` / `Alt+M` | 文本标签 / 笔记标记 |
| `Alt+P` / `Alt+R` | 价格区间 / 目标价位 |
| `Shift+拖动` | 测距标尺 |
| `Ctrl/Cmd+Z` / `Ctrl/Cmd+Y` | 撤销 / 重做画线 |
| `Esc` | 关闭菜单/取消工具/取消选价/退出回放 |
| `双击空白图表` | 重置图表视图 |

---

## 项目目录结构

| 路径 | 说明 |
| --- | --- |
| `src/` | 模块化前端源码：`src/css/`（10 个样式表）、`src/html/`（6 个模板片段）、`src/js/`（`manifest.json` 与 40 个有序 JS 模块，含 `00-core/i18n.js` 中英文国际化模块） |
| `py/` | 共享 Python 3 标准库后端：`state_schema.py`、`io_utils.py`、`http_utils.py`、`indicators.py`、`crypto_feeds.py`、`builder.py`、`guide_builder.py`、`server.py` |
| `docs/` | 中英文完整用户手册（`USER_GUIDE.md`、`USER_GUIDE_zh.md`、自动生成的 `user_guide.html` 与 `user_guide_zh.html`）及全部示例截图/动态 GIF |
| `tests/` | 自动化测试套件：`test_python_suite.py` 与 `verify_chrome.py` |
| `market_charts.html` | 预构建独立单文件图表（直接 `file://` 打开） |
| `build_market_charts.py` / `serve_market_charts.py` / `crypto_signal.py` / `update_*.py` | 构建、本地服务、信号 CLI 与数据更新入口脚本 |
| `*.csv` | 内置加密指数/基准日线种子及美股、港/A股标的目录 |

---

## 环境要求

- **图表前端：** 任意现代 Chromium 内核浏览器（File System Access API 本地自动保存需 Chrome/Edge；`localStorage` 与手动导出/导入兼容所有现代浏览器）。
- **构建、服务、更新与信号脚本：** Python 3.9+（纯标准库，无需 `pip install`）。
