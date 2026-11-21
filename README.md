# 城商行进度看板

124 家中国城市商业银行的区域财报可视化，以及政策、合规、财报、IT 投入、招聘、标书、案例七类最新公开情报。

- 前端：纯静态 HTML / CSS / JavaScript，ECharts v5 中国地图与图表
- 数据：`frontend/data/*.json`，由 `scripts/build_data.py` 生成
- 部署：GitHub Actions → Cloudflare Pages（`city-bank-dashboard`）

## 看板内容

### 总览

- 124 家城商行核心指标：总资产、营收、净利润、加权不良率、2026 年罚单、公开情报
- 中国地图：按省份切换总资产 / 净利润 / 机构数 / 情报数 / 罚单，点击省份看明细
- 规模与质量散点：资产（对数）× 不良率，气泡为净利润
- 省级资产梯队、头部银行进度表、资产梯队分布
- 数据建设进度：财报、风险指标、处罚、情报、科技投入的覆盖率

### 区域

- 七大区域（华北、东北、华东、华中、华南、西南、西北）资产、利润、不良、资本对比
- 区域质量散点、省级明细表；点击省份直达该省银行列表

### 银行

- 124 家法人的搜索、区域 / 省份 / 资产梯队 / 上市状态筛选与排序
- 点击任意行打开详情：财务指标、科技投入、业务标签、官网动态、最新情报、近期 IT 招投标、公开处罚、业务证据

### 情报

- 92 条公开情报，按政策、合规、财报、IT 投入、招聘、标书、案例分类
- 标书类接入 2026-09 以来新抓取的公开招投标公告，来源逐条可回溯
- 分类 / 区域 / 时间 / 关键词筛选，月度情报结构图，活跃银行榜
- 每条情报保留原始来源链接；摘要为编辑整理

## 数据口径

- **机构范围**：国家金融监督管理总局公开法人名单（2024-12-31）中的 124 家城市商业银行法人。
- **财务数据**：各行最近可得年度报告口径（2023—2025，个别为 2021/2026），单位亿元；资产、营收、净利润、存款、贷款、员工、网点、不良率、资本充足率来自本地整理的公开报表数据集。
- **处罚**：公开处罚记录匹配至法人，可能未覆盖全部分支机构。
- **科技投入**：仅 9 家上市城商行披露 2025 年金额（宁波银行 68.7 亿元、北京银行 31.25 亿元、上海银行 26.59 亿元等），其余显示“—”。
- **IT 招投标**：公开中标/采购公告检索结果，2026-11-16 口径覆盖 104/124 家、420 条记录，其中 50 家披露金额；金额为公告原文数值，未披露不推算。
- **情报**：监管公告、银行披露与公开报道，来源链接逐条保留；未披露字段不做推算。
- 本看板为公开信息整理，不构成投资建议。

## 本地开发

```bash
cd frontend
python3 -m http.server 8787
# 打开 http://localhost:8787/
```

## 重新生成数据

数据源默认为同工作区的 `city-bank-intel` 项目：

```bash
python3 scripts/build_data.py

# 或用环境变量指定数据源
CBI_SOURCE=/path/to/city-bank-intel python3 scripts/build_data.py
```

脚本会读取：

- `frontend/data/banks/*/*.json`（124 家城商行记录）
- `data/penalties/by_bank.json`（公开处罚）
- `data/news/by_bank.json`（公开报道）
- `data/tenders/by_bank.json`（公开 IT 招投标公告）
- `data/enrichment/focus.json`（带引文的业务证据）
- `scripts/intel_seed.json`（本仓库维护的情报库）

输出：

- `frontend/data/banks.json`
- `frontend/data/intel.json`
- `frontend/data/meta.json`

## 部署

### 首次创建 Pages 项目

```bash
npx wrangler pages project create city-bank-dashboard --production-branch=main
```

### 手动发布

```bash
npx wrangler pages deploy frontend --project-name city-bank-dashboard --branch main --commit-dirty=true
```

### GitHub Actions

推送到 `main` 后自动部署。仓库需配置 Secrets：

- `CLOUDFLARE_API_TOKEN`
- `CLOUDFLARE_ACCOUNT_ID`

## 目录

```
frontend/            静态站点（index.html / assets / data / _headers）
scripts/build_data.py  数据构建
scripts/intel_seed.json 情报条目
.github/workflows/    Cloudflare Pages 自动部署
wrangler.toml
```
