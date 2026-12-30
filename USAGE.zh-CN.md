# Unitree Support 使用与运维说明

[正式站](https://unitree-support.vercel.app/) · [管理后台](https://unitree-support.vercel.app/admin) · [试问指南](https://unitree-support.vercel.app/admin#test) · [G1 日志示例](https://unitree-support.vercel.app/?guide=sop-g1-1-1-1&product=g1)

知识库包含产品 SOP 和帮助中心资料。当前公开范围以后台 **Guides** 的发布版本为准。客户可能看到只有标题的索引、待核参考资料、参数冲突提示或仅供专业人员参考的说明。此类内容不能作为自行拆机、测量或维修的依据。

客户页面和管理后台使用英文。下文保留界面中的按钮名称，便于对照操作。应用代码位于 [独立仓库](https://github.com/Msy-yy/Msy-yy-unitree-support) 根目录。添加功能或修复问题前可查看[协作指南](./CONTRIBUTING.md)。

**部署代码与发布 SOP 是两个独立操作。** 正式站只检索已公开发布且适用于当前型号的指南。新建正式库没有已发布内容时，客户可能得到追问或人工支持提示。管理员可以先在后台试问草稿。

| 使用者 | 入口 | 能做什么 |
| --- | --- | --- |
| 客户 | 正式站 `/` | 无需登录，提问、上传截图、查看已发布指南和人工联系方式 |
| 组内测试人员 | 负责人单独分发的预览链接 | 输入 **Team password** 进入只读测试，使用独立的内部草稿副本 |
| 管理员 | 正式站 `/admin` | 输入 **Admin password**，管理型号、内容、模型和联系方式。当前为单管理员模式 |

## 1. 客户怎样提问

1. 用英文写明型号、现象和完整错误码。可先点 **Select model**，也可直接提问。例如 `How do I upload robot logs on G1?`。没有对应公开指南时，系统无法提供该操作步骤。
2. 需要补充截图时点 **Upload image**。请先遮盖客户信息、序列号和密钥。未开启 Vision 时浏览器会识别英文文字，请检查文字后再发送。开启 Vision 后，图片可能传给配置的模型供应商。
3. 按追问补充已经观察到的现象，不要为复现告警而启动设备。匹配到带图或指定步骤的指南时，电脑端可自动打开右侧面板。手机端或面板已关闭时，点 **View original images and guide** 或 **View full guide**，用左右箭头切换原图，点击图片放大。部分指南暂无获准公开的图片。
4. 核对型号、版本、操作前提和警告。逐步排障时，确认当前检查已安全完成再点 **Next step**。看不懂某一步可点 **I need help**。出现危险迹象、型号不符或安全条件不明确时，停止尝试并联系技术支持。
5. 确认问题解决再点 **Solved**。问题仍在可点 **Still unresolved** 或 **Contact support**。更换问题前请先保存需要的报告，再点 **New chat**。刷新页面后无法恢复对话。

### 生成报告、发送邮件或提交工单

1. 有对话后打开 **Contact support → Review & edit**。浏览器会在本机生成 PDF，包含本次问题、现象、已展示的检查步骤、引用指南和版本、最新建议、对话，以及可能识别或填写的序列号和上传的图片。请纠正识别错误，并注明实际做过哪些检查。展示过步骤不代表已执行。
2. 可逐张移除图片，或点 **Remove images and redact common identifiers** 清空图片与序列号并遮盖常见标识。自动过滤可能遗漏姓名、地址等信息，请逐项核对，再点 **Preview PDF** 和 **Download PDF**。关闭弹窗前保存所需文件。
3. **邮件**可选 **Email draft with PDF (.eml)**，下载带 PDF 附件的邮件草稿，用兼容的邮件客户端打开、检查并发送。如果草稿以只读方式打开，请新建邮件并手动附上 PDF。直接点 **Email** 不会带附件。
4. **工单**可点 **Support ticket**。报告准备好后会同时下载 PDF 并打开工单系统。请登录、手动上传 PDF 并提交。若浏览器拦截下载，请返回点 **Download PDF**。平台不会代发邮件或代建工单。
5. 正式站选择已配置的联系渠道后，可展开 **Optional · Share a redacted summary**，单独核对摘要（最多 3,600 个字符）和保留期，移除个人信息，勾选同意并点 **Save reviewed summary**。不授权也可联系支持。

保存摘要时，平台加密保存审核后的文字、型号、指南标题与版本、问题类别、原因和渠道，另记匿名标识与保存时间。摘要记录不包含序列号专栏、完整对话、图片、PDF 或邮件草稿。请勿把敏感信息重新写入摘要。本机下载、对外发送的附件及模型处理分别受各自的数据管理规则约束。

## 2. 组内怎样验收

使用测试链接和单独分发的口令登录。看到 **Internal drafts** 提示后再开始。组内预览使用站内检索和浏览器截图识别，不调用外部模型，不写入正式问题队列和客户统计，也不支持生成报告、编辑或发布。草稿仅用于内容审核，请勿据此操作实机。

| 试问内容 | 检查重点 |
| --- | --- |
| `How to upload app logs` | 有多个适用型号时应追问型号。选 G1 后检查指南标题、步骤顺序和配图 |
| `G1 XYZ-980` | 未知故障码应转人工，不能套用相近故障的步骤 |
| `My G1 is overheating` | 检查停用提示和追问是否符合已观察到的现象，不能引导重新运动来复现故障 |

示例结果取决于测试副本。反馈时记录型号、脱敏问题、实际回答、预期回答和指南版本。完成后点 **Sign out**。组内副本与正式库相互独立，代码更新、正式库编辑或下架均不会自动刷新副本。若发现敏感内容，立即通知负责人撤销分享并更新副本。

## 3. 管理员怎样维护知识库

登录后先在 **Overview** 查看草稿与上线情况。菜单可直接通过下表中的路径打开。

| 菜单 | 路径 | 常用操作 |
| --- | --- | --- |
| Products | `/admin#products` | 新增或停用型号，维护系列和别名 |
| Documents | `/admin#documents` | 按来源查看条目，导入文档 |
| Help collection | `/admin#collection` | 搜索帮助中心原文、审核备注和关联 SOP |
| Guides | `/admin#guides` | 编辑、筛选、审核、发布、下架和恢复历史版本 |
| Test chat | `/admin#test` | 比较内部草稿与客户可见版本的回答 |
| Unresolved issues | `/admin#issues` | 跟踪问题，查看授权摘要和设置保留天数 |
| Contact channels | `/admin#contacts` | 配置客户联系入口 |
| AI models | `/admin#models` | 配置供应商、模型和密钥 |
| Activity log | `/admin#activity` | 核查导入、修改和发布等操作 |

### 导入与编辑

1. 在 **Products → New product** 填写产品名、系列和逗号分隔的别名，确认启用后点 **Save product**。已有型号无需重复添加。
2. 在 **Documents → Import document** 选择 **Upload file** 或 **Paste text**。可下载 **Sample SOPs** 查看格式。示例只用于隔离环境演练。
3. 点 **Preview drafts**，核对拆分数量、标题、步骤和 **Product scope**。保留 **Internal only**，再点 **Import … drafts**。**All products** 同时适用于未来新增型号，专用指南请逐一指定型号。
4. 在 **Guides** 打开条目，或点 **New guide** 手工新建。对照 **Source** 核实文档名、章节、页码和版本。填写摘要、关键词、错误码与 **Safety note**。在步骤中用 **Upload image** 补图，检查图片与步骤一一对应。
5. 在 **Answer format** 选择 **Direct answer**（简答）、**All steps**（完整步骤）或 **Guided troubleshooting**（逐步排障）。检查 **Preview** 后点 **Save draft**。

网页支持可选中文字的 PDF、DOCX、TXT 和 Markdown。它提取文字，不归档原始文件或自动提取内嵌图片。扫描页应先做文字识别并校对。每份文件最多 120 MB，DOCX 最多 12 MB，PDF 最多 300 页。每批最多 50 节、35 万字符，每节最多 10 万字符。遇到空白页或跨页表格时可分段粘贴。

### 核对 SOP 原图和待核内容

1. 在 **Guides → Source checks** 筛选 **Images withheld**（暂扣图片）、**Masked fields**（已遮盖字段）、**Unverified references**（待核资料）、**Conflicting sources**（来源冲突）、**Missing information**（资料缺失）或 **Safety review**（安全待核）。
2. 对照原件页码、版本与适用型号，检查图注和步骤关联。导入图集前逐图审核。新增或替换步骤图片后，确认可对外使用、清晰且无序列号、账号、密钥、内部地址、二维码、水印或危险操作细节，再勾选图片下方的公开许可。未经确认的上传图片默认隐藏。打开 **Preview** 检查客户实际可见的文字和图片。自动文字过滤无法判断图片内容。
3. 缺正文的索引没有操作说明。仅供参考、来源冲突或涉及安全的内容应标明限制，待核的参数和步骤不要自行补全。技术负责人核实后，适用条目可在 **Customer guidance** 改为 **Verified for customer use**，再保存、审核和发布。

### 帮助中心合集

登录后打开 **Help collection**（`/admin#collection`），按产品、分类或关键词筛选。支持搜索原文、英文主题和中文关键词。选择 **No source body** 可找到原站只有标题的页面。**Review notes** 会提示缺图、型号冲突等问题。

打开文章后从 **Linked guides** 跳到关联 SOP。在 **Guides** 编辑页的 **Help collection** 也可以反查原文。找不到明确对应项的资料保留在合集内，可用 **No linked guide** 筛选。点击 **Download all articles** 可保存单份 HTML，图片与外部资源需联网查看。

合集和审核备注仅供管理员查阅，下载件请保留在内部。**Import review** 记录首次导入时的结论。**Approved excerpt** 表示通过审核的摘录，**Source link** 提供英文导读和官方原文入口，**Held for review** 包含当时无正文或待核的条目。后续发布的摘录、原图及带风险提示的参考资料，请在 **Linked guides** 打开对应指南查看最新状态。

数据库备份需包含 `unitree_help_articles` 和 `unitree_help_versions` 两张表。

### 试问、审核和发布

在 **Test chat** 中先用 **Local · drafts** 验证型号匹配、错误码、追问和转人工。该模式仅在浏览器内匹配，可能返回未经核实的草稿。**AI · private search** 只将测试输入和按需添加的图片交给模型，草稿在站内检索。**AI · published** 按客户可见范围测试。三种模式都不会发布内容或产生客户工单。

在 **AI · published** 选择 **G1**，输入 `motor overheating`，依次选 **Body joint → At startup**，检查是否结合部位、发生时间和停用要求给出说明。同一对话再问 `how to measure voltage`，检查是否区分已有告警、已有读数和用仪表测量。实测需由专业人员进行。新开对话问 `how to replace the waist motor`，核对是否聚焦腰部及已获准展示的原图。部件位置图不能证明需要换件，也不能代替拆装步骤。

只有完成技术审核并获准对外公开的条目才能执行以下操作。请逐条核实适用硬件和固件、操作前提、警告、参数单位、插图及外链，移除私人联系方式和内部资料地址。缺少依据时继续保留内部草稿。

1. 打开条目，把 **Visibility** 改为 **Public after publishing**，点 **Save draft**。
2. 点 **Mark reviewed → Confirm review**。审核内部条目不会将其公开。修改内容或可见性并重新保存后需要重新审核。
3. 点 **Publish**，核对弹窗中的标题、版本、可见性和范围后确认。批量操作前检查每一条的适用型号，内部条目请逐条审核。
4. 在无登录状态的独立浏览器窗口复测正确型号、错误型号和未知故障码。核实实际返回的版本，确认没有内部文字或未授权图片。

**发现错误时**，先点 **Unpublish** 并确认，再复测客户入口。编辑已发布的公开指南时，新草稿不会替换旧线上版本。改成 **Internal only** 并保存会立即撤下旧线上版本。点 **History → Restore v… as draft** 可以把历史内容恢复成新草稿。恢复内部版本同样会撤下线上版本。重新上线前再次审核和发布。

### 转人工与问题跟踪

当前客户可通过 [support@unitree.com](mailto:support@unitree.com) 和 [Support ticket](https://global-serviceconsole.unitree.com/#/login?redirect=/work-order) 联系支持。工单需要登录宇树服务系统。WhatsApp 和微信留待管理员补充。

在 **Contact channels** 填写 Email、含国家区号的 WhatsApp 号码、WeChat ID 和 HTTPS 工单表单地址，点 **Save contacts**。从客户页逐个检查入口。未配置的渠道会显示 **Not connected**。客户自行联系或提交表单，平台不会自动发消息或创建外部工单。

[内部工单适配器](./lib/ticket.ts) 已预留，默认使用上述门户链接。将来接入公司 API 后，创建工单需客户另行确认提交审核后的工单文字、问题编号、型号和指南编号。保存站内摘要需单独授权。

**Unresolved issues** 按类别、型号和原因汇总转人工提示次数，最多保留 300 组，连续 90 天无更新的组会过期。选择 **Investigating** 跟进，用 **Edit guide** 或 **Create draft** 完善内容，复测通过后改为 **Resolved**。这个操作不会改变客户确认的解决率。

### 查看统计与授权摘要

在 **Overview → Case outcomes → Show breakdown** 按型号、故障、指南、重复问题、原因、SOP 缺漏与冲突、联系渠道查看。**Confirmed resolution** 用客户明确确认解决的问题数除以全部记录的问题数，分母包括结果未知的问题。按问题计数，组内预览和后台试问不计入。浏览器拦截请求或网络中断可能导致漏计。

| 状态 | 统计口径 |
| --- | --- |
| Active | 排障或追问中，即使此时已有安全提示 |
| Solved | 客户明确确认已解决 |
| Handoff | 客户已选具体联系渠道，无法据此确认邮件已送达或工单已创建 |
| Safety | 因安全风险终止排障，尚未选择联系渠道 |
| Unknown | 排障中离开或连续 30 分钟未活动 |

同一问题命中的每份 SOP 各计一次，采用该问题的最终状态，因此按指南加总可能超过总问题数。**Repeated problems** 汇总型号、故障类别和最后命中指南一致的两个及以上问题，不关联客户身份。平台长期保留匿名问题标识、时间与分类统计，不在统计中保存问题原文、序列号或图片。

管理员在 **Unresolved issues → Shared reports** 查看授权摘要，点 **Delete report** 可删除单份。**Keep for** 默认 90 天，可改为 1 至 365 天后点 **Save**。缩短期限会立即从当前数据库删除超期摘要。删除或过期不影响匿名统计。

## 4. 配置与验证模型

不配置外部模型时仍可检索指南。模型用于识别问题和辅助匹配，操作说明来自匹配的指南。请仅启用已获授权的供应商与能力。

1. 运维人员在服务端 `MODEL_ALLOWED_HOSTS` 加入准确的主机名，多个主机用英文逗号分隔。保留其他仍在使用的主机。修改环境变量后重新部署。
2. 打开 **AI models**，按需分别配置 **Chat**、**Vision**、**Embedding** 和 **Reranking**。填写 **Provider**、**Model ID**、**Endpoint URL** 与 **API key**。每个型号必须支持相应接口。更换供应商或地址后需要重新输入对应密钥。
3. 使用 HTTPS 基础地址，按供应商要求保留版本路径，例如 `https://api.openai.com/v1`。不要附加 `/chat/completions` 等具体操作路径。逐项点 **Test connection**，连接测试可能产生费用。确认需要的角色已启用，再点 **Save model settings**。
4. 在 **Test chat** 使用脱敏问题复测。直接匹配、危险问题或空的公开库可能跳过模型调用。连接成功并不保证型号匹配正确。

启用外部模型后，供应商可能收到客户问题、图片或公开指南的部分字段。若无权将原文发给供应商，请保留 `AI_IMPORT=0`。开启 AI 辅助导入前先确认资料传输范围。

## 5. 部署与数据维护

### Vercel 正式环境

- Vercel 项目连接 GitHub 仓库 `Msy-yy/Msy-yy-unitree-support`，生产分支选 `main`。推送到 `main` 或合并以它为目标的拉取请求（PR）都会触发正式构建。建议在功能分支开发，完成测试和评审后再合并。
- 组内测试分支 `team-testing` 独立保留。仅在需要更新测试代码时向该分支提交或合并变更。更新代码不会刷新内部资料副本。
- Root Directory 保持为仓库根目录（默认值），框架选 Next.js，运行时选 Node.js 24，使用项目默认安装和构建命令。
- 在 Production 单独配置并保留 `SUPPORT_MODE=live`、专用 PostgreSQL 的 `DATABASE_URL`、高强度 `ADMIN_PASSWORD` 及独立、稳定的 `SESSION_SECRET`。该密钥用于保护会话、模型凭据和授权摘要，须与数据库分开备份。
- `team-testing` 分支仅在对应 Preview 范围设置 `SUPPORT_MODE=team`、独立的 `TEAM_PASSWORD`、`SESSION_SECRET` 和权限受限的 `TEAM_DATABASE_URL`。具体表结构与授权见 [英文部署文档](README.md#read-only-team-testing)。不要给所有预览分支提供生产凭据。
- 推送后在 Vercel **Deployments** 核对项目、分支、提交与 **Ready** 状态。分别检查首页能否加载产品、后台能否读取指南、客户能否查看已批准版本。静态首页可打开并不能说明数据库连接成功。

### Docker 私有化部署

使用 Docker Compose 和独立 PostgreSQL。首次部署从仓库根目录执行以下命令。

```sh
umask 077
cp -n .env.example .env
```

在服务器私下编辑 `.env`，设为 `SUPPORT_MODE=live`，分别生成并填写 `ADMIN_PASSWORD`、`SESSION_SECRET`、`POSTGRES_PASSWORD`。使用 HTTPS 反向代理时，`APP_ORIGIN` 填写对外完整来源，包含协议、域名和必要端口，不含路径。只有受信代理会覆盖客户端 IP 请求头时才开启 `TRUST_PROXY=1`。

```sh
docker compose up -d --build
docker compose ps
```

默认入口为 `http://127.0.0.1:3000`。数据库使用命名卷。停止服务可执行 `docker compose down`，保留数据卷。现有 Compose 配置用于正式或演示模式，不包含组内预览专用变量。

### 统计表和过期摘要清理

- 首次使用时自动建立 `unitree_case_stats`、`unitree_case_guides`、`unitree_case_preferences`、`unitree_case_reports` 及索引。应用数据库账号需要相应建表、建索引和读写权限。数据库备份需另设到期清理策略。
- `vercel.json` 已安排正式环境每日 UTC 03:12（北京时间 11:12）执行 `GET /api/support/cases`。建议在 Production 设置高强度 `CRON_SECRET` 后重新部署，Vercel 会自动附上认证头。检查任务执行记录和成功响应。
- 自建环境需单独安排每日请求。若启用 `CRON_SECRET`，通过 Compose 覆盖配置把它传入应用容器，调度器请求带上 `Authorization: Bearer <CRON_SECRET>`。未设密钥时，该 GET 也只能触发到期清理，不能读取摘要。后台加载统计或修改保留期时同样会清理过期摘要。

### 升级、备份和回退

1. 升级前记录现有提交、环境变量名称、线上指南数量和版本。使用托管数据库快照或 PostgreSQL 备份工具保存完整数据库，包含指南、历史版本、插图和配置。在隔离环境演练恢复。
2. 在隔离的 Node.js 24 环境中进入仓库根目录，执行 `npm ci`、`npm run typecheck`、`npm test` 和 `npm run build`。核实没有将密钥、资料包、数据库备份、客户截图或原始 PDF 提交到 Git。
3. 应用异常时回退至上一个已验证的 Vercel 部署，或用之前的提交重新构建容器。代码回退不会回退数据库。单条指南错误优先使用 **Unpublish** 和 **History**，避免覆盖其他人最近的变更。
4. 迁移后核对历史、插图权限、模型连接及客户可见范围。新部署不会从 GitHub 自动获得原站数据。需要导入私有图文草稿包时，参照 [私有导入说明](README.md#private-review-and-production) 先做 `--check` 校验。该工具会跳过已有 ID，不能用于恢复完整数据库。

## 6. 快速排查

| 现象 | 优先检查 |
| --- | --- |
| 客户搜不到后台有的指南 | 查看可见性、审核与实际发布版本，再核实型号已启用且适用。仅保存或审核不会上线 |
| 组内内容与正式后台不一致 | 确认访问的是指定预览分支，检查只读副本的生成时间和纳入范围 |
| 组员打不开预览 | 使用完整分享链接，确认未过期。进入 **Team sign-in** 后使用组内口令，勿转发管理员密码 |
| 保存模型时提示主机未批准 | 核对对应环境的白名单、端口、HTTPS 地址和最近一次部署。连接失败再核对版本路径、模型权限及额度 |
| 导入或保存提示容量不足 | 缩小插图并分批导入。请求体上限为 4 MB，后台条目和版本等数据另有约 3.4 MB 的整体限制。整体超限时先备份，再规划存储扩容 |
| 页面报版本冲突 | 在安全位置暂存修改，刷新后台，核对他人最新版本后重新编辑 |
| 后台显示 **Read-only access** | 数据库额度受限且应急快照仍有效。用原管理员密码登录可检索已发布指南和关联排障流程。只读会话有效期为 30 分钟。数据库恢复后点 **Refresh** 并重新登录，即可正常管理。无需重置密码 |

## 在同一个后台维护图文 SOP 与交互排障

进入 **Admin → Guides → Source checks → Interactive procedures**，可以筛选带流程的 SOP。225 条流程挂在原有指南下，原知识库仍为 767 条。网络连接问题的一条流程可以关联八篇不同阶段的指南。

1. 打开对应 SOP，找到 **Interactive troubleshooting**。通过 **Procedure step** 选择步骤，编辑文字、选项及下一步。使用 **Follow choice** 核对跳转。
2. 选择 **Save draft** 保存。在 **Preview** 中检查已保存的客户视图。安全规则会限制带电测量、拆机和未经确认的维修操作。技术人员可在报告中看到客户已完成的步骤。
3. 依次选择 **Mark reviewed** 和 **Publish**，图文指南与交互流程一起更新。仅需保留文字时，取消勾选 **Offer the interactive procedure with this guide** 再完成发布。
4. **Unpublish** 使客户无法继续相关流程。改为 **Internal only** 并保存也会立即撤回公开版。历史版本恢复为草稿，需要重新审核。
5. 关联的网络步骤更新后，使用 **Paused procedures** 查找暂停的流程。核对所有关联版本，再重新启用、保存、审核并发布。

只读应急模式下，客户可以查看已获准的指南和图片、继续排障、生成邮件附件或下载 PDF。后台修改、在线模型、报表入库及统计暂时不可用。数据库恢复后，正常连接会自动接管。
