# PR Summary：双语 Intelligent SOP 与离线韧性

## 改动动机

本次增量升级解决原客服链路中的四类核心问题：

- 中文故障描述难以命中现有英文资料，宽泛症状无法可靠召回同机型的多个真实原因。
- AI 仅承担分类，回复与下一步操作割裂，交互死板。
- 传统 `Next step` 依赖后端往返，步骤推进出现等待、转圈和重复消息。
- 线性步骤无法表达分支、测量、子流程跳转及返回，也无法完整保留诊断轨迹。

同时修复首屏目录读取过度依赖持久化存储的问题：数据库连接失败、超时或 live 环境配置不完整时，不再把可继续使用的本地 SOP 一并阻塞。

## 核心架构升级

- 保留原 UI 视觉、`/admin`、现有 Guide 数据流和旧 `turn` 协议；旧 action、图片、Guide 与 `ctx.guideId` / `ctx.triage` 场景维持原链路。
- 增量引入 `sop-pack v1.0` DAG 引擎，支持条件分支、测量节点、诊断上下文、`jump` / 子流程返回及终态结论。
- SOP 决策器在客户端本地推进，步骤交互不新增后端请求或聊天气泡；静态包和图片统一位于 `public/sop-packs/`，通过 `/sop-packs/...` 加载。
- 新增双语结构化 `agentTurn`：自然语言回复与 Intelligent UI 在同一气泡返回，支持本地调度、危险输入熔断、同机型多候选分诊和 `activeSop` 中途答疑不重置。
- `SopTriageCard` 增加 `triage` 模式，平铺同机型候选及理由；原目录默认 `catalog` 模式保持不变。
- 诊断报告保留实际选择、测量值、结论与必填上下文；测量值不通过 `choiceLabel` 发给模型，纯文本 Agent 回复在报告中仍归属 Unitree。
- 非 Team `catalog` 的限流存储或目录持久化读取异常返回默认机型、`degraded: true` 的只读目录；Team 鉴权、请求安全校验、schema 校验和其他 operation 的错误语义不变。
- 前端对 degraded 目录显示温和、非阻塞提示；真正 API 不可达时保留重试，并可直接进入不依赖 catalog API 的本地静态 SOP 目录。

## 新增文件与改动清单

### 核心实现

- 新增 `app/components/SopWidget.tsx`：SOP 目录、分诊、决策步骤、测量、媒体、子流程和诊断操作 UI。
- 新增 `lib/sop-pack.ts`、`lib/sop-index.ts`、`lib/sop-widget.ts`：包校验、双语索引、DAG 决策与诊断摘要。
- 新增 `lib/server/sop-agent.ts`：双语 Agent 编排、本地安全熔断、结构化 UI 决策和进行中 SOP 跟进。
- 新增 `lib/local-catalog.ts`：客户端与服务端均可安全导入的只读降级目录，不引入 Node.js 或数据库依赖。
- 新增 `public/sop-packs/`：A2 / A2W、G1、H2、R1 的真实静态 SOP 包及本地图片。
- 新增 `scripts/sync-sop-packs.mjs`：静态包同步脚本。

### 现有链路增量修改

- `app/api/support/route.ts`：增加 `agentTurn`，并对非 Team `catalog` 持久化异常做限定范围的只读降级。
- `app/page.tsx`：接入 Agent / SOP 决策器、同机型分诊、degraded 提示和真实断网本地目录入口。
- `app/support.css`：补充决策器及离线入口样式。
- `app/support-report.tsx`、`lib/report.ts`、`lib/types.ts`：扩展诊断轨迹、测量值、Agent 消息角色及可选 `degraded` 类型。
- `lib/server/model-client.ts`、`lib/server/validation.ts`：支持结构化 Agent 请求与响应校验。

### 回归测试与交付文档

- 新增 `tests/sop-agent.test.ts`、`tests/sop-pack.test.ts`、`tests/sop-widget.test.ts`。
- 新增 `tests/resilience.test.ts`：覆盖存储故障降级，以及 origin、content-type、JSON、schema、Team 边界和其他 operation 不降级。
- 更新 `tests/backend.test.ts`、`tests/team.test.ts`：确认正常目录不携带 degraded，Team 未登录目录仍返回 401 且不泄露本地目录。
- 本文档记录实际变更与验证结果。

## 测试与验证结果

### 静态检查、全量测试与生产构建

最终执行：

```bash
npm run typecheck && npm test && npm run build
```

实际结果：退出码 `0`。

- `tsc --noEmit`：通过。
- `tsx --test tests/*.test.ts`：**129 / 129 通过，0 失败**；包含既有 21 项测试及后续回归测试。
- `next build --webpack`：编译、TypeScript、静态页面生成及构建追踪全部通过；`/admin` 和现有 API 路由均保留。

### 真实浏览器端到端验收

使用本机 Microsoft Edge 对本地服务逐项操作验证：

| 场景 | 实际结果 |
| --- | --- |
| A：中文宽泛故障 | 输入“我的 A2 站不起来了”，返回自然中文安全提示和急停 / 整腿失联 / 全身失联三候选。沿整腿失联 → 无阻尼 → 线缆已紧固 → 电压 `0 V` 到达接口板可能故障结论；诊断单包含 `leg_power_voltage: 0 V`、完整轨迹及结论，PDF 预览 / 下载入口就绪。 |
| B：英文等价输入 | 输入 `My A2 won't stand up`，返回自然英文回复和对应三候选分诊卡；完成同一测量分支。Agent 初次回复后，SOP 展开与 DAG 推进期间 `/api/support` 请求数保持为 5，`[aria-busy=true]` 数量为 0，无步骤转圈。 |
| C：子流程穿插与返回 | A2 `2-1` 网络流程经 `jump_app_logs` 进入 `1-2` 上传 App 日志；完成后返回父流程 `out_escalate`，保留诊断轨迹和后续报告字段。 |
| D：中途追问与多机型切换 | G1 过热流程第二步追问 App 中温度位置后，仍保持同一卡片、Step 2 和 1 条轨迹。H2 两张流程图实际加载成功；R1 推进到含图步骤后图片实际加载成功。 |
| 持久化故障降级 | 在无数据库、无 durable storage 的 live 模拟环境中，首屏正常进入主界面并显示 `Offline SOP mode` 非阻塞提示；可打开 A2 网络 SOP 并推进到 `Network connection issue resolved.`。 |
| API 完全不可达 | 浏览器路由中止 `**/api/support` 后出现 `Unable to load support`，保留 `Try again` 并提供 `Browse local SOP guides`；进入后自动展开本地目录，在 API 仍被中止时加载 `/sop-packs/a2/a2.sop.json` 并完整推进到 resolved 终态。 |

验证边界：未提交工单或对外发送报告；已确认诊断单及 PDF 入口生成，但未额外下载并人工解析 PDF 内容。浏览器验收不替代真实在线 LLM 供应商的凭据与网络验收。

## Review 关注点

- 降级分支仅覆盖非 Team `catalog` 的限流存储和目录读取异常，不吞掉 `SupportError`、安全校验或请求解析错误。
- 本地目录不包含联系方式、私密 Guide 或 Team 数据，且 `live: false`、`vision: false`、`aiText: false`。
- SOP 静态资源路径保持同源 `/sop-packs/...`，未放宽 CSP、CSRF 或 origin 校验。
- 未新增项目依赖，未修改硬件维修参数或提供安全绕过建议。
