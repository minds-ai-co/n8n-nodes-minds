# n8n-nodes-minds

Official n8n community node for [Minds](https://getminds.ai), audience simulation for product and marketing teams. It lets a workflow create and inspect Studies, prepare a reviewable research plan, and retrieve durable results through the Minds API.

This repository is the canonical public source. The package is not available in n8n Cloud until it is published to npm and accepted through n8n's Creator Portal.

## Operations

The first release exposes five bounded operations for the `Study` resource:

| Operation | Effect |
| --- | --- |
| Get Many | Lists Studies available to the authenticated Minds account. |
| Create | Creates a Study and optionally attaches existing Audience IDs. |
| Get | Retrieves one Study, its Audiences, Minds, and messages. |
| Preview Research Plan | Creates a saved plan draft without starting research. |
| Get Summary | Retrieves the persisted whole-study summary and semantic output blocks. |

The `Automation` resource has two operations:

| Operation | Effect |
| --- | --- |
| Run | Starts one run of a confirmed Minds automation whose trigger is External, on an optional URL, text or file item. |
| Get Runs | Returns an automation's runs, newest first (up to 100), or one run by its ID among the 100 latest. Default operation. |

The node intentionally does not delete data or start ad-hoc research. Starting consequential research remains a separate, explicit human-confirmed step in Minds: **Run** only fires an automation a person already confirmed in Minds, within the daily run and monthly response limits confirmed there (product decision, 13 December 2026).

### Run an automation

1. In Minds, create an automation with the **External (Zapier, Make, n8n)** trigger and confirm it. Minds shows its signing secret (`mwh_...`) once; rotate it in Minds if it is lost.
2. In n8n, put the secret in the **Automation Signing Secret** field of a **Minds API** credential (one credential per automation). n8n encrypts it; only a signature made with it is sent.
3. Choose **Automation > Run**, pick the automation (the list shows automations whose trigger is External; up to 100), choose the item and map a stable source-event ID (a row or record ID) as **Idempotency Key**.

The node sends `POST https://getminds.ai/api/webhooks/automations/{automationId}` with `X-Minds-Timestamp` (Unix seconds; Minds allows 5 minutes of clock skew), `Idempotency-Key` and `X-Minds-Signature: v1=<hex HMAC-SHA256(secret, "<timestamp>.<Idempotency-Key>.<raw body>")>`, and the body `{}` or `{ "item": { ... } }`. The same key always returns the same run. A key that is not printable ASCII or longer than 200 characters is sent as its SHA-256. Without a key, each execution, node, node run (a loop pass or tool call) and item gets its own key, so **Retry On Fail** converges on one run and each new execution or loop pass starts its own run. Retrying a failed execution from the executions list creates a new execution ID and can start runs again for items that already succeeded; map a key to make that safe.

The node is usable as an AI Agent tool. An agent using it can start runs of the selected automation; every run still stays within the daily run and monthly response limits confirmed in Minds. The automation list shows the 100 most recently updated automations whose trigger is External; use an expression for others.

The output is the run (`id`, `status`, `skipReason`, ...) plus `skipped`, `automationId` and `idempotencyKey`. A run skipped because the daily run or monthly response limit is reached is returned with `skipped: true`, not as an error. Errors: 401 the signature was refused (wrong secret, automation not external or deleted, clock skew); 409 the automation is paused (with the reason) or not confirmed; 400 the item does not fit the automation; 413 the item is too large. Like every Minds request from this node, the trigger request also carries the credential's API key as a Bearer header to the same host; the trigger ignores it.

## Optional settings

New nodes use version 1.1. For **Create**, open **Additional Fields** to add **Audience IDs** or **Enable Link Sharing**. For **Preview Research Plan**, use **Additional Fields** for **Study Locale** and **Source Label**. Existing workflows saved with node version 1 retain their original parameter paths and behavior.

## Credentials

1. Create a [Minds account](https://getminds.ai).
2. Confirm that your plan includes API access on the [pricing page](https://getminds.ai/pricing).
3. Create an API key under [Settings, API Keys](https://getminds.ai/settings/api-keys).
4. In n8n, create a **Minds API** credential and paste the key into **API Key**.

n8n encrypts the credential at rest. The node sends the API key only as a Bearer credential to `https://getminds.ai/api/`. The optional **Automation Signing Secret** is never sent; see [Run an automation](#run-an-automation). It never reads environment variables, files, or unrelated services.

## Example workflow

1. Use **Study, Create** to create a Study from existing Audience IDs.
2. Use **Study, Preview Research Plan** with the new Study ID and a research request.
3. Review the returned draft, questions, source, and confirmation requirements in Minds.
4. After a human starts the approved study in Minds, use **Study, Get** to check progress.
5. Use **Study, Get Summary** when the study is complete.

## Importable workflows

Download a workflow from [`examples/`](examples/), then use **Import from File** in n8n and select your Minds API credential on each Minds node.

- [`list-studies.json`](examples/list-studies.json): list up to 50 Studies.
- [`prepare-research-plan.json`](examples/prepare-research-plan.json): create a Study and save a plan draft for human review. Add your existing Audience IDs before running.
- [`read-study-summary.json`](examples/read-study-summary.json): retrieve a completed Study and its saved summary. Set the Study ID before running.

## Development

Node.js 22 or later is required.

```bash
npm ci
npm run verify
```

An optional API smoke check is available at `test/live-smoke.mjs`. Inject `MINDS_API_KEY` through your credential manager, then run `node test/live-smoke.mjs` after building. It creates a clearly named verification Study and saves a plan without executing research. It prints only status checks, not payloads or credentials. This checks the compiled request expressions against the live API; interactive n8n testing remains a separate check.

To test interactively in a local n8n development instance:

```bash
npm run dev
```

## Release

See [PUBLISHING.md](PUBLISHING.md) for the npm publication and n8n verification procedure. The source being public does not mean the package is published or verified.

## Security and support

- [Security policy](https://github.com/minds-ai-co/n8n-nodes-minds/security/policy)
- [Minds API documentation](https://getminds.ai/docs/api/overview)
- [Minds MCP documentation](https://getminds.ai/mcp/overview)
- [Support](https://getminds.ai/contact)
- [Privacy policy](https://getminds.ai/legal/dataprivacy)
- [Terms of service](https://getminds.ai/legal/terms)

Minds provides early, directional audience simulation results. It does not replace representative human fieldwork for high-stakes decisions. Review disagreement, limitations, and evidence before acting on a result.
