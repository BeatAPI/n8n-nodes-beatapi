# BeatAPI for n8n

Run OpenAI-compatible LLM chat, image and video generation, and social, web, and SEO data APIs from one **BeatAPI** node and one API key. Pay as you go with no monthly fee.

[BeatAPI](https://beatapi.io) · [Docs](https://beatapi.io/docs) · [Models](https://beatapi.io/model) · [Pricing](https://beatapi.io/pricing) · [Keys](https://beatapi.io/dashboard/apikeys)

## Why BeatAPI for n8n

| Capability | BeatAPI Node for n8n | Typical Multi-Node Setup |
| --- | --- | --- |
| Credentials & billing | One official package and one pay-as-you-go API key with no monthly subscription. | Separate nodes, credentials, and subscriptions per LLM, media, and data provider. |
| Model & price discovery | Loads public `/v1/pricing` and `/v1/media/models` catalogs without sending your API key. | Hardcoded model IDs with manual price checks across provider dashboards. |
| Long-running chat calls | Auto-routes chat to `https://direct.beatapi.io/v1` to bypass Cloudflare's 100s timeout. | Requests fail on long generations behind default proxy timeouts. |
| AI Agent workflows | Ships with `usableAsTool: true` so n8n AI Agents can invoke BeatAPI directly. | Requires custom HTTP Request wrappers or sub-workflows per tool. |

## Supported resources

| Resource | Operation | Output & next step |
| --- | --- | --- |
| Chat / LLM | Create Completion | Read `choices[0].message.content` from the OpenAI-compatible response. |
| Image | Generate / Get Task | Save `task_id`, then download `output.media[0].url` on `succeeded`. |
| Video | Generate / Get Task | Poll or resume with `task_id` to retrieve the finished video URL. |
| Data API | Request | POST JSON to a social, web, or SEO endpoint and pass results downstream. |

## Install & connect

1. In self-hosted n8n, open **Settings → Community nodes → Install**, search for `n8n-nodes-beatapi`, and install it.
2. Create an API key on the [BeatAPI API Keys](https://beatapi.io/dashboard/apikeys) page (see the [Quick Guide](https://beatapi.io/docs/quick-guide)).
3. Add the **BeatAPI** node, create a credential, and paste your raw key without `Bearer`. The connection test checks `GET /v1/usage`.
4. Keep **Base URL** at `https://api.beatapi.io`. Chat routes to `https://direct.beatapi.io/v1` automatically; do not set `direct.beatapi.io` as Base URL because it has no `/v1/usage`.

For local node development with Node.js 22+, run `npm ci --ignore-scripts`, `npm test`, and `npm run dev`.

## End-to-end workflow pattern

Chain one credential across research, synthesis, and creative production:

```text
Webhook / Schedule → BeatAPI (Data API) → BeatAPI (Chat / LLM) → BeatAPI (Image / Video) → Poll / Get Task
```

### 1. Fetch live data (Data API)

Select **Data API → Request** and pick an endpoint with a matching JSON body:

| Endpoint | Example Body | Guide |
| --- | --- | --- |
| `/v1/web/search` | `{"query":"OpenAPI webhooks","max_results":3}` | [Web Search API](https://beatapi.io/docs/web-search) |
| `/v1/social-data/call` | `{"action":"twitter.web.fetch_search_timeline","params":{"keyword":"webhooks","search_type":"Latest"}}` | [X Post Search Guide](https://beatapi.io/docs/guides/x-search-posts) |
| `/v1/seo/domain-rating` | `{"domain":"example.com"}` | [SEO Backlink & DR Audit](https://beatapi.io/docs/guides/seo-backlink-and-dr-audit) |

### 2. Summarize or draft (Chat / LLM)

Select **Chat / LLM → Create Completion**, pick a model from the [model catalog](https://beatapi.io/model), and set **Prompt** to an expression:

```text
{{ 'Summarize these results in three bullets: ' + JSON.stringify($json) }}
```

**Prompt** sends a single user message and ignores any `messages` inside **Additional Parameters**. See the [Text API docs](https://beatapi.io/docs/text-api) for gateway details.

### 3. Generate visuals & resume tasks safely (Image / Video)

Select **Image** or **Video → Generate**, pick a model with live [pricing](https://beatapi.io/pricing), and set options in **Additional Parameters** (e.g. `{"aspect_ratio":"16:9"}`).

- **Prevent duplicate charges:** Keep n8n **Retry On Fail** off on **Generate**. Set **Options → Idempotency Key** to a unique business ID (reusable with the same path and body for 24 hours).
- **Optional polling:** **Poll Until Complete** waits at least 5s for images or 8s for videos, respects server hints, and caps **Maximum Wait** at 600s (default 120s).
- **Long jobs:** If polling times out, pass `{{ $json.task_id }}` through an n8n **Wait** node into **Get Task**, then branch on `status` (`succeeded` → `output`, `failed` → `error_code`).

## Resources & license

- Docs & guides: [beatapi.io/docs](https://beatapi.io/docs) · [Quick Guide](https://beatapi.io/docs/quick-guide) · [Text API](https://beatapi.io/docs/text-api)
- Catalog & billing: [Models](https://beatapi.io/model) · [Pricing](https://beatapi.io/pricing) · [API Keys](https://beatapi.io/dashboard/apikeys)
- License: [MIT](LICENSE)
