# Skill catalog

Built by sf_catalog on 2026-12-10T17:53:43.039Z: 72 skills in 6 repos. One row each in catalog.jsonl (this folder);
this page is for reading. Status: released (a department or factory repo), legacy (an old skill repo, read only).

Not read this run (the read App has no access): IT-skills, Common-Skills, Manager-Skills, MKT-Content-Skills, MKT-Shopee-Skills, MKT-Tiktok-Skills.

## Count

| department | dept-hr-admin | dept-it | dept-mkt-ecom | dept-mkt-social | dept-production | skill-factory | total |
|---|---:|---:|---:|---:|---:|---:|---:|
| it |  | 52 |  |  |  |  | 52 |
| shopee |  |  | 6 |  |  |  | 6 |
| content |  |  |  | 2 |  |  | 2 |
| common |  | 1 | 1 |  |  | 2 | 4 |
| manager |  | 1 |  |  |  |  | 1 |
| hr | 1 |  |  |  |  |  | 1 |
| production |  |  |  |  | 6 |  | 6 |
| total | 1 | 54 | 7 | 2 | 6 | 2 | 72 |

## it

IT staff: backend and database engineering, payment gateways, security and incident response, infrastructure and DevOps, data work.

| skill | repo | status | version | what it does | labels | closest | review |
|---|---|---|---|---|---|---|---|
| [ai-agent-and-retrieval-review](https://github.com/DElements-Lab/dept-it/blob/HEAD/skills/it-auto/ai-agent-and-retrieval-review/SKILL.md) | dept-it | released | skills/v1.0.0 | Reviews AI agent code, retrieval deltas, execution traces, and tool-approval designs in a web chat to catch regressions and security gaps. |  | prometheus-monitoring-design-review 0.401, vietqr-payload-and-code-review 0.397, webhook-design-chat-review 0.392 | pass |
| [api-design](https://github.com/DElements-Lab/dept-it/blob/HEAD/skills/it-backend/api-design/SKILL.md) | dept-it | released | skills/v1.0.0 | Design and audit production RESTful HTTP APIs and OpenAPI 3.1 contracts for NestJS, Express, and Laravel. |  | backend-architecture 0.14, secure-coding 0.105, queue-background-jobs 0.085 | warn: gemini_web |
| [auth-implementation](https://github.com/DElements-Lab/dept-it/blob/HEAD/skills/it-appsec/auth-implementation/SKILL.md) | dept-it | released | skills/v1.0.0 | Implements and hardens authentication, password hashing, session or JWT management, OAuth 2.0 PKCE, and authorization in Laravel and NestJS. |  | secure-coding 0.092, secrets-management 0.086, api-design 0.084 | fail: gemini_web, safe |
| [backend-architecture](https://github.com/DElements-Lab/dept-it/blob/HEAD/skills/it-backend/backend-architecture/SKILL.md) | dept-it | released | skills/v1.0.0 | Enforce production backend architecture for NestJS, Express, and Laravel on MySQL 8, PostgreSQL, and Redis. |  | queue-background-jobs 0.168, api-design 0.14, docker-deployment 0.13 | warn: gemini_web |
| [codegraph](https://github.com/DElements-Lab/dept-it/blob/HEAD/programs/harness-ops/macmini/skills/codegraph/SKILL.md) | dept-it | released | skills/v1.0.0 | Answers read-only questions about company app code indexed in the local Harness CodeGraph. | tiktok | codegraph 1, hoh-evidence-repair 0.227, harness-oss 0.148 | fail: gemini_web, not_duplicate |
| [data-architecture](https://github.com/DElements-Lab/dept-it/blob/HEAD/skills/it-data/data-architecture/SKILL.md) | dept-it | released | skills/v1.0.0 | Design the analytics data platform for a small or mid-size company covering OLTP versus OLAP separation, lakehouse storage, batch versus str |  | vector-data-pipeline 0.131, webflow-cms-api 0.094, llm-agent-security 0.063 | pass |
| [database-repositories-skill](https://github.com/DElements-Lab/dept-it/blob/HEAD/skills/it-backend/database-repositories-skill/SKILL.md) | dept-it | released | skills/v1.0.0 | Maintain a curated reference of top open-source database repositories and compile user requirements into a structured repository recommendat |  | de-vibecoding-skill 0.331, harness-oss 0.099, vector-data-pipeline 0.071 | pass |
| [de-vibecoding-skill](https://github.com/DElements-Lab/dept-it/blob/HEAD/skills/it-engineering/de-vibecoding-skill/SKILL.md) | dept-it | released | skills/v1.0.0 | Maintains a source-linked conversation context graph and compiles user intent into a VIBECODE execution prompt before substantive work. |  | database-repositories-skill 0.331, harness-oss 0.069, article-to-short-video-script 0.062 | pass |
| [declarative-policy-design-review](https://github.com/DElements-Lab/dept-it/blob/HEAD/skills/it-auto/declarative-policy-design-review/SKILL.md) | dept-it | released | skills/v1.0.0 | Separates hardcoded authorization rules into declarative allow or deny policies and fail-closed test cases using a chat assistant. |  | draft-and-review-yara-rules 0.399, shopee-listing-seo-optimization 0.392, prometheus-monitoring-design-review 0.384 | pass |
| [dependency-security](https://github.com/DElements-Lab/dept-it/blob/HEAD/skills/it-appsec/dependency-security/SKILL.md) | dept-it | released | skills/v1.0.0 | Secures third-party dependencies and supply chains across npm and Composer via lockfiles, vulnerability audits, install-script containment,  |  | security-auditing 0.157, secrets-management 0.093, docker-deployment 0.074 | fail: gemini_web, safe |
| [dept-brain](https://github.com/DElements-Lab/dept-it/blob/HEAD/programs/harness-ops/macmini/skills/dept-brain/SKILL.md) | dept-it | released | skills/v1.0.0 | Hands a well-defined code, document, or research task to the Department Brain sandbox harness for building, checking, and branch delivery. |  | codegraph 0.14, codegraph 0.14, dept-it-setup 0.129 | warn: gemini_web |
| [dept-it-setup](https://github.com/DElements-Lab/dept-it/blob/HEAD/.agents/skills/dept-it-setup/SKILL.md) | dept-it | released | skills/v1.0.0 | Routes an authorized IT request to the approved project source, skill, and handoff. |  | dept-production-setup 0.391, dept-mkt-social-setup 0.389, dept-mkt-ecom-setup 0.351 | pass |
| [docker-deployment](https://github.com/DElements-Lab/dept-it/blob/HEAD/skills/it-backend/docker-deployment/SKILL.md) | dept-it | released | skills/v1.0.0 | Build hardened multi-stage production Dockerfiles, Docker Compose topologies, and zero-downtime GitHub Actions CI/CD pipelines for Node.js a |  | secrets-management 0.204, security-auditing 0.184, backend-architecture 0.13 | fail: gemini_web, safe |
| [draft-and-review-yara-rules](https://github.com/DElements-Lab/dept-it/blob/HEAD/skills/it-auto/draft-and-review-yara-rules/SKILL.md) | dept-it | released | skills/v1.0.0 | Drafts and reviews pattern-based YARA detection rules in a web chat for classifying suspicious artifacts and security indicators. |  | ui-design-brief-and-review 0.414, prometheus-monitoring-design-review 0.409, shopee-listing-seo-optimization 0.408 | pass |
| [ecommerce-seo](https://github.com/DElements-Lab/dept-it/blob/HEAD/skills/it-ecommerce/ecommerce-seo/SKILL.md) | dept-it | released | skills/v1.0.0 | Architect and validate e-commerce technical SEO implementations including Merchant Listing JSON-LD, ProductGroup variants, shipping and retu | content | technical-seo-audit 0.147, shopee-listing-seo-optimization 0.107, webflow-development 0.082 | fail: gemini_web, safe |
| [harness-oss](https://github.com/DElements-Lab/dept-it/blob/HEAD/programs/harness-ops/macmini/skills/harness-oss/SKILL.md) | dept-it | released | skills/v1.0.0 | Reads repositories, pull requests, pipelines, executions, and step logs from the local Harness Open Source REST API. |  | codegraph 0.148, codegraph 0.148, hoh-evidence-repair 0.124 | fail: gemini_web, safe |
| [hoh-evidence-repair](https://github.com/DElements-Lab/dept-it/blob/HEAD/harness.io/worker-skills/hoh-evidence-repair/SKILL.md) | dept-it | released | skills/v1.0.0 | Implements or repairs a scoped Harness program from an approved brief and reproducible evidence. |  | hoh-evidence-review 0.446, codegraph 0.227, codegraph 0.227 | warn: gemini_web |
| [hoh-evidence-review](https://github.com/DElements-Lab/dept-it/blob/HEAD/harness.io/worker-skills/hoh-evidence-review/SKILL.md) | dept-it | released | skills/v1.0.0 | Reviews a pinned candidate independently against the approved program brief, architecture, and protected spec. |  | hoh-evidence-repair 0.446, codegraph 0.117, codegraph 0.117 | warn: gemini_web |
| [it-infrastructure-security](https://github.com/DElements-Lab/dept-it/blob/HEAD/skills/it-security/it-infrastructure-security/SKILL.md) | dept-it | released | skills/v1.0.0 | Hardens and audits a small company IT estate covering macOS and Windows WSL2 endpoints, SSH, Cloudflare Tunnel and Access, backups, MFA and  |  | docker-deployment 0.093, factory-mac-dry-run 0.078, security-auditing 0.075 | fail: gemini_web, safe |
| [llm-agent-security](https://github.com/DElements-Lab/dept-it/blob/HEAD/skills/it-security/llm-agent-security/SKILL.md) | dept-it | released | skills/v1.0.0 | Secures LLM applications and tool-using AI agents against prompt injection, excessive agency, data exfiltration, and secret leakage per OWAS |  | llm-eval-harness 0.148, secrets-management 0.107, security-auditing 0.089 | fail: gemini_web, safe |
| [llm-eval-harness](https://github.com/DElements-Lab/dept-it/blob/HEAD/skills/it-ai-backend/llm-eval-harness/SKILL.md) | dept-it | released | skills/v1.0.0 | Builds automated evaluation datasets, metrics, LLM-as-judge scoring, CI regression gates, and monitoring for LLM features. |  | llm-agent-security 0.148, docker-deployment 0.096, llm-serving 0.094 | warn: gemini_web |
| [llm-serving](https://github.com/DElements-Lab/dept-it/blob/HEAD/skills/it-ai-backend/llm-serving/SKILL.md) | dept-it | released | skills/v1.0.0 | Guides serving and calling LLMs from backends with resilient retries, fallback chains, version pinning, and rate or cost budgets. |  | rag-service 0.152, llm-eval-harness 0.094, vector-data-pipeline 0.092 | fail: gemini_web, safe |
| [local-inference-pilot-review](https://github.com/DElements-Lab/dept-it/blob/HEAD/skills/it-auto/local-inference-pilot-review/SKILL.md) | dept-it | released | skills/v1.0.0 | Reviews local LLM inference server pilot plans, network security configs, API contracts, and component licenses in a chat assistant. |  | plan-react-ui-library-pilot 0.461, webhook-design-chat-review 0.424, stripe-go-integration-review 0.397 | pass |
| [observability](https://github.com/DElements-Lab/dept-it/blob/HEAD/skills/it-backend/observability/SKILL.md) | dept-it | released | skills/v1.0.0 | Implement full-stack backend observability including structured JSON logging, W3C Trace Context propagation, PII redaction, Prometheus RED/U |  | backend-architecture 0.122, queue-background-jobs 0.089, api-design 0.083 | fail: gemini_web, safe |
| [passive-domain-inventory-plan](https://github.com/DElements-Lab/dept-it/blob/HEAD/skills/it-auto/passive-domain-inventory-plan/SKILL.md) | dept-it | released | skills/v1.0.0 | Plans an authorized passive domain inventory and reviews regex filtering and API source governance in a web chat. |  | webhook-design-chat-review 0.416, plan-react-ui-library-pilot 0.402, ui-design-brief-and-review 0.389 | pass |
| [paygate-engineering](https://github.com/DElements-Lab/dept-it/blob/HEAD/skills/it-backend/paygate-engineering/SKILL.md) | dept-it | released | skills/v1.0.0 | Design, implement, optimize, and operate high-reliability Payment Gateway systems following architectural, distributed transaction, reconcil |  | secrets-management 0.087, vietqr-payload-and-code-review 0.081, stripe-python-integration-review 0.075 | warn: gemini_web |
| [plan-react-ui-library-pilot](https://github.com/DElements-Lab/dept-it/blob/HEAD/skills/it-auto/plan-react-ui-library-pilot/SKILL.md) | dept-it | released | skills/v1.0.0 | Plan and review a React UI library pilot for an admin dashboard in a web chat using Mantine compatibility, integration, and security-fix cri |  | ui-design-brief-and-review 0.463, local-inference-pilot-review 0.461, plan-tailwind-cn-migration 0.416 | pass |
| [plan-tailwind-cn-migration](https://github.com/DElements-Lab/dept-it/blob/HEAD/skills/it-auto/plan-tailwind-cn-migration/SKILL.md) | dept-it | released | skills/v1.0.0 | Plan a migration from tailwind-merge and clsx to the cn utility using a chat assistant to review compatibility, configuration, and verificat |  | stripe-go-integration-review 0.422, plan-react-ui-library-pilot 0.416, webhook-service-readiness-review 0.411 | pass |
| [prometheus-monitoring-design-review](https://github.com/DElements-Lab/dept-it/blob/HEAD/skills/it-auto/prometheus-monitoring-design-review/SKILL.md) | dept-it | released | skills/v1.0.0 | Review service monitoring designs, metric schemas, and container guardrails in a web chat assistant before deploying Prometheus. |  | webhook-service-readiness-review 0.513, ui-design-brief-and-review 0.412, draft-and-review-yara-rules 0.409 | pass |
| [queue-background-jobs](https://github.com/DElements-Lab/dept-it/blob/HEAD/skills/it-backend/queue-background-jobs/SKILL.md) | dept-it | released | skills/v1.0.0 | Architect reliable asynchronous queues, background workers, and schedulers using BullMQ on Node.js and Laravel Queues on Redis, database, or |  | backend-architecture 0.168, docker-deployment 0.105, observability 0.089 | warn: gemini_web |
| [rag-service](https://github.com/DElements-Lab/dept-it/blob/HEAD/skills/it-ai-backend/rag-service/SKILL.md) | dept-it | released | skills/v1.0.0 | Builds production RAG backends in Python FastAPI with hybrid retrieval, reranking, context token budgets, and bounded timeouts. |  | vector-data-pipeline 0.223, llm-serving 0.152, backend-architecture 0.1 | fail: gemini_web, safe |
| [secrets-management](https://github.com/DElements-Lab/dept-it/blob/HEAD/skills/it-appsec/secrets-management/SKILL.md) | dept-it | released | skills/v1.0.0 | Prevents secret leakage into codebases and manages credential lifecycles across Git, Docker, and GitHub Actions CI/CD. |  | docker-deployment 0.204, security-auditing 0.127, llm-agent-security 0.107 | fail: gemini_web, safe |
| [secure-coding](https://github.com/DElements-Lab/dept-it/blob/HEAD/skills/it-appsec/secure-coding/SKILL.md) | dept-it | released | skills/v1.0.0 | Enforces defensive coding patterns to prevent SQL injection, XSS, CSRF, SSRF, and unsafe file handling in Laravel and Node.js. |  | security-auditing 0.112, api-design 0.105, auth-implementation 0.092 | fail: gemini_web, safe |
| [security-auditing](https://github.com/DElements-Lab/dept-it/blob/HEAD/skills/it-appsec/security-auditing/SKILL.md) | dept-it | released | skills/v1.0.0 | Audits PHP Laravel and Node.js applications for vulnerabilities using threat modeling, prioritized manual review, and SAST/SCA scanners. |  | docker-deployment 0.184, dependency-security 0.157, secrets-management 0.127 | warn: gemini_web |
| [separate-kubernetes-readiness-and-liveness-probes](https://github.com/DElements-Lab/dept-it/blob/HEAD/skills/it-auto/separate-kubernetes-readiness-and-liveness-probes/SKILL.md) | dept-it | released | skills/v1.0.1 | Define how to separate Kubernetes readiness and liveness probes when configuring or reviewing service health checks so temporary issues do n |  | prometheus-monitoring-design-review 0.404, webhook-service-readiness-review 0.401, declarative-policy-design-review 0.363 | pass |
| [shopify-admin-automation](https://github.com/DElements-Lab/dept-it/blob/HEAD/skills/it-shopify/shopify-admin-automation/SKILL.md) | dept-it | released | skills/v1.0.0 | Manages Shopify backend automation via the GraphQL Admin API including Bulk Operations, inventory sync with compare-and-swap and idempotency |  | shopify-app-development 0.285, shopify-development 0.229, shopify-headless-hydrogen 0.087 | warn: gemini_web |
| [shopify-app-development](https://github.com/DElements-Lab/dept-it/blob/HEAD/skills/it-shopify/shopify-app-development/SKILL.md) | dept-it | released | skills/v1.0.0 | Governs embedded Shopify apps built with Node.js/Remix templates including token exchange auth, mandatory GDPR webhooks, Billing API, Checko |  | shopify-admin-automation 0.285, shopify-development 0.273, shopify-theme-development 0.135 | warn: gemini_web |
| [shopify-development](https://github.com/DElements-Lab/dept-it/blob/HEAD/skills/it-ecommerce/shopify-development/SKILL.md) | dept-it | released | skills/v1.0.0 | Develops, optimizes, and audits Shopify apps, Online Store 2.0 themes, Hydrogen storefronts, and Checkout Extensibility modules using Admin  |  | shopify-app-development 0.273, shopify-admin-automation 0.229, shopify-headless-hydrogen 0.179 | pass |
| [shopify-headless-hydrogen](https://github.com/DElements-Lab/dept-it/blob/HEAD/skills/it-shopify/shopify-headless-hydrogen/SKILL.md) | dept-it | released | skills/v1.0.0 | Architects headless Shopify storefronts with Hydrogen on Oxygen covering Storefront API caching, Markets contextual pricing, Customer Accoun | content | shopify-development 0.179, shopify-app-development 0.117, shopify-admin-automation 0.087 | pass |
| [shopify-theme-development](https://github.com/DElements-Lab/dept-it/blob/HEAD/skills/it-shopify/shopify-theme-development/SKILL.md) | dept-it | released | skills/v1.0.0 | Executes Shopify Online Store 2.0 theme work covering JSON templates, sections and nested blocks, Liquid performance and security, dynamic s |  | shopify-development 0.161, shopify-app-development 0.135, shopify-headless-hydrogen 0.078 | pass |
| [stripe-go-integration-review](https://github.com/DElements-Lab/dept-it/blob/HEAD/skills/it-auto/stripe-go-integration-review/SKILL.md) | dept-it | released | skills/v1.0.0 | Review Go payment integration code and plan Stripe SDK migrations in a web chat assistant using recommended client, authentication, retry, a |  | stripe-python-integration-review 0.491, webhook-design-chat-review 0.48, vietqr-payload-and-code-review 0.475 | pass |
| [stripe-python-integration-review](https://github.com/DElements-Lab/dept-it/blob/HEAD/skills/it-auto/stripe-python-integration-review/SKILL.md) | dept-it | released | skills/v1.0.0 | Review Python Stripe payment integration code and dependency configs in a web chat to catch legacy patterns, object handling bugs, retry gap |  | stripe-go-integration-review 0.491, vietqr-payload-and-code-review 0.302, ai-agent-and-retrieval-review 0.264 | warn: gemini_web |
| [technical-seo-audit](https://github.com/DElements-Lab/dept-it/blob/HEAD/skills/it-ecommerce/technical-seo-audit/SKILL.md) | dept-it | released | skills/v1.0.0 | Executes automated and manual technical SEO audits across crawlability, indexability, canonicalization, redirect chains, structured data, JS | content | ecommerce-seo 0.147, shopee-listing-seo-optimization 0.085, webflow-development 0.081 | fail: gemini_web, safe |
| [ui-design-brief-and-review](https://github.com/DElements-Lab/dept-it/blob/HEAD/skills/it-auto/ui-design-brief-and-review/SKILL.md) | dept-it | released | skills/v1.0.0 | Draft an industry-tailored UI design brief and review interface layouts for text resilience and accessibility in Gemini chat before building |  | motion-video-style-brief 0.465, plan-react-ui-library-pilot 0.463, webhook-service-readiness-review 0.431 | pass |
| [vector-data-pipeline](https://github.com/DElements-Lab/dept-it/blob/HEAD/skills/it-data/vector-data-pipeline/SKILL.md) | dept-it | released | skills/v1.0.0 | Build pipelines that vectorize company data for RAG and semantic search covering parsing, chunking, embedding versioning, access-control fil |  | rag-service 0.223, data-architecture 0.131, llm-serving 0.092 | fail: gemini_web, safe |
| [vietqr-payload-and-code-review](https://github.com/DElements-Lab/dept-it/blob/HEAD/skills/it-auto/vietqr-payload-and-code-review/SKILL.md) | dept-it | released | skills/v1.0.0 | Review VietQR payment payloads and integration code in a web chat when building or auditing bank transfer QR workflows. |  | stripe-go-integration-review 0.475, webhook-design-chat-review 0.434, webhook-service-readiness-review 0.406 | pass |
| [webflow-apps-and-mcp](https://github.com/DElements-Lab/dept-it/blob/HEAD/skills/it-webflow/webflow-apps-and-mcp/SKILL.md) | dept-it | released | skills/v1.0.0 | Directs building Webflow Apps, structuring Hybrid logic, deploying Designer Extensions, and operating the Webflow MCP server securely. |  | webflow-development 0.383, webflow-cms-api 0.212, webflow-site-building 0.206 | warn: gemini_web |
| [webflow-cms-api](https://github.com/DElements-Lab/dept-it/blob/HEAD/skills/it-webflow/webflow-cms-api/SKILL.md) | dept-it | released | skills/v1.0.0 | Manages Webflow CMS data via Data API v2 focusing on CRUD, bulk sync, localization limits, asset uploads, and OAuth webhook signature valida |  | webflow-development 0.291, webflow-apps-and-mcp 0.212, webflow-site-building 0.153 | pass |
| [webflow-development](https://github.com/DElements-Lab/dept-it/blob/HEAD/skills/it-ecommerce/webflow-development/SKILL.md) | dept-it | released | skills/v1.0.0 | Builds, syncs, and debugs Webflow sites using Data API v2, TypeScript SDK, Custom Code API, webhooks, and the official Webflow MCP server. |  | webflow-apps-and-mcp 0.383, webflow-cms-api 0.291, webflow-site-building 0.203 | warn: gemini_web |
| [webflow-site-building](https://github.com/DElements-Lab/dept-it/blob/HEAD/skills/it-webflow/webflow-site-building/SKILL.md) | dept-it | released | skills/v1.0.0 | Guides constructing Webflow layouts using Finsweet Client-First conventions, GSAP Interactions, Custom Code API injection limits, and access | content | webflow-apps-and-mcp 0.206, webflow-development 0.203, webflow-cms-api 0.153 | fail: safe |
| [webhook-design-chat-review](https://github.com/DElements-Lab/dept-it/blob/HEAD/skills/it-auto/webhook-design-chat-review/SKILL.md) | dept-it | released | skills/v1.0.0 | Review webhook handler code, contracts, and key rotation plans in a web chat using Standard Webhooks verification and reliability practices. |  | webhook-service-readiness-review 0.551, stripe-go-integration-review 0.48, vietqr-payload-and-code-review 0.434 | pass |
| [webhook-service-readiness-review](https://github.com/DElements-Lab/dept-it/blob/HEAD/skills/it-auto/webhook-service-readiness-review/SKILL.md) | dept-it | released | skills/v1.0.0 | Review a webhook delivery design and configuration in a web chat before deploying to production. |  | webhook-design-chat-review 0.551, prometheus-monitoring-design-review 0.513, stripe-go-integration-review 0.455 | pass |

## shopee

MKT Shopee staff: Shopee shop listings and product content, promotions and vouchers, buyer chat, shop performance reports.

| skill | repo | status | version | what it does | labels | closest | review |
|---|---|---|---|---|---|---|---|
| [draft-shopee-task-packet](https://github.com/DElements-Lab/dept-mkt-ecom/blob/HEAD/skills/shopee-auto/draft-shopee-task-packet/SKILL.md) | dept-mkt-ecom | released | skills/v1.0.0 | Drafts a structured Shopee task packet with lane, layer, status, acceptance criteria, and handoff details from a raw request using a web cha |  | shopee-listing-seo-optimization 0.475, shopee-penalty-and-fulfillment-triage 0.441, shopee-affiliate-campaign-tracking 0.431 | pass |
| [example-hello](https://github.com/DElements-Lab/dept-mkt-ecom/blob/HEAD/shopee/skills/example-hello/SKILL.md) | dept-mkt-ecom | released | skills/v1.0.0 | Replies with a fixed confirmation line to verify that the example-hello test skill is installed by skills-sync. |  | auto-hello 0.433, manager-hello 0.399, common-hello 0.389 | pass |
| [shopee-affiliate-campaign-tracking](https://github.com/DElements-Lab/dept-mkt-ecom/blob/HEAD/skills/shopee-auto/shopee-affiliate-campaign-tracking/SKILL.md) | dept-mkt-ecom | released | skills/v1.0.0 | Organizes Shopee affiliate campaigns in a web chat by tracking agency deliverables, verifying KOL rankings, drafting sample briefs, and summ |  | draft-shopee-task-packet 0.431, shopee-penalty-and-fulfillment-triage 0.423, shopee-listing-seo-optimization 0.41 | pass |
| [shopee-listing-seo-optimization](https://github.com/DElements-Lab/dept-mkt-ecom/blob/HEAD/skills/shopee-auto/shopee-listing-seo-optimization/SKILL.md) | dept-mkt-ecom | released | skills/v1.0.0 | Drafts and reviews SEO product titles, descriptions, attributes, and sale prefixes for Shopee listings using a web chat assistant. | content | draft-shopee-task-packet 0.475, shopee-penalty-and-fulfillment-triage 0.442, shopee-live-session-planner 0.428 | pass |
| [shopee-live-session-planner](https://github.com/DElements-Lab/dept-mkt-ecom/blob/HEAD/skills/shopee-auto/shopee-live-session-planner/SKILL.md) | dept-mkt-ecom | released | skills/v1.0.0 | Plans a phased Shopee Live run sheet, promotional pacing, host checkout cues, compliance checks, and margin safety in a web chat before goin |  | shopee-penalty-and-fulfillment-triage 0.433, shopee-listing-seo-optimization 0.428, draft-shopee-task-packet 0.417 | pass |
| [shopee-penalty-and-fulfillment-triage](https://github.com/DElements-Lab/dept-mkt-ecom/blob/HEAD/skills/shopee-auto/shopee-penalty-and-fulfillment-triage/SKILL.md) | dept-mkt-ecom | released | skills/v1.0.0 | Assesses Shopee penalty risks, triages order fulfillment incidents to protect delivery metrics, and prepares appeal evidence in a web chat. |  | shopee-listing-seo-optimization 0.442, draft-shopee-task-packet 0.441, shopee-live-session-planner 0.433 | pass |

## content

MKT Content staff: content for all channels: video editing, design, copywriting, content calendars, SEO, marketing plans.

| skill | repo | status | version | what it does | labels | closest | review |
|---|---|---|---|---|---|---|---|
| [codegraph](https://github.com/DElements-Lab/dept-mkt-social/blob/HEAD/programs/codegraph/skill/codegraph/SKILL.md) | dept-mkt-social | released | blob-e1dcbe3403a0 | Answers read-only questions about company app code indexed in the local Harness CodeGraph. | tiktok | codegraph 1, hoh-evidence-repair 0.227, harness-oss 0.148 | fail: gemini_web, not_duplicate |
| [dept-mkt-social-setup](https://github.com/DElements-Lab/dept-mkt-social/blob/HEAD/.agents/skills/dept-mkt-social-setup/SKILL.md) | dept-mkt-social | released | blob-1b94d416f294 | Routes an authorized Marketing Social request to the approved source, skill, and handoff. |  | dept-mkt-ecom-setup 0.43, dept-it-setup 0.389, dept-production-setup 0.351 | pass |

## common

Work that two or more of the departments above do in the same way.

| skill | repo | status | version | what it does | labels | closest | review |
|---|---|---|---|---|---|---|---|
| [auto-hello](https://github.com/DElements-Lab/skill-factory/blob/HEAD/skills/common-auto/auto-hello/SKILL.md) | skill-factory | released | blob-584745bfcba6 | Replies with a single confirmation line when the user tests that skills-sync installed the auto-hello skill. |  | example-hello 0.433, common-hello 0.377, manager-hello 0.369 | pass |
| [common-hello](https://github.com/DElements-Lab/dept-it/blob/HEAD/skills/common/common-hello/SKILL.md) | dept-it | released | skills/v1.0.0 | Responds with a fixed installation confirmation message when testing Common-Skills sync. |  | example-hello 0.389, auto-hello 0.377, manager-hello 0.336 | pass |
| [dept-mkt-ecom-setup](https://github.com/DElements-Lab/dept-mkt-ecom/blob/HEAD/.agents/skills/dept-mkt-ecom-setup/SKILL.md) | dept-mkt-ecom | released | skills/v1.0.0 | Routes an authorized Marketing E-commerce request to the approved source, skill, and handoff after verifying department permissions. | content, tiktok, shopee | dept-mkt-social-setup 0.43, dept-it-setup 0.351, dept-production-setup 0.308 | pass |
| [factory-mac-dry-run](https://github.com/DElements-Lab/skill-factory/blob/HEAD/.claude/skills/factory-mac-dry-run/SKILL.md) | skill-factory | released | blob-11717fa07947 | Ships the skill-factory working tree to the IT Mac with a backup, runs tests and dry runs, and verifies state files are unchanged. | manager | auto-hello 0.167, dept-it-setup 0.101, manager-hello 0.099 | warn: gemini_web |

## manager

Managers and team leads of any department: assigning and following tasks, staff and schedules, KPIs and performance reviews, meeting notes, team reports and planning.

| skill | repo | status | version | what it does | labels | closest | review |
|---|---|---|---|---|---|---|---|
| [manager-hello](https://github.com/DElements-Lab/dept-it/blob/HEAD/skills/manager/manager-hello/SKILL.md) | dept-it | released | skills/v1.0.0 | Replies with a fixed confirmation line to verify that the manager-hello test skill from Manager-Skills is installed. |  | example-hello 0.399, auto-hello 0.369, common-hello 0.336 | pass |

## hr

HR and Admin staff: recruiting (job posts, screening, interviews), onboarding, contracts and HR records, payroll and leave, internal policies and announcements, office admin and purchasing.

| skill | repo | status | version | what it does | labels | closest | review |
|---|---|---|---|---|---|---|---|
| [dept-hr-admin-setup](https://github.com/DElements-Lab/dept-hr-admin/blob/HEAD/.agents/skills/dept-hr-admin-setup/SKILL.md) | dept-hr-admin | released | blob-dcbf8c7c4dda | Routes an authorized HR and Admin request to the approved source, skill, and handoff. |  | dept-it-setup 0.347, dept-mkt-social-setup 0.329, dept-production-setup 0.316 | pass |

## production

Production House staff: video production (scripts, shot lists, editing), graphic design for brand and campaigns, music and voice for videos, production schedules and client briefs.

| skill | repo | status | version | what it does | labels | closest | review |
|---|---|---|---|---|---|---|---|
| [article-to-short-video-script](https://github.com/DElements-Lab/dept-production/blob/HEAD/skills/production-auto/article-to-short-video-script/SKILL.md) | dept-production | released | skills/v1.0.1 | Turns a Vietnamese article into a structured vertical short-video script with scene layouts, voiceover text, and captions in a web chat. |  | motion-video-style-brief 0.52, reference-video-shot-breakdown 0.454, ui-design-brief-and-review 0.403 | pass |
| [contrast-first-brand-palette](https://github.com/DElements-Lab/dept-production/blob/HEAD/skills/production-auto/contrast-first-brand-palette/SKILL.md) | dept-production | released | skills/v1.0.0 | Drafts WCAG-compliant brand color scales in a web chat assistant starting from target contrast ratios. |  | motion-video-style-brief 0.456, ui-design-brief-and-review 0.404, shopee-affiliate-campaign-tracking 0.391 | pass |
| [dept-production-setup](https://github.com/DElements-Lab/dept-production/blob/HEAD/.agents/skills/dept-production-setup/SKILL.md) | dept-production | released | skills/v1.0.0 | Routes an authorized Production House request to the approved source, skill, and handoff. |  | dept-it-setup 0.391, dept-mkt-social-setup 0.351, dept-hr-admin-setup 0.316 | pass |
| [elevenlabs](https://github.com/DElements-Lab/dept-production/blob/HEAD/skills/music/elevenlabs/SKILL.md) | dept-production | released | skills/v1.0.0 | Runs credit-capped ElevenLabs voice AI jobs including text-to-speech, transcription, dubbing, music, sound effects, and voice cloning via CL |  | stripe-python-integration-review 0.078, dept-brain 0.046, harness-oss 0.045 | warn: gemini_web |
| [motion-video-style-brief](https://github.com/DElements-Lab/dept-production/blob/HEAD/skills/production-auto/motion-video-style-brief/SKILL.md) | dept-production | released | skills/v1.0.0 | Guides staff to create and refine a brand-grounded motion video style brief and continuous scene script in a web chat. |  | article-to-short-video-script 0.52, ui-design-brief-and-review 0.465, reference-video-shot-breakdown 0.461 | pass |
| [reference-video-shot-breakdown](https://github.com/DElements-Lab/dept-production/blob/HEAD/skills/production-auto/reference-video-shot-breakdown/SKILL.md) | dept-production | released | skills/v1.0.1 | Breaks down a reference video shot by shot in a web chat to document production methods, audio, pacing, and a remake plan. |  | motion-video-style-brief 0.461, article-to-short-video-script 0.454, webhook-service-readiness-review 0.402 | pass |

## Same file or same name in two places (1)

| skill | other | why |
|---|---|---|
| dept-it/programs/harness-ops/macmini/skills/codegraph/SKILL.md | dept-mkt-social/programs/codegraph/skill/codegraph/SKILL.md | same file |

## BA/PM review (2026-12-10T18:11:03.286Z, review-criteria/1)

Verdicts: 39 pass, 16 warn, 17 fail (fail: a block criterion failed; warn: a warn criterion failed).
A criterion with no threshold yet runs as info: counted, not deciding. Model criteria come in M4, "used" with sf_evolve.

| criterion | by | gate now | pass | fail | unknown |
|---|---|---|---:|---:|---:|
| correct | ba | info | 0 | 0 | 72 |
| complete | ba | info | 0 | 0 | 72 |
| quality | pm | info | 3 | 69 | 0 |
| gaps | ba | info | 0 | 0 | 72 |
| issues | pm | warn | 72 | 0 | 0 |
| needed | ba | info | 0 | 0 | 72 |
| gemini_web | ba | warn | 40 | 32 | 0 |
| department | pm | info | 70 | 2 | 0 |
| not_duplicate | pm | block | 70 | 2 | 0 |
| licence | pm | info | 72 | 0 | 0 |
| fresh | pm | info | 72 | 0 | 0 |
| used | pm | info | 0 | 0 | 72 |
| safe | ba | block | 57 | 15 | 0 |
| traceable | pm | info | 72 | 0 | 0 |

### Duplicates: proposals (nothing is removed by this review)

| skill | other | why | proposal |
|---|---|---|---|
| dept-it/programs/harness-ops/macmini/skills/codegraph/SKILL.md | dept-mkt-social/programs/codegraph/skill/codegraph/SKILL.md | same file | same file in two released repos: keep dept-it/programs/harness-ops/macmini/skills/codegraph/SKILL.md (it, first released); remove dept-mkt-social/programs/codegraph/skill/codegraph/SKILL.md from dept-mkt-social or move it to common with a label (sf_evolve merge, M5) |
