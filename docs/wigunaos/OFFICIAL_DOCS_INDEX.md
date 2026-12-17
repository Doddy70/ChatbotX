# WigunaOS V2 — Official Documentation Index

> The official ChatbotX documentation is at <https://chatbotx.io/docs/>.
> This index records what was actually read, what each page maps to in the source tree, and
> what remains uncovered. It is deliberately honest about coverage: an entry marked
> *not read* is not a claim of behaviour, only an acknowledgement of a gap.

## 1. How the docs were accessed

`https://chatbotx.io/sitemap.xml` returned **no** `<loc>` entries (0 links) — the site does
not publish a usable sitemap. `https://chatbotx.io/llms.txt` **is** published and served as
the machine-readable index; it was retrieved successfully on 2026-12-15 and is the source
of the top-level entry list below. Individual doc pages are reachable but are not
enumerated by `llms.txt`, so per-topic discovery relied on the repo's own `docs/` tree,
which mirrors the official guides.

## 2. Entry points confirmed

| Topic | URL | Status |
|---|---|---|
| Documentation root | https://chatbotx.io/docs | reachable (per `llms.txt`) |
| API reference overview | https://chatbotx.io/docs/api-reference/api-overview | listed; **page body not read** |
| AI Agents (product page) | https://chatbotx.io/features/ai-agents | listed; **page body not read** |
| Agents MCP / CLI / SDK | https://chatbotx.io/agents | listed; **page body not read** |
| Visual Flow Builder | https://chatbotx.io/features/flow-builder | listed; **page body not read** |
| Shared team inbox | https://chatbotx.io/features/shared-inbox | listed; **page body not read** |
| Triggers & actions | https://chatbotx.io/features/triggers-actions | listed; **page body not read** |
| Remarketing & broadcasts | https://chatbotx.io/features/remarketing | listed; **page body not read** |
| CRM & contacts | https://chatbotx.io/features/crm-contacts | listed; **page body not read** |
| Analytics & reports | https://chatbotx.io/features/analytics | listed; **page body not read** |
| GitHub repository | https://github.com/ChatbotXIO/ChatbotX | verified, read |

## 3. In-repo documentation that mirrors the official guides

The repository ships the canonical, version-matched guides. These were read directly and
are the working reference for WigunaOS V2.

| Feature | Repository document | Source implementation |
|---|---|---|
| AI Agents, system prompt, knowledge | `docs/meta-business-agent.md`, `docs/openai-models.md`, plus the agent runbooks in `.agents/skills/` | `packages/ai/src/server/services/`, `packages/ai/src/server/retrieval/` |
| Knowledge Base & ingestion | `docs/ads-conversion-tracking.md` (agent grounding example), `.agents/skills/` | `packages/ai/src/server/services/`, worker jobs |
| Flows & workflow | `docs/flows.md`, `docs/flow-step-development` skill | `packages/flow-config/`, `apps/builder/src/features/flow*` |
| WhatsApp channel | `docs/whatsapp-connect.md`, `docs/whatsapp-payment-requests.md` | `integrations/whatsapp/` |
| Rich responses & media | `docs/product-messages.md`, `docs/ads-conversion-tracking.md` | `packages/ai/src/schemas/`, `integrations/*` |
| API & webhooks | `docs/inbound-webhooks.md`, `docs/conversions.md` | `apps/builder/src/features/*/api/public.ts` |
| Authentication | `docs/tenancy.md`, `docs/support-access.md` | `packages/auth/`, `packages/business/` |
| Workspace & teams | `docs/support-access.md` | `packages/business/` |
| Inbox | `docs/inbox-participants.md`, `docs/failed-outgoing-messages.md` | `apps/builder/src/features/inbox*` |
| File storage | `docs/short-links.md`, `docs/ecommerce.md` (media) | `packages/filesystem/` |
| Deployment & env | `docs/deploy/`, `docs/developer/` | `/opt/chatbotx/docker-compose*.yml` |
| Rich responses format | `packages/ai/src/constants/index.ts` → `richResponseFormat` | `packages/ai/src/constants/index.ts` |

**Note on naming.** There is no `docs/agents.md`; the agent-facing material is split between
`docs/meta-business-agent.md`, `docs/openai-models.md`, and the `.agents/skills/` runbooks.
The 27 project invariants live in `docs/agents/invariants.md` (not `docs/invariants.md`).

## 4. Product pages vs source — reconciliation notes

- The official site markets "1,000+ REST endpoints" and "1,000+ MCP tools across 30+
  platforms". The source tree backs this: `integrations/` holds 34 adapters and the
  MCP server exposes the public API procedures. The counts are marketing figures; the
  authoritative list is the router, not the marketing copy.
- The official "AI Agents" page describes RAG + intent routing + handoff. The source
  confirms RAG (`packages/ai/src/server/retrieval/`) and rich-response handoff, but
  **intent routing** is not a distinct subsystem in this tree — routing is done by flows
  and triggers. Treated as a documentation/implementation difference (product page is
  broader than the OSS build).

## 5. Not yet read (explicit gaps)

These topics are **not** covered by this index. They should be read before any work that
depends on their exact behaviour:

- Per-topic official pages under `/docs/ai-agents/*` (agents, rich-responses, knowledge,
  functions/tools) — the repository equivalents were used instead.
- `/docs/api-reference/*` page bodies (the OpenAPI spec is authoritative in code).
- Deployment guide page bodies for the official docker-compose repo.
- Any English/Vietnamese variant differences (`llms.txt` mentions a Vietnamese edition).

## 6. Rule applied

Documentation states intended behaviour; the source states actual behaviour. Where they
differ, the difference is recorded here and in `KNOWN_ISSUES.md` rather than silently
resolved in favour of either side.
