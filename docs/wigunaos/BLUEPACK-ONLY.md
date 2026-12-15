# WigunaOS V2 — Bluepack-only AI provider (runbook)

> Scope: make the **Minna** workspace answer **only** with Bluepack
> (`https://ai.bluepack.my.id/v1`, `IntegrationOpenaiCompatible` preset `custom`) and make the
> summarizer use that same provider, with **no implicit fallback** to Gemini, Claude or
> OpenAI.
>
> Status: **implemented in the repository, not deployed.** Every step below that says
> "production" still has to be executed; nothing here is verified in production yet
> (see `PROJECT_STATE.md` → IP-02).

## Why the code alone was not enough

| Fact | Consequence |
|---|---|
| `AIAgent.models` is an **ordered** list; the runtime tries every entry and skips the ones without an `autoReply: true` integration | Today 7 of Minna's 8 entries are skipped and Bluepack answers 100 % of the turns — but only *by accident* |
| The **background summarizer job** passed no `preferredModels` at all | It always ran the six-provider `Promise.any` race — the summarizer could (and did) answer with Claude/Gemini |
| The inline summarization dropped into the same race when the pinned model had no usable integration | Pinning the agent alone could not guarantee "no fallback" |

The fix therefore has two halves: **pin** the agent (a data change) and **enforce** the pin
in the summarizer (a code change, implemented on `docs/wigunaos-onboarding`).

---

## 1. Code change — strict/pinned summarizer mode (implemented)

| File | Change |
|---|---|
| `packages/ai/src/server/services/summarizer.ts` | `summarizeConversation` accepts `strictProvider`. In strict mode it uses **only** the pinned model, skips the six-provider race **and** the OpenAI-compatible auto-reply fallback, and logs an error (keeping the previous summary) when the pinned provider is unavailable |
| `packages/ai/src/server/services/ai-context-service.ts` | `getOrInitContext` forwards `strictProvider` to the inline summarization |
| `apps/worker/src/ai-agent/lib/pinned-models.ts` (new) | Resolves the **default AI Agent's** pinned models |
| `apps/worker/src/ai-agent/handlers/summarize-conversation.ts` | The background job passes the pinned models + the flag |
| `apps/worker/src/integration/handlers/automated-response/index.ts`, `.../generate-text-agent/index.ts` | The inline paths pass the same pin + flag |
| `apps/worker/src/env.ts` | `AI_STRICT_PROVIDER` — **default off**, so every other workspace keeps the historical chain |

**Behaviour matrix**

| `AI_STRICT_PROVIDER` | Agent pins a model | Result |
|---|---|---|
| off (default) | yes | pinned model first, historical fallback if it fails (unchanged) |
| off (default) | no | historical chain (unchanged) |
| on | yes | **only** the pinned model; an unavailable pin is an **error**, never a silent switch |
| on | no | historical chain (the workspace is not pinned, so there is nothing to enforce) |

Tests: `packages/ai/__tests__/summarizer-strict-provider.test.ts`,
`apps/worker/__tests__/summarize-conversation-strict-provider.test.ts`.

---

## 2. Deploy the code

1. Merge this branch into the WigunaOS release line (see `PROJECT_STATE.md` → P-01/P-05).
2. Build and publish the **Worker** image from that release and **pin it by digest** — the
   Worker currently runs `:latest` (K-12), which is how a tree that already logs at INFO
   ended up logging at ERROR in production (K-21).
3. Set in the deployment's Worker environment:

   ```
   AI_STRICT_PROVIDER=true
   ```

   Off by default; turn it on only for the deployment that hosts the pinned workspace.

---

## 3. Pin the agent to Bluepack (data change)

The public API already accepts an OpenAI-compatible entry with a free-form model id — no
new provider, no migration (D-18, K-22).

```bash
# 1. resolve the agent id and the integration id
curl -sS -H "Authorization: Bearer $CBX_ACC_TOKEN" \
  "$CBX_BASE_URL/v1/ai-agents" | jq '.[] | {id, name, isDefault, models}'

# 2. pin the default agent to the single Bluepack entry
curl -sS -X PATCH -H "Authorization: Bearer $CBX_ACC_TOKEN" \
  -H "Content-Type: application/json" \
  -d '{
        "models": [
          {
            "kind": "openaiCompatible",
            "integrationId": "11821528907977611",
            "model": "<REAL BLUEPACK MODEL ID>"
          }
        ]
      }' \
  "$CBX_BASE_URL/v1/ai-agents/<AGENT ID>"
```

> **`model` must be the real Bluepack model id.** `GET /v1/models` on the Bluepack endpoint
> returns an empty list and the integration currently stores the literal placeholder
> `MODEL_ID` as its `defaultModel` — so the placeholder is **not** a usable value
> (P-08 / K-16 / K-20). The owner has to supply the authoritative catalogue first.

---

## 4. Verify

| Check | Expected |
|---|---|
| Worker log, one summarize job | `provider = openaiCompatible` and **no** `claude` / `gemini` / `openai` provider in the same window |
| Worker log on a pinned-provider outage | `[summarizer] strict provider mode: the pinned provider is unavailable` at **ERROR** level, and the previous summary preserved — **not** a silent answer from another provider |
| `AIConversationSource` row count | starts growing (today: **0** rows, i.e. no summary has ever been stored) |
| Agent reply path | `models` array shows exactly one entry in the builder UI (AI Agent → models) |
| `GET /v1/ai-agents/<id>` | `models` = the single `openaiCompatible` entry |

---

## 5. Rollback

| Trigger | Action |
|---|---|
| Bluepack outage while strict mode is on | Summaries stop being produced (by design — no silent fallback). Set `AI_STRICT_PROVIDER=false` and redeploy the Worker to restore the historical chain |
| A wrong model id was pinned | Re-`PATCH` the agent with the previous `models` array; the array is a plain list, so restoring it is a single call |
| Strict mode misbehaves in an unrelated workspace | Unset `AI_STRICT_PROVIDER` — workspaces without a pinned model were never affected |

---

## 6. Open dependencies

| Id | Dependency |
|---|---|
| P-08 | The authoritative Bluepack model catalogue (owner) — blocks step 3 |
| P-10 | Embeddings: Bluepack exposes no `/v1/embeddings` (HTTP 404), so new knowledge files still need the Gemini credential (D-17) |
| D-20 | The AI SDK retry behaviour is unchanged: Bluepack's `upstream_error` still makes a call slow (20–115 s) and it still exhausts retries. Strict mode changes *which* provider answers, not *how long* it takes |
