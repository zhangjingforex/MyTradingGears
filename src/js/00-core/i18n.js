  // --- Runtime Internationalization (English / 简体中文) ---
  let uiLang = lsGet("tv.lang", "en") === "zh" ? "zh" : "en";
  function isZh() { return uiLang === "zh"; }

  const ZH_EXACT = {
    // Header & Toolbar
    "Multi-Chart View": "多图表视图",
    "All": "全部",
    "Crypto": "加密货币",
    "US": "美股",
    "HK": "港股",
    "CN": "A股",
    "FX": "外汇",
    "Commodities": "大宗商品",
    "Futures": "期货",
    "Indices": "指数",
    "Stock Indices": "全球股指",
    "Chart Type": "图表样式",
    "Hollow Candles": "空心K线",
    "Candles": "实心K线",
    "Heikin-Ashi": "平均K线 (HA)",
    "Bars (OHLC)": "美国线 (OHLC)",
    "Line": "折线图",
    "Area": "面积图",
    "Baseline": "基准线",
    "Projected Candles": "预测K线",
    "On": "开启",
    "Off": "关闭",
    "Bars": "K线数",
    "Target price": "目标价格",
    "Current": "当前价",
    "Wave form": "波浪形态",
    "Straight": "直线趋势",
    "Impulse 1\u20135": "驱动5浪 (1-5)",
    "Diagonal 1\u20135": "引导/终结楔形",
    "Zigzag A\u2013C": "锯齿3浪 (A-C)",
    "Flat A\u2013C": "平台3浪 (A-C)",
    "Triangle A\u2013E": "三角形 (A-E)",
    "Turning points": "转折点",
    "Reset pts": "重置点位",
    "Drag handles on chart or edit below": "在图表上拖动圆点或在下方编辑",
    "Drag 1\u20134 on chart or edit below (start & 5 fixed)": "拖动图表上的 1-4 号点或在下方编辑（起点与终点固定）",
    "Drag A\u2013B on chart or edit below (start & C fixed)": "拖动图表上的 A-B 点或在下方编辑（起点与 C 固定）",
    "Bar": "K线",
    "Price": "价格",
    "Reset to default": "恢复默认",
    "Correlation": "相关性图表",
    "Bar Replay": "K线回放",
    "MA Periods": "均线周期 (MA)",
    "Reset all timeframes": "重置全部周期",
    "Trading History": "交易历史复盘",
    "Compare / Overlay": "叠加对比",
    "Separate scales": "独立坐标轴",
    "Same % scale": "统一百分比",
    "Volatility Chart": "波动率图表",
    "Indicators (Fx)": "技术指标 (Fx)",
    "Overlays": "主图叠加",
    "Bollinger Bands": "布林带 (BOLL)",
    "EMA Ribbon": "EMA 均线带",
    "VWAP": "成交量加权均价 (VWAP)",
    "Supertrend": "超级趋势 (Supertrend)",
    "Oscillators & Panes": "副图指标与面板",
    "Volume": "成交量",
    "RSI": "相对强弱 (RSI)",
    "Stochastic": "随机指标 (KDJ/Stoch)",
    "ATR": "真实波幅 (ATR)",
    "Reset pane heights": "重置面板高度",
    "Watchlist": "自选列表",
    "Notes": "笔记",
    "Trades": "交易",
    "Paper": "模拟交易",
    "Alerts": "价格预警",
    "Signals: Off": "信号：关闭",
    "Hybrid SAR": "Hybrid SAR 策略",
    "R2 Contrarian": "R2 逆势策略",
    "S8c Long-Only": "S8c 仅做多",
    "Dip Watch": "抄底观察",
    "Chart Layout": "多图布局",
    "Single (1 \u00d7 1)": "单图 (1 × 1)",
    "Side-by-side (1 \u00d7 2)": "左右双图 (1 × 2)",
    "Stacked (2 \u00d7 1)": "上下双图 (2 × 1)",
    "Grid (2 \u00d7 2)": "四宫格 (2 × 2)",
    "Save Snapshot": "保存截图 (PNG)",
    "Data & Backup": "数据与备份",
    "Data & Backup (user_state.json)": "数据与备份 (user_state.json)",
    "Includes watchlists, notes, drawings, alerts, and chart settings.": "包含自选列表、笔记、画线、预警及图表设置。",
    "Saved in browser only": "仅保存在浏览器本地",
    "Auto-save to local file": "自动保存到本地文件",
    "Manual backup": "手动备份",
    "Export\u2026": "导出…",
    "Import\u2026": "导入…",
    "Link file\u2026": "关联文件…",
    "New file\u2026": "新建文件…",
    "Reconnect": "重新连接",
    "Unlink": "取消关联",
    "Fullscreen": "全屏显示",
    "User Guide": "使用指南",
    "Syncing": "同步中",
    "Live": "实时",
    "Paused": "已暂停",
    "Snapshot": "快照",
    "After-Hrs": "盘后",
    "Pre-Mkt": "盘前",
    "Closed": "休市",
    "Offline": "离线",

    // Draw bar & Notes
    "Edit": "编辑",
    "Alert": "提醒",
    "Note Alerts": "笔记提醒",
    "Default 11:00 AM": "默认 11:00",
    "No alerts set": "暂未设置提醒",
    "Upcoming": "待提醒",
    "Due": "已到时",
    "Done": "已确认",
    "Dismiss": "确认",
    "Alert \u2191": "按提醒 ↑",
    "By Alert": "按提醒排序",
    "Set alert\u2026": "设置提醒…",
    "Set note alerts (default 11:00 AM)": "设置笔记提醒（默认 11:00）",
    "Add alert for this note": "为该笔记添加提醒",
    "Alert already exists for that time": "该时间的提醒已存在",
    "Please pick a valid alert date and time": "请选择有效的提醒日期与时间",
    "Note alert added": "已添加笔记提醒",
    "Note alert removed": "已移除笔记提醒",
    "Note alert dismissed": "已确认笔记提醒",
    "Note is locked \u2014 unlock to change alerts": "笔记已锁定 — 请先解锁后再修改提醒",
    "Ext": "延伸",
    "Ext L": "左延",
    "Ext R": "右延",
    "All TF": "全部周期",
    "Visibility on Timeframes": "周期可见性",
    "Front": "置顶",
    "Behind": "置底",
    "Lock": "锁定",
    "Locked": "已锁定",
    "Clone": "复制",
    "Del": "删除",
    "Delete": "删除",
    "Cancel": "取消",
    "Save": "保存",
    "Remove": "移除",
    "Remove all": "全部移除",
    "Remove unlocked": "移除未锁定项",
    "Ctrl+Enter to save \u00b7 Esc to cancel": "Ctrl+Enter 保存 · Esc 取消",
    "REPLAY": "回放中",
    "BLIND REPLAY": "盲测回放",

    // Replay bar
    "Click a bar\u2026": "请点击一根K线…",
    "Play": "播放",
    "Pause": "暂停",
    "Jump": "跳转",
    "Mix": "综合池",
    "All (24k)": "全部 (2.4万)",
    "HK/CN": "港/A股",
    "FX/Fut": "外汇/期货",
    "Random": "随机盲测",
    "Reveal": "揭晓标的",
    "Exit": "退出",

    // Side panel: Watchlist, Notes, Trades, Paper, Alerts
    "+ Add current": "+ 添加当前",
    "\u2713 In list": "✓ 已在列表",
    "Details": "详情",
    "Refresh": "刷新",
    "Symbol": "标的",
    "Last": "最新价",
    "Chg%": "涨跌幅",
    "WATCHLISTS": "自选分组",
    "+ New watchlist\u2026": "+ 新建分组…",
    "Rename": "重命名",
    "Font size": "字体大小",
    "Show Alerts tab": "显示预警标签页",
    "All timeframes": "全部周期",
    "Clear": "清除",
    "Newest \u2193": "最新 ↓",
    "Oldest \u2191": "最早 ↑",
    "+ Add": "+ 添加",
    "No notes yet. Click \"+ Add\" or press Alt+M to place a note marker on any chart panel.": "暂无笔记。点击“+ 添加”或按 Alt+M 在任意图表面板上放置笔记标记。",
    "No notes match the current filter.": "没有符合当前筛选条件的笔记。",
    "Import CSV\u2026": "导入 CSV…",
    "Net P&L": "净盈亏",
    "Win Rate": "胜率",
    "Profit Factor": "盈亏比",
    "Wins": "盈利",
    "Losses": "亏损",
    "Open": "持仓中",
    "Close": "平仓",
    "Profit": "盈亏",
    "Newest": "最新优先",
    "Oldest": "最早优先",
    "Best $": "盈利最多",
    "Worst $": "亏损最多",
    "Best %": "涨幅最高",
    "Worst %": "跌幅最大",
    "Reset": "重置",
    "Paper Account": "模拟账户",
    "Start $": "初始资金 $",
    "Equity": "总权益",
    "Available": "可用资金",
    "Unrealized": "浮动盈亏",
    "Realized": "已实现盈亏",
    "Order Ticket": "下单面板",
    "Market": "市价单",
    "Limit": "限价单",
    "Stop": "止损/突破单",
    "Limit Price": "限价",
    "Stop Price": "触发价",
    "Stop Loss (opt)": "止损价 (可选)",
    "Take Profit (opt)": "止盈价 (可选)",
    "Buy / Long": "买入 / 做多",
    "Sell / Short": "卖出 / 做空",
    "Position SL": "持仓止损",
    "Position TP": "持仓止盈",
    "Set": "设置",
    "Close 50%": "平仓 50%",
    "Close All": "全部平仓",
    "Reverse": "一键反手",
    "Cancel All": "全部撤单",
    "Crossing": "穿越",
    "Crossing Up": "向上突破",
    "Crossing Down": "向下跌破",
    "Sound": "提示音",
    "Muted": "已静音",
    "Create": "创建预警",
    "No alerts yet. Create one above or right-click the chart.": "暂无价格预警。可在上方创建或在图表上右键添加。",

    // Candle popup
    "Change": "涨跌",
    "OPEN": "开盘",
    "HIGH": "最高",
    "LOW": "最低",
    "CLOSE": "收盘",
    "High": "最高",
    "Low": "最低",
    "EST": "预测",

    // Status bar
    "Go to\u2026": "跳转日期…",
    "Go": "跳转",
    "ADJ": "复权",
    "Lin": "线性",
    "Log": "对数",
    "Shift+drag measure": "Shift+拖动测距",
    "Right-click menu": "右键菜单",
    "Double-click to reset": "双击重置视图",
    "/ symbol": "/ 搜索标的",
    "L log": "L 对数",
    "M MACD": "M MACD",
    "Extreme outlier wick clipped": "已裁剪极端异常影线",

    // Magnet menu
    "Weak Magnet": "弱磁铁模式",
    "Snap when close to OHLC (18 px)": "靠近 K 线 OHLC (18px) 时自动吸附",
    "Strong Magnet": "强磁铁模式",
    "Always snap to nearest OHLC": "始终吸附到最近的 OHLC 价格",
    "Free cursor placement": "自由光标定位",

    // Context menu & Confirmations
    "Smaller Timeframe": "更小周期",
    "Larger Timeframe": "更大周期",
    "Lock drawing": "锁定画线",
    "Unlock drawing": "解锁画线",
    "Lock note": "锁定笔记",
    "Unlock note": "解锁笔记",
    "Send behind bars": "置于K线下方",
    "Bring on top of bars": "置于K线上方",
    "View note": "查看笔记",
    "Edit note\u2026": "编辑笔记…",
    "Visibility on timeframes\u2026": "周期可见性设置…",
    "Delete drawing": "删除画线",
    "Delete note": "删除笔记",
    "Reveal hidden symbol": "揭晓隐藏标的",
    "Reset price scale (Auto)": "重置价格轴 (自动)",
    "Reset chart view": "重置图表视图",
    "Move to top": "移至顶部",
    "Move to bottom": "移至底部",
    "Delete drawing?": "确认删除画线？",
    "Delete note?": "确认删除笔记？",
    "Delete text label?": "确认删除文本标签？",
    "Delete alert?": "确认删除预警？",
    "Remove all drawings?": "确认移除全部画线？",
    "Remove unlocked drawings?": "确认移除未锁定的画线？",
    "Remove from watchlist?": "确认从自选列表移除？",
    "Remove comparison?": "确认移除对比标的？",
    "Confirm removal": "确认移除",

    // Correlation & Volatility Modals
    "Export PNG": "导出 PNG",
    "TF": "周期",
    "Window": "滚动窗口",
    "Mode": "模式",
    "Returns": "收益率",
    "Range": "时间范围",
    "Overall r": "整体相关系数 r",
    "Visible range": "当前可见区间",
    "R\u00b2 (Fit)": "拟合优度 R²",
    "Explained variance": "方差解释比例",
    "Beta (A vs B)": "贝塔系数 (A 对 B)",
    "OLS slope": "回归斜率",
    "Rolling Min / Avg / Max": "滚动 最小 / 均值 / 最大",
    "Visible rolling range": "可见区间滚动范围",
    "Same-Dir Bars": "同向K线占比",
    "Directional agreement": "涨跌方向一致率",
    "Latest": "最新值",
    "Loading historical data\u2026": "正在加载历史数据…",
    "Volatility": "波动率分析",
    "Metric": "指标",
    "HV (Ann%)": "历史波动率 (年化%)",
    "Parkinson": "Parkinson 高低波动",
    "ATR%": "ATR 百分比",
    "Annualized": "年化波动",
    "Percentile / Rank": "历史分位数",
    "Max Bar Swing": "单根最大涨跌幅",
    "Multi-TF": "多周期对比",
    "Term": "期限结构",
    "Dist": "收益分布",
    "Strong Positive": "强正相关",
    "Medium Positive": "中度正相关",
    "Weak Positive": "弱正相关",
    "Weak Negative": "弱负相关",
    "Medium Negative": "中度负相关",
    "Strong Negative": "强负相关",
    "Neutral (0.00)": "无相关性 (0.00)",
    "Neutral": "中性",
    "Insufficient data": "数据不足",
    "Extreme High": "极高波动",
    "High Volatility": "高波动",
    "Normal Volatility": "正常波动",
    "Low Volatility": "低波动",
    "Compressed (Low)": "极度收窄 (低波)",

    // Drawing types
    "Trendline": "趋势线",
    "Ray": "射线",
    "Parallel Channel": "平行通道",
    "Horizontal Line": "水平线",
    "Horizontal Ray": "水平射线",
    "Vertical Line": "垂直线",
    "Text Label": "文本标签",
    "Note Marker": "笔记标记",
    "Price Range": "价格区间",
    "Price Target": "目标价位",

    // Watchlist details stats
    "52W High": "52周最高",
    "52W Low": "52周最低",
    "Prev Close": "昨收",
    "Rel Vol (20)": "20日量比",
    "RSI (14)": "RSI (14)",
    "ATR (14)": "ATR (14)",

    // Placeholders
    "Search crypto, stocks, commodities, indices (BTC, AAPL, Oil, Gold, BCOM, SPX\u2026)": "搜索加密货币、美/港/A股、商品、指数 (如 BTC, AAPL, Gold, SPX…)",
    "Add symbol to compare (ETH, SPY, GC1!, DXY\u2026)": "添加对比标的 (如 ETH, SPY, GC1!, DXY…)",
    "Enter label\u2026": "输入文本标签…",
    "Write a note\u2026": "输入笔记内容…",
    "Target price": "目标价格",
    "Optional note": "可选备注",
    "Click chart or enter": "点击图表选价或手动输入",
    "SL price": "止损价",
    "TP price": "止盈价",
    "None": "无",

    // Common tooltips
    "Switch symbol or index (/)": "切换标的或指数 (/)",
    "Toggle MA1\u2013MA5": "切换 MA1–MA5 均线",
    "Configure MA periods": "设置均线周期",
    "Toggle MACD (12, 26, 9) \u00b7 M": "切换 MACD (12, 26, 9) · M",
    "Correlation chart for any two symbols (Alt+K)": "任意双标的相关性图表 (Alt+K)",
    "Bar Replay (click a bar or use Random to practice history)": "K线回放（点击任意K线或点击随机盲测练习）",
    "Trading history review (Alt+Y)": "交易历史复盘 (Alt+Y)",
    "Compare / overlay symbol (separate scales or %)": "叠加对比标的（独立坐标或百分比）",
    "Volatility chart across timeframes (Alt+U)": "多周期波动率分析图表 (Alt+U)",
    "Indicators & overlays": "技术指标与主图叠加",
    "Watchlist (Alt+W)": "自选列表 (Alt+W)",
    "Note list (Alt+L)": "笔记列表 (Alt+L)",
    "Multi-chart layout": "多图同屏布局",
    "Save chart snapshot (PNG)": "保存图表截图 (PNG)",
    "Data & backup (user_state.json)": "数据与备份 (user_state.json)",
    "Toggle fullscreen": "切换全屏",
    "User Guide & Manual (F1)": "用户手册与使用指南 (F1)",
    "Cursor / Crosshair (1 \u00b7 Esc)": "光标 / 十字线 (1 · Esc)",
    "Trendline (Alt+T)": "趋势线 (Alt+T)",
    "Ray (Alt+E)": "射线 (Alt+E)",
    "Parallel Channel (Alt+C \u00b7 3 clicks)": "平行通道 (Alt+C · 点击3次)",
    "Horizontal Line (Alt+H)": "水平线 (Alt+H)",
    "Horizontal Ray (Alt+J)": "水平射线 (Alt+J)",
    "Vertical Line (Alt+V)": "垂直线 (Alt+V)",
    "Text Label (Alt+N)": "文本标签 (Alt+N)",
    "Note Marker (Alt+M \u00b7 any panel)": "笔记标记 (Alt+M · 支持任意面板)",
    "Price Range (Alt+P)": "价格区间测算 (Alt+P)",
    "Price Target (Alt+R \u00b7 4 clicks: top, left, right, break)": "目标价位测算 (Alt+R · 依次点击 top/left/right/break)",
    "Measure / Ruler (Shift+Drag)": "测距标尺 (Shift+拖动)",
    "Lock all drawings": "锁定全部画线",
    "Hide / show drawings": "隐藏 / 显示全部画线",
    "Undo drawing (Ctrl/Cmd+Z)": "撤销画线操作 (Ctrl/Cmd+Z)",
    "Redo drawing (Ctrl/Cmd+Y)": "重做画线操作 (Ctrl/Cmd+Y)",
    "Remove all drawings for this symbol": "移除当前标的所有未锁定画线",
    "Go to date (Alt+G)": "跳转到指定日期 (Alt+G)",
    "Adjust historical prices for dividends": "开启/关闭历史分红复权",
    "Linear price scale": "线性价格坐标",
    "Logarithmic price scale (L)": "对数价格坐标 (L)",
    "Percent change from left edge": "以左边缘为基准的百分比坐标",
    "Auto-fit price axis (double-click price axis)": "自动适配价格轴（双击价格轴也可重置）",
    "Clone drawing": "复制画线",
    "Delete (Del)": "删除 (Del)",
    "Drawing is locked \u2014 unlock to delete": "画线已锁定 — 请先解锁后再删除",
    "Note is locked \u2014 unlock to edit": "笔记已锁定 — 请先解锁后再编辑",
    "Lock drawing (prevent changes until unlocked)": "锁定画线（解锁前禁止修改）",
    "Unlock drawing to allow changes": "解锁画线以允许编辑",
    "Layer: On top of candle bars \u2014 click to send behind bars": "层级：位于K线上方 — 点击移至K线下方",
    "Layer: Behind candle bars \u2014 click to bring on top of bars": "层级：位于K线下方 — 点击移至K线上方",
    "All drawings are locked \u2014 unlock them before removing": "所有画线均已锁定 — 请先解锁后再移除",
    "All drawings are locked \u2014 unlock from the left rail to remove": "全部画线已锁定 — 请在左侧工具栏解锁后再移除",
    "Drawings are currently hidden": "画线当前处于隐藏状态",
  };

  const ZH_RULES = [
    [/^Add horizontal line at (.+)$/, (_, p) => `在 ${p} 添加水平线`],
    [/^Add alert at (.+)$/, (_, p) => `在 ${p} 添加价格预警`],
    [/^Copy price \((.+)\)$/, (_, p) => `复制价格 (${p})`],
    [/^Copied (.+)$/, (_, p) => `已复制 ${p}`],
    [/^Add (.+) to "(.+)"$/, (_, s, w) => `将 ${s} 添加到“${ZH_EXACT[w] || w}”`],
    [/^Add (.+) to watchlist$/, (_, s) => `将 ${s} 添加到自选列表`],
    [/^Remove (.+) from "(.+)"$/, (_, s, w) => `从“${ZH_EXACT[w] || w}”移除 ${s}`],
    [/^Remove (.+) from watchlist$/, (_, s) => `从自选列表移除 ${s}`],
    [/^Open (.+) in new tab$/, (_, s) => `在新标签页打开 ${s}`],
    [/^Correlate with (.+)$/, (_, s) => `与 ${s} 进行相关性分析`],
    [/^Volatility chart \((.+)\)$/, (_, s) => `查看 ${s} 波动率图表`],
    [/^Paper: (Buy|Sell) (Limit|Stop) at (.+)$/, (_, side, kind, px) => `模拟交易：在 ${px} 挂${side === "Buy" ? "买入" : "卖出"}${kind === "Limit" ? "限价单" : "止损单"}`],
    [/^Paper: Set Position (SL|TP) at (.+)$/, (_, t0, px) => `模拟交易：在 ${px} 设置持仓${t0 === "SL" ? "止损" : "止盈"}`],
    [/^(.+) locked \u2014 unlock to edit or delete$/, (_, lbl) => `${ZH_EXACT[lbl] || lbl}已锁定 — 解锁后可编辑或删除`],
    [/^(.+) unlocked \(global lock is still on\)$/, (_, lbl) => `${ZH_EXACT[lbl] || lbl}已解锁（全局锁定仍处于开启状态）`],
    [/^(.+) unlocked$/, (_, lbl) => `${ZH_EXACT[lbl] || lbl}已解锁`],
    [/^(.+) sent behind candle bars$/, (_, lbl) => `${ZH_EXACT[lbl] || lbl}已移至K线下方`],
    [/^(.+) brought on top of candle bars$/, (_, lbl) => `${ZH_EXACT[lbl] || lbl}已移至K线上方`],
    [/^Drawing is locked \u2014 unlock it to (.+)$/, (_, act) => {
      const m = { edit: "编辑", delete: "删除", "change style": "修改样式", "change visibility": "修改可见性", "change layer": "修改层级", "resize text": "调整字号" };
      return `画线已锁定 — 请先解锁后再${m[act] || "操作"}`;
    }],
    [/^All drawings are locked \u2014 unlock from the left rail to (.+)$/, (_, act) => {
      const m = { edit: "编辑", delete: "删除", "change style": "修改样式", "change visibility": "修改可见性", "change layer": "修改层级", "resize text": "调整字号" };
      return `全部画线已锁定 — 请在左侧工具栏解锁后再${m[act] || "操作"}`;
    }],
    [/^(\d+) (?:anomaly|anomalies) fixed$/, (_, n) => `已修复 ${n} 处异常`],
    [/^(\d+) (?:anomaly|anomalies) \(raw\)$/, (_, n) => `${n} 处异常 (原始)`],
    [/^1 stale range fixed \((.+)\)$/, (_, tag) => `已修复 1 处停滞区间 (${tag})`],
    [/^1 stale range \((.+), raw\)$/, (_, tag) => `1 处停滞区间 (${tag}, 原始)`],
    [/^(\d+)\/(\d+) fixed$/, (_, a, b) => `已修复 ${a}/${b}`],
    [/^Anomaly repair is ON \u2014 click to show raw source data$/, () => "异常数据修复已开启 — 点击查看原始数据"],
    [/^Anomaly repair is OFF \u2014 click to fix detected data anomalies$/, () => "异常数据修复已关闭 — 点击修复检测到的数据异常"],
    [/^Some anomalies fixed \u2014 click to fix all$/, () => "部分异常已修复 — 点击修复全部"],
    [/^Jump to anomaly on chart$/, () => "跳转到图表异常位置"],
    [/^Jump to next anomaly \((\d+) detected\)$/, (_, n) => `跳转到下一处异常（共 ${n} 处）`],
    [/^Only ([0-9]+[HDWMY])$/, (_, tf) => `仅 ${tf}`],
    [/^Apply to (.+)$/, (_, grp) => `应用到 ${grp}`],
    [/^Reset ([0-9]+[HDWMY])$/, (_, tf) => `重置 ${tf}`],
    [/^Visible on all (\d+) timeframes$/, (_, n) => `在全部 ${n} 个周期可见`],
    [/^Visible on (.+) only$/, (_, tf) => `仅在 ${tf} 周期可见`],
    [/^Visible on (.+)$/, (_, rest) => `可见周期：${rest}`],
    [/^All symbols \((\d+)\)$/, (_, n) => `全部标的 (${n})`],
    [/^Current: (.+)$/, (_, s) => `当前：${s === "HIDDEN" ? "隐藏" : s}`],
    [/^(\d+) of (\d+) notes?$/, (_, a, b) => `${a} / ${b} 条笔记`],
    [/^(\d+) notes?$/, (_, n) => `${n} 条笔记`],
    [/^(\d+) trades?$/, (_, n) => `${n} 笔交易`],
    [/^(\d+) of (\d+) trades?$/, (_, a, b) => `${a} / ${b} 笔交易`],
    [/^Added (.+)$/, (_, dt) => `添加于 ${dt}`],
    [/^Note Alert: (.+)$/, (_, rest) => `笔记提醒：${rest}`],
    [/^Alert \((\d+)\)$/, (_, n) => `提醒 (${n})`],
    [/^Note Alerts \((\d+)\)$/, (_, n) => `笔记提醒 (${n})`],
    [/^Pending Orders \((\d+)\)$/, (_, n) => `当前挂单 (${n})`],
    [/^Trade History \((\d+)\)$/, (_, n) => `模拟成交记录 (${n})`],
    [/^Rolling r \((\d+)\)$/, (_, w) => `滚动相关系数 r (${w})`],
    [/^Current (HV|Parkinson|ATR%) \((\d+)\)$/, (_, m, w) => `当前 ${m} (${w})`],
    [/^Price Target \u00b7 (\d)\/4: Click "(.+)"$/, (_, step, name) => `目标价位 · ${step}/4：点击“${name}”`],
    [/^Remove this note from (.+) \((.+)\)\?$/, (_, sym, meta) => `确认移除 ${sym} (${meta}) 的这条笔记？`],
    [/^Remove this (.+) from (.+)\?$/, (_, typ, sym) => `确认从 ${sym} 移除此${ZH_EXACT[typ] || typ}？`],
    [/^Remove all (\d+) drawings?(.*?) from (.+)\?$/, (_, n, suf, sym) => `确认移除 ${sym} 的全部 ${n} 个画线${suf ? "（含笔记）" : ""}？`],
    [/^Remove (\d+) unlocked drawings?(.*?) from (.+)\? \((\d+) locked drawings? will be kept\.\)$/, (_, n, suf, sym, lk) => `确认移除 ${sym} 的 ${n} 个未锁定画线${suf ? "（含笔记）" : ""}？（将保留 ${lk} 个已锁定画线）`],
    [/^Remove (.+) from the chart comparison\?$/, (_, sym) => `确认从图表对比中移除 ${sym}？`],
    [/^Remove alert: (.+)\?$/, (_, desc) => `确认删除预警：${desc}？`],
    [/^Rename "(.+)"\u2026$/, (_, name) => `重命名“${ZH_EXACT[name] || name}”…`],
    [/^More tools \((\d+)\)$/, (_, n) => `更多工具 (${n})`],
    [/^Saved (.+)$/, (_, f) => `已保存 ${f}`],
    [/^Auto-saving to (.+)$/, (_, f) => `自动保存到 ${f}`],
    [/^Auto-saved to (.+)$/, (_, f) => `已自动保存到 ${f}`],
    [/^Reconnect (.+)$/, (_, f) => `重新连接 ${f}`],
    [/^Server disconnected \(browser only\)$/, () => "本地服务已断开（仅浏览器本地保存）"],
    [/^Auto-save paused \(browser only\)$/, () => "自动保存已暂停（仅浏览器本地保存）"],
    [/^Data & backup \(user_state\.json\) \u00b7 (.+)$/, (_, st) => `数据与备份 (user_state.json) · ${t(st)}`],
    [/^(.+) \u00b7 Details$/, (_, s) => `${s === "Blind Replay" ? "盲测回放" : s} · 详情`],
    [/^Connected to local server \((.+)\)$/, (_, f) => `已连接本地服务 (${f})`],
    [/^Linked file disconnected \((.+)\)$/, (_, f) => `本地文件已断开 (${f})`],
    [/^Imported (\d+) sanitized trades \((\d+) closed\)$/, (_, tot, cls) => `已导入 ${tot} 笔整理后的交易（${cls} 笔已平仓）`],
    [/^(\d+) bars \u00b7 flat \(0%\)$/, (_, n) => `${n} 根K线 · 持平 (0%)`],
    [/^BLIND REPLAY \u00b7 (.+)$/, (_, dt) => `盲测回放 · ${dt}`],
    [/^REPLAY \u00b7 (.+)$/, (_, dt) => `K线回放 · ${dt}`],
    [/^View (.+)$/, (_, s) => `查看 ${s}`],
    [/^(.+) \u00b7 DETAILS$/, (_, s) => `${s} · 详情`],
    [/^PROJECTED \u00b7 (.+)$/, (_, s) => `预测K线 · ${s}`],
    [/^Chart: (.+)$/, (_, s) => `当前图表：${s}`],
    [/^Active \(tab open\)$/, () => "监控中（标签页打开时生效）"],
    [/^Triggered (.+)$/, (_, tm) => `已触发 ${tm}`],
  ];

  function t(str) {
    if (!isZh() || typeof str !== "string" || !str) return str;
    const exact = ZH_EXACT[str];
    if (exact !== undefined) return exact;
    for (let i = 0; i < ZH_RULES.length; i++) {
      const m = str.match(ZH_RULES[i][0]);
      if (m) return ZH_RULES[i][1](...m);
    }
    return str;
  }

  function translateTextNodeEl(el) {
    if (!el || el.nodeType !== 1) return;
    // Skip elements containing child elements (translate only leaf text elements)
    if (el.childElementCount > 0) return;
    if (el.dataset.i18nEn === undefined) {
      const cur = el.textContent;
      if (!cur || !cur.trim()) return;
      el.dataset.i18nEn = cur;
    }
    const en = el.dataset.i18nEn;
    el.textContent = isZh() ? t(en) : en;
  }

  function translateAttr(el, attr, dataKey) {
    if (!el || !el.hasAttribute(attr)) return;
    if (el.dataset[dataKey] === undefined) {
      el.dataset[dataKey] = el.getAttribute(attr) || "";
    }
    const en = el.dataset[dataKey];
    el.setAttribute(attr, isZh() ? t(en) : en);
  }

  const DYNAMIC_SKIP_IDS = new Set([
    "sym-label", "live-label", "readout", "hint", "tz-meta", "sb-clock",
    "anom-pill-dot", "anom-pill-lbl", "db-vis", "db-layer-lbl", "db-lock-lbl",
    "db-fs-val", "note-pop-meta", "note-fs-val", "note-pop-lock-lbl", "note-pop-alert-lbl", "note-al-title",
    "rp-date", "rp-play", "rp-badge", "wl-sel-name", "wl-add-btn", "stats-title",
    "nl-count", "nl-sort-btn", "nl-tab-cnt", "th-tab-cnt", "th-count", "th-san-bar",
    "th-sum-pnl", "th-sum-wr", "th-sum-cnt", "th-sum-pf", "pt-eq", "pt-eq-pct",
    "pt-avail", "pt-used", "pt-unrl", "pt-real", "pt-mark-lbl", "pt-est-usd",
    "pt-buy-px", "pt-sell-px", "pt-pos-badge", "pt-pos-qty", "pt-pos-pnl",
    "pt-pos-avg", "pt-pos-val", "pt-orders-title", "pt-hist-title",
    "corr-sym-a-lbl", "corr-sym-b-lbl", "corr-badge", "corr-meta", "corr-st-roll-k",
    "corr-st-roll-v", "corr-st-roll-s", "corr-st-all-v", "corr-st-r2-v",
    "corr-st-beta-k", "corr-st-beta-v", "corr-st-rng-v", "corr-st-agr-v",
    "vol-sym-lbl", "vol-badge", "vol-meta", "vol-st-cur-k", "vol-st-cur-v",
    "proj-pop-hdr", "proj-toggle-txt", "proj-wave-hint", "proj-meta",
    "ma-apply-grp-btn", "ma-reset-tf-btn", "ma-meta", "ma-custom-cnt",
    "db-vp-only", "db-vp-below", "db-vp-above", "db-vis-meta",
    "cp-dt", "cp-tf", "cp-chg-v", "cp-o", "cp-h", "cp-l", "cp-c", "cp-meta",
    "th-pop-sym", "th-pop-badge", "th-pop-desc", "th-pop-proxy-lbl",
    "th-pop-proxy-btn", "th-pop-open-px", "th-pop-open-dt", "th-pop-close-px",
    "th-pop-close-dt", "th-pop-pnl", "th-pop-pnl-pct", "th-pop-meta",
    "lang-btn-short", "lang-btn-lbl", "state-sync-row",
  ]);

  function applyI18nToDom(root = document) {
    if (!root) return;
    const nodes = root.querySelectorAll(
      "button, option, label, span, div.pop-hdr, div.stats-title, div.corr-overlay, div.state-pop-desc, div.proj-pts-hint, div.sym-empty, div.pt-empty, .split-title, .wl-cols span, .proj-pts-cols span, .cp-k, .th-pop-k, .th-stat-k, .pt-stat-k, .corr-stat-k, .corr-stat-sub, .corr-title, .corr-lbl, .proj-lbl, .pt-hdr span"
    );
    for (let i = 0; i < nodes.length; i++) {
      const el = nodes[i];
      if (el.id && DYNAMIC_SKIP_IDS.has(el.id)) continue;
      if (el.closest && el.closest("#state-sync-row, #wl-list, #nl-list, #th-list, #al-list, #compare-pills, #ma-legend")) continue;
      if (el.childElementCount === 0) translateTextNodeEl(el);
      else if (el.tagName === "LABEL" || el.tagName === "BUTTON") {
        // Translate direct text nodes inside <label><input ...>Text</label> or <button>Notes<span>1</span></button>
        for (const ch of el.childNodes) {
          if (ch.nodeType === 3 && ch.nodeValue && ch.nodeValue.trim()) {
            if (ch._i18nEn === undefined) ch._i18nEn = ch.nodeValue;
            const en = ch._i18nEn;
            const tr = isZh() ? t(en.trim()) : en.trim();
            const lead = en.match(/^\s*/)[0];
            const trail = en.match(/\s*$/)[0];
            ch.nodeValue = lead + tr + trail;
          }
        }
      }
    }
    const withTitle = root.querySelectorAll("[title]");
    for (let i = 0; i < withTitle.length; i++) {
      if (withTitle[i].id === "lang-btn") continue;
      translateAttr(withTitle[i], "title", "i18nTitleEn");
    }
    const withPh = root.querySelectorAll("[placeholder]");
    for (let i = 0; i < withPh.length; i++) {
      translateAttr(withPh[i], "placeholder", "i18nPhEn");
    }
  }

  function syncLangBtnUi() {
    document.documentElement.lang = isZh() ? "zh-CN" : "en";
    if (langBtn) {
      langBtn.classList.toggle("active", isZh());
      langBtn.setAttribute("aria-pressed", String(isZh()));
      langBtn.title = isZh()
        ? "当前语言：简体中文 · 点击切换为 English"
        : "Language: English · Click to switch to 简体中文";
    }
    if (langBtnShort) langBtnShort.textContent = isZh() ? "中" : "EN";
    if (langBtnLbl) langBtnLbl.textContent = isZh() ? "语言：English" : "Language: 简体中文";
  }

  let _onLangChanged = null;
  function setUiLang(nextLang, persist = true) {
    const norm = nextLang === "zh" ? "zh" : "en";
    const changed = norm !== uiLang;
    uiLang = norm;
    if (persist && changed) lsSet("tv.lang", uiLang);
    syncLangBtnUi();
    applyI18nToDom(document);
    if (typeof _onLangChanged === "function") _onLangChanged();
  }
