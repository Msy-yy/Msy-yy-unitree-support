# Unitree Support · English portal

[中文使用与运维说明](./USAGE.zh-CN.md) · [Customer portal](https://unitree-support.vercel.app/) · [Contributing](./CONTRIBUTING.md)

Unitree Support is an English-language Next.js portal for product troubleshooting. Customers can describe a problem, choose their robot or respond to a clarification, and open a published guide. When the system cannot establish a safe match, it offers human support.

This standalone repository contains the application at its root. It reuses NextChat’s chat cancellation controller and adapts its client-side image handling. The server controls access to the knowledge base. Customer guides, revision history and provider credentials remain in the private deployment environment.

| Branch | Deployment | Purpose |
| --- | --- | --- |
| `main` | Vercel Production | Pushing or merging into this branch triggers a production build. |
| `team-testing` | Restricted Preview | Authorized staff review a separate, read-only snapshot. |
| Feature branches | Development | Open pull requests against `main`. Test with fictional data. |

Code deployments and guide publication are separate. Administrators manage customer guides under **Guides**. See [the contribution workflow](./CONTRIBUTING.md) before opening a pull request.

**In preview mode, use fictional data only.** The included procedures describe a simulated mobile app. Never use them to operate or repair hardware. This preview contains no customer documents or live contact destinations.

## Local setup

Use Node.js 24 and npm. From the repository root run the following commands.

```sh
npm ci
cp -n .env.example .env.local
```

Set `ADMIN_PASSWORD` and a separate, stable `SESSION_SECRET` in the copied file. Generate each value independently with `openssl rand -hex 32`. Keep the file private. An empty password disables admin login. Then run `npm run dev`.

Open [the customer page](http://localhost:3000/) and [the admin console](http://localhost:3000/admin) in separate tabs. No account is needed for chat. To check the production build locally, stop the development server and run the following commands.

```sh
npm test
npm run typecheck
npm run build
npm start
```

The development and build scripts copy the English OCR and PDF workers from npm into an ignored local directory. Use a modern browser on localhost or HTTPS.

## Try a local demo session

| Enter in a new chat | Expected result |
| --- | --- |
| `How do I upload logs?` | Choose a model, then Device logs or App logs. Open the illustrated guide alongside chat on desktop or in the mobile panel. |
| `Go2 won't connect` | Select the affected connection. Walk through the checkpoints or choose Still unresolved. |
| `G1 DEMO-104` | Match the sample error. A clear English screenshot containing the same text also works. Check the extracted text before sending. |
| `R1 DEMO-999` | Offer human support and log a redacted issue in the admin console. |

Contact support displays Email, WhatsApp, WeChat and Support ticket. All four start disconnected in a fresh local database. An administrator can configure a mail address, international number, WeChat ID and HTTPS portal under **Contact channels**. Customers initiate contact. The app never sends messages or opens tickets automatically.

## Customer walkthrough

1. Select a model or include it in the question. Give the exact alert and what you observed. Remove private details before using **Upload image**. Follow the clarification prompts without recreating a fault.
2. Check the model, guide version, safety notes and prerequisites. An illustrated guide or focused step can open beside the chat on desktop. On mobile, or after closing the panel, select **View original images and guide** or **View full guide**. Use the arrows to browse illustrations and click an image to zoom. Some guides have no cleared image.
3. Follow **Next step** only when the current check is complete and safe. Use **I need help** for a step or **Still unresolved** for a persistent issue. A displayed step does not establish completion. Mark **Solved** only after confirming resolution. Stop if a safety notice requires it. Start **New chat** for an unrelated problem.

### Prepare a report and contact support

- In a chat, open **Contact support → Review & edit**. The browser prepares a PDF of this conversation, including the question, observations, displayed checks, guide references, latest guidance, any detected or entered serial number and uploaded pictures. Remove individual pictures or select **Remove images and redact common identifiers**. Check all fields and **Preview PDF** for names, addresses or other details the filter may miss. Download the file before closing the dialog or resetting the chat.
- **Email draft with PDF (.eml)** downloads a draft with the report attached. Open it in a compatible mail app, review and send. If it opens read-only, select **Download PDF** and attach the file to a new message. The plain **Email** link has no attachment.
- **Support ticket** downloads the prepared PDF when available and opens the ticket portal. Sign in, attach the file and submit there. If the download was blocked, use **Download PDF**. Files on your device and messages you send are subject to their own retention policies.
- On the live site, choosing a connected channel makes **Optional · Share a redacted summary** available. Review the separate text (up to 3,600 characters), remove personal information, check consent and select **Save reviewed summary**. This stores an encrypted copy of the reviewed text and case details such as model, guide title/version, category, reason and channel, with an opaque key and timestamp. The report store excludes the PDF, email draft, serial-number field, transcript and images. You can use any contact channel without saving a summary. See [model processing](#matching-and-privacy) for data sent during chat.

## Publish a sample guide in the local demo

1. Open **Documents** and download [Sample SOPs](./public/sample-sops.txt). Select **Import document**, choose that file and preview its two sections.
2. Set visibility to **Public after publishing** and import the drafts. Internal is the default. Check the source, product assignments, warning, steps and visibility. Adjust either guide in **Guides** and save changes.
3. In a new customer chat, `R1 DEMO-317` should still return a handoff. In **Guides**, select the activity report draft, **Mark reviewed**, then **Publish**. Each action requires confirmation.
4. Ask `R1 DEMO-317` in a new chat to see the newly published steps. Select **Unpublish**, then repeat the query to verify withdrawal. In **Unresolved issues**, review the grouped reports.
5. Editing a published public guide creates a draft while the previous release stays available. Marking it internal revokes public access. Restoring a prior revision always creates a new draft for review.

The document importer supports text PDFs, DOCX, Markdown, TXT and pasted text. Use one `#` heading per problem, supported product names or IDs in `Products`, optional `Keywords`, `Code`, `Summary`, `Warning`, and numbered steps. The importer retains extracted text, source name and section in the private workspace. It does not archive the original binary or extract embedded images. Add step images in the editor. Scans need text extraction beforehand. Import at most 50 sections or 350,000 characters per batch.

### Review original illustrations and incomplete sources

1. Use **Guides → Source checks** to find **Images withheld**, **Masked fields**, **Unverified references**, **Conflicting sources**, **Missing information** or **Safety review**. Compare the source page and revision with the product, prerequisites, parameters, warnings, captions and step order. Review the separate **Preview** of customer-visible text and images.
2. For a new or replaced step image, check publication rights, legibility and relevance. Exclude identifiers, credentials, private addresses, QR codes, watermarks and unsafe repair details. Check the image approval box only after visual review. Unapproved step uploads stay hidden. Curated source figures need review before inclusion. Automated text masking cannot review image contents.
3. An index-only entry lacks source instructions. A reference, a conflicting source or a service-only notice cannot authorize a repair. Keep unverifiable details out of the release. Where applicable, change **Customer guidance** to **Verified for customer use** only after technical verification. Save, review, publish and check the live guide signed out. Withdraw unsafe releases immediately.

## Deployment and storage

- **Vercel** · Choose Next.js, leave the Root Directory at the repository root (default) and choose Node.js 24.x. Use the default npm build. Keep production variables scoped to Production. For ordinary previews, use fictional content and separate credentials if needed. Leave `APP_ORIGIN` blank for changing preview URLs. Never put credentials in variables prefixed with `NEXT_PUBLIC_`.
- **Temporary Vercel sessions** · In demo mode (`SUPPORT_MODE=preview`) without a database URL, Vercel uses SQLite in the instance's temporary directory. Cold starts or another instance may show fresh sample data. Changes are shared by visitors on the same instance. Do not enter real data or keys. Use PostgreSQL before multi-user review.
- **Local** · Without a database URL, SQLite is stored under `.data/`, configurable through `SUPPORT_DATA_DIR`.
- **Docker Compose** · From the repository root, copy `.env.example` to `.env`, set independent values for `ADMIN_PASSWORD`, `SESSION_SECRET` and `POSTGRES_PASSWORD`, then run `docker compose up -d --build`. The app binds to 127.0.0.1 on port 3000 by default. PostgreSQL 17 uses a named volume on a private network. Run `docker compose down` to stop. Keep the volume and back up the database and session secret securely. Set `APP_ORIGIN` to the exact HTTPS origin behind a reverse proxy. Enable `TRUST_PROXY` only if that proxy rewrites X-Real-IP.

## Read-only team testing

Use the protected `team-testing` preview branch. Scope all four variables to that preview branch only. Set `SUPPORT_MODE=team`, a random `TEAM_PASSWORD` of at least 16 characters, an independent random `SESSION_SECRET` and a restricted `TEAM_DATABASE_URL`. Keep production credentials and admin access out of this environment. Only the password gate, chat, guide viewer and current draft illustrations are available. Sessions expire after eight hours and sign-out revokes the session on the server. Chat uses local matching and on-device screenshot OCR. Test conversations never start model requests or create customer issues.

Prepare the snapshot privately before deploying. The PostgreSQL role needs schema usage on `unitree_team` and only these table privileges.

| Table | Fields | Privileges |
| --- | --- | --- |
| `snapshot` | `id integer primary key, body text` | SELECT |
| `media` | `id text primary key, jpeg text` | SELECT |
| `unitree_rate` | `id text primary key, expires bigint, hits integer` | SELECT, INSERT, UPDATE, DELETE |

Store the sanitized workspace JSON at row 1. Include active products and internal draft projections in `entries`. Remove source fields, review metadata, private links, model settings, customer data and revision history. Use empty arrays for issues, audit and history, and empty objects for live, seen and revoked. Replace instructions awaiting safety approval with a review notice and empty steps. Copy only referenced images, indexed by SHA-256, with base64 JPEG values. Check that the preview role has no access to live tables. A code deployment does not refresh the snapshot. Recreate the sanitized snapshot in a transaction to remove superseded content.

Send the preview link and team password separately. To end a test, revoke the share link and disable the preview database role. Existing deployments retain their environment variables until redeployed or removed.

## Private review and production

1. In the existing Vercel project, connect `Msy-yy/Msy-yy-unitree-support` with the GitHub integration. Select `main` as the production branch. Leave Root Directory at the repository root, use the Next.js preset and choose Node.js 24.x. Keep fork protection enabled. After merging a pull request, verify that the Production deployment is **Ready** and shows the expected commit SHA.
2. Preserve the existing Production values of `SUPPORT_MODE=live`, `DATABASE_URL`, `SESSION_SECRET` and `ADMIN_PASSWORD`. The session secret also protects stored provider credentials and consented reports. Back it up securely apart from the database. For a fresh, separate installation, use a dedicated PostgreSQL database and new secrets. A live Vercel instance requires durable storage. A fresh live workspace starts with product metadata only and excludes sample guides from customer results.
3. From a trusted private machine with Node 24, run `npm ci` at the repository root. Keep source documents and extracted packages outside the checkout. A package contains a `drafts.json` array matching the Entry schema and optionally a `media/` directory of JPEG files named by SHA-256 digest. A step references `/api/support/media/<digest>`. Only internal drafts with explicit products and source text are accepted. Original Drive links and review notes are administrator-only metadata.
4. Run `npm run import:private -- /absolute/path/to/package --check` to validate before writing. In the shell, supply `SUPPORT_MODE=live` and the target `DATABASE_URL` securely, or an explicit `SUPPORT_DATA_DIR` for local SQLite. Then run `npm run import:private -- /absolute/path/to/package`. The importer skips existing IDs to protect manual edits. It never publishes drafts and does not call external models. This data step is separate from Git builds.
5. Verify counts in **Documents** and **Guides**. In **Test chat**, the signed-in administrator can simulate questions against all current revisions including unverified drafts. The default **Local · drafts** mode runs entirely in your browser. The optional AI modes are described below. Tests never publish content or record a customer issue. Check each source, image, warning, model and sensitive reference. Explicitly set appropriate guides to public, save, review and publish. Check anonymous results in a separate session. Withdraw any guide needing correction.
6. Keep a secure database backup. Before a production cutover, verify a new deployment can still read drafts, images and published revisions. Rotate passwords independently of the stable session secret. Connect real contact channels before inviting customers.

The workspace stores its versioned text snapshot atomically. The admin workspace returns a revision index. Opening a version loads the selected record through a separate authenticated request. An authenticated maintainer may stage up to 100 existing internal drafts with the `stageRevisions` operation. This preserves source attribution, requires the current version, and never reviews or publishes them. Imported illustrations are stored separately in the database and served with access checks against current releases. Admin lists display at most 100 entries per page. Request bodies are capped at 4 MB, and the workspace snapshot sent to the editor is limited to 3.4 MB before audit and issue data. Move to database-backed pagination before scaling beyond this limit.

## Private Help Center collection

Open `/admin#collection` to search source titles, English topic labels, keywords and original body text. Filter by section, category, product, linked guide or missing source body. A guide editor links back to matching articles. **Download all articles** produces a printable HTML reference with original media links. Keep downloads internal.

The authenticated endpoints under `/api/support/collection` use separate, versioned tables in the existing database. Imports stage up to 50 articles per request and activate a complete manifest in one transaction. Back up `unitree_help_articles` and `unitree_help_versions` with the main database. The source collection, review notes and search indexes stay private. An authenticated administrator can submit a complete version-matched `releaseReviewed` manifest once. The initial import can create public English answers and linked references or hold material for review. **Import review** records this initial decision. Check **Guides** for the current release, including any subsequently approved excerpts, illustrations and labeled references.

### Conversation checks

In **Test chat → AI · published**, use G1 with the relevant live guides. Ask “motor overheating”, select **Body joint** and **At startup**, then check that the response uses the observations and preserves the safety limits. Follow with “how to measure voltage”. Distinguish an existing app alert or reading from physical measurement, which requires qualified service. In a new chat ask “how to replace the waist motor”. Check the waist-specific figure and explanation where available. A location diagram alone cannot establish a need or procedure for replacement.

## Outcomes, access and cleanup

**Overview → Case outcomes → Show breakdown** groups live problems by model, fault, guide, repeated problem, reason, SOP gap/conflict or contact channel. **Confirmed resolution** divides customer-confirmed cases by all recorded cases, including unknown outcomes. The portal counts anonymous problems across turns. Team and admin test chats are excluded. Browser or network interruptions can cause missing events.

| Outcome | When recorded |
| --- | --- |
| Active | Troubleshooting or clarification continues, including prompts with a safety warning. |
| Solved | The customer explicitly confirms resolution. |
| Handoff | The customer selects a configured channel. Delivery and ticket creation cannot be verified. |
| Safety | Troubleshooting ends for safety reasons before a channel is selected. |
| Unknown | The customer leaves an active problem or it is inactive for 30 minutes. |

Each SOP counts once per problem and receives its final outcome, so guide totals may exceed the number of cases. Repeats group two or more problems with the same model, fault category and last guide. The service keeps anonymous case keys, timing and classification data indefinitely, without raw questions, serial numbers or pictures. **Unresolved issues** separately groups support referrals. Changing its review status does not change customer outcomes.

Under **Unresolved issues → Shared reports**, an administrator can read a consented summary, select **Delete report** or set **Keep for** to 1–365 days (default 90). A shorter period immediately removes older reports from the live database. Deletion preserves anonymous statistics. Apply a separate expiry policy to backups.

- Allow the application database role to create and maintain `unitree_case_stats`, `unitree_case_guides`, `unitree_case_preferences`, `unitree_case_reports` and their indexes. They initialize on first use.
- Vercel schedules production cleanup daily at 03:12 UTC in `vercel.json`. Set a strong `CRON_SECRET` in Production and redeploy. Check the cron run for a successful `GET /api/support/cases`. Vercel supplies the bearer token automatically.
- For self-hosting, schedule the same GET daily. If setting `CRON_SECRET`, pass it to the app container via a Compose override and supply `Authorization: Bearer <CRON_SECRET>` from the scheduler. Without a secret this route can only trigger scheduled expiry and returns no report data. Loading admin case statistics or changing retention also purges expired reports.

## Matching and privacy

- The server filters live public revisions by active product, matches explicit codes, titles and synonyms, and ranks text from summaries, keywords and steps. It combines optional semantic results with the local ranking. Ambiguity triggers a question. Unmatched, risky or unsuccessful cases lead to contact options. The handoff queue records topic labels, model, reason, count and time. It excludes transcripts and photos. The issue queue is capped at 300 groups and expires after 90 days of inactivity.
- Customer phrasing is matched against the active model and current public revisions. The optional synonyms in `lib/topics.json` are keyed by guide ID and version. They contain search terms only. New revisions still match on their published text, and previous aliases expire automatically. Revalidate synonyms when an article changes.
- For an ambiguous question the customer confirms a candidate. The server resolves that choice again against the current published result set. A withdrawn or superseded guide cannot be opened from an old result.
- Parallel conditions, such as a red indicator on first use versus during operation, use the revision-specific rules in `lib/alternatives.ts`. When editing a decision table, check row order, warnings and figure associations, then update and test the revision mapping. An error-code table selects only the matching row. A title-only entry prompts for symptoms and supplies no instructions.
- Use **Admin → Test chat → AI · published** to check a customer conversation without adding it to the case statistics. Start with the symptom, select a matching option and check the active step, warning and next reply. For private drafts only the initial sanitized question can go to a provider. Subsequent choices and questions are handled locally until a new test starts.
- By default, screenshots are read locally with English OCR. Only confirmed text is sent. Chat history is held in tab memory. The admin console requires a signed HttpOnly session. Model credentials are encrypted at rest with a key derived from the server secret.
- Model use is optional and off by default. Allow only approved HTTPS hosts in `MODEL_ALLOWED_HOSTS` and configure each role under **AI models**. The OpenAI preset uses the Responses API and the other chat presets use compatible Chat Completions endpoints. See provider access below. Semantic suggestions require customer confirmation. Instructions always come from a released guide.
- Set `AI_IMPORT=1` only after approving transmission of extracted source text to the chat provider. Optional topic splitting and keyword suggestions still require human review. With no provider, section parsing runs locally.
- Add and enable models under **Products** and assign their guides explicitly. Company sign-in, serial-number lookup and external knowledge sync are future integrations. The default ticket integration opens a portal. The optional [ticket adapter](./lib/ticket.ts) requires a separate first-party API. Keep credentials on the server and use the case ID for idempotency. Its consent screen covers only the reviewed ticket text, case ID, product and guide ID. Saving a support summary requires separate consent.

## Connect a model provider

1. For OpenAI, add `api.openai.com` to `MODEL_ALLOWED_HOSTS` on the server, preserve any other approved hosts and redeploy. The list accepts exact HTTPS hosts separated by commas. Leave `AI_IMPORT` unset or set it to `0` to keep import parsing local. Use a dedicated project key with appropriate limits. Never commit a key.
2. Open `/admin#models`. Under **OpenAI quick setup**, paste the key and select **Apply to 3 roles**. This prepares Chat and Vision with `gpt-6-luna` and Embedding with `text-embedding-3-small`. Reranking remains independent. Select a different available model ID for any role as needed.
3. Click **Test connection** on each role. Each test makes a billable request with synthetic data, without saving changes. A successful test checks the endpoint, model access and expected response shape. It does not measure diagnostic accuracy.
4. Select **Save model settings**. Changes take effect on subsequent requests. Saved keys stay encrypted on the server and cannot be viewed again. Changing the URL or provider requires re-entering that role's key. To stop using a role, disable it and save. Clear the saved key to remove it from the active configuration.
5. Go to `/admin#test` and choose a mode. Use sanitized questions and images only. Check routing with a clear question, a paraphrase, a missing product and an unknown fault code before releasing any guide.

| Test chat mode | Search scope | What leaves this deployment |
| --- | --- | --- |
| Local · drafts | Current revisions, excluding withdrawals | Nothing is sent to a model |
| AI · private search | Current active revisions with local text ranking | Only the administrator's test input, including any image attached for Vision. Chat can rephrase the question. Drafts are never included in model requests |
| AI · published | Current public releases only, using the customer matcher | The question, attached image and relevant public fields as needed. An empty release set skips provider calls |

### Provider access and retrieval

- OpenAI uses `/v1/responses` with strict structured output and `store: false`, plus `/v1/embeddings`. The API project needs permission for both operations. Review the provider's data processing terms before enabling any role.
- Qwen supports Chat, Vision and Embedding. Set the correct regional, workspace-specific compatible base URL if needed. DeepSeek has a Chat preset. Use **Custom** for a company gateway compatible with `chat/completions` (JSON mode), `embeddings` or `rerank` (a results array with index and relevance_score). Approve each exact host in the deployment environment and redeploy before testing. Use the API base URL without an operation suffix. The server rejects redirects.
- For **Custom** Chat Completions gateways such as MiniMax, include the version path required by the gateway (for example `/v1`). The server retries the same address once on a temporary DNS failure or a connection timeout before sending the request. Each attempt has a 14-second limit within the overall search deadline. HTTP errors, interrupted responses and invalid model output never trigger a second inference request.
- Direct matches, safety handoffs and explicit support requests take priority. If a paraphrase needs semantic matching, the platform filters by release and product first, scores the entire eligible set, then passes at most 12 ranked titles and keyword lists to optional topic selection and reranking. The customer confirms a semantic match before viewing instructions. On eligible factual Help Center answers, Chat may select complete statements from a current public summary by index. Missing or invalid selections fall back to the approved text. Provider failures, refusals and invalid responses cannot supply repair steps.
- On first use, Embedding receives the question and batches of published titles, keywords, codes and short summaries. Its document vectors are cached separately in SQLite or PostgreSQL. The cache key includes the provider endpoint, model ID, dimensions, guide ID, release version and indexed text. Updated or withdrawn releases cease to be candidates. Cached vectors may remain on disk. Questions are never stored in the vector cache. Without Embedding the server can rank all eligible guides locally using weighted term vectors.
- Private testing uses local term vectors. Enabling models never uploads the private library, publishes guides or grants access to protected images. The independent `AI_IMPORT` opt-in applies to future manual imports only.

## PostgreSQL traffic and temporary read-only operation

The primary workspace remains in `unitree_preview`. On the first customer read after a change, one worker builds four compressed server-side projections in `unitree_serving`. Catalog, matching, illustration authorization and case attribution read their own projection. A warm request checks the current PostgreSQL row version before reusing data. Rebuilding after 24 hours bounds reuse of database tuple identifiers. A changed release, a hidden product or an administrative edit invalidates the old projections. Normal authentication and rate limits apply on cache hits. Published images have a 12 MiB per-process byte cache with access checked on every request.

Back up the whole database. Pending anonymized issues and deduplication keys live in `unitree_issue_state` and merge atomically into the workspace on the next admin write. Include this table in restores and before switching to older app versions. The serving projection is disposable. The live role needs table and index creation privileges on first start. The separate team role needs no additional privileges.

Run `npm test` with `TEST_POSTGRES_URL` set to a local PostgreSQL maintenance database on `127.0.0.1` at path `/postgres` to include cross-writer cache tests. The suite creates and drops a randomly named empty test database. Keep this setting out of deployments.

### Emergency customer service during a Neon quota suspension

- Use a single deployment with a reviewed, time-limited public release. Keep `recovery-data/` outside Git, outside `public/` and out of the normal deployment. The temporary build needs `recovery-data/release.json` plus only referenced files under `recovery-data/images/<sha256>`. Use the output of `released()` with active products, approved contacts, ISO UTC `capturedAt` and `expiresAt` fields. Never copy a workspace, an export of the admin console, model settings, customer records or raw PDFs into this directory.
- Set `SUPPORT_RECOVERY_SHA256` to the manifest's lowercase SHA-256 digest for the temporary deployment only. The manifest is valid for at most seven days from capture. A new Git deployment without this bundle disables emergency mode. Redeploy the ordinary build immediately if you need to withdraw the snapshot while Neon is unavailable.
- The service tries the primary database on each request. Only an explicit Neon quota error in live mode can activate the pinned bundle. Other failures, private content and expired or corrupt files fail closed. Read-only mode uses per-instance limits, local matching, on-device screenshot OCR, local PDF generation and the configured contact links. Changes, private data, online model calls, analytics and report storage require the primary database. Missed analytics are never backfilled.
- During a valid recovery window, sign in at `/admin` with the usual admin password to view the published guide library and linked procedures. Recovery access uses a separate 30-minute cookie bound to this release and password. Sign out to clear the browser cookies. During suspension the server cannot save audit or revocation records, so never share session cookies. Once the database returns, refresh and sign in again to access the live workspace.
- When Neon accepts requests, the next successful request uses the live database. Check the customer page, an illustrated guide and admin sign-in. Replace the temporary build with a normal deployment. Review **Public network transfer**, **Compute** and **Storage** in the Neon project Overview. Repeated production test runs consume the same allowance as customer requests. Run bulk checks on a local test database.

## Credits

NextChat code retains its [MIT license](./LICENSE). The [Unitree wordmark](https://www.unitree.com/images/0079f8938336436e955ea3a98c4e1e59.svg) and [Go2 image](https://www.unitree.com/images/b38e5a46270a40b2889b9b60a6388519_214x202.png) are Unitree brand assets from the [official site](https://www.unitree.com/go2). Confirm branding approval before a public launch.

## Interactive troubleshooting

See [the guide and procedure workflow](./docs/PR_SUMMARY.md) for editing, publishing, withdrawal, privacy checks, interactive routing and deployment. The 225 procedures share the original SOP release boundaries. Only the protected application routes serve current procedures and their reviewed illustrations.
