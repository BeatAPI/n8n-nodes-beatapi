# BeatAPI for n8n

Turn a web search into a brief, then generate a product image or video. Use one **BeatAPI** node and one API key across all four steps.

[BeatAPI](https://beatapi.io) · [API documentation](https://beatapi.io/docs) · MIT

| Resource | Operation | What to use next |
| --- | --- | --- |
| Chat / LLM | Create Completion | Read `choices[0].message.content` from the OpenAI-compatible response. |
| Image | Generate or Get Task | Save `task_id`. On success, download `output.media[0].url`. |
| Video | Generate or Get Task | Reuse the same task ID to check progress and retrieve the video. |
| Data API | Request | POST a JSON body to a social, web or SEO endpoint and use the response in the next node. |

## Install and connect

1. For local development, run `npm ci --ignore-scripts`, `npm test` and `npm run dev` with Node.js 24. After the npm release, self-hosted n8n admins can install `n8n-nodes-beatapi` under **Settings → Community nodes**.
2. Create an API key at [BeatAPI](https://beatapi.io). Add the **BeatAPI** node, create its credential and paste the key without the Bearer prefix. The connection test reads `GET /v1/usage`.
3. Leave **Base URL** at its default. Chat routes automatically to the direct text gateway. Do not enter `direct.beatapi.io` here because it lacks the usage endpoint. For a custom gateway, use a trusted HTTPS domain that handles all authenticated requests. IP addresses and localhost are blocked.

## Try a workflow

Connect **Manual Trigger → BeatAPI (Data API) → BeatAPI (Chat / LLM)**. Select **Request**, then choose a path and matching body from the examples below.

| Endpoint | Body |
| --- | --- |
| `/v1/web/search` | `{"query":"OpenAPI webhooks","max_results":3}` |
| `/v1/social-data/call` | `{"action":"twitter.web.fetch_search_timeline","params":{"keyword":"webhooks","search_type":"Latest"}}` |
| `/v1/seo/domain-rating` | `{"domain":"example.com"}` |

In Chat, select a model and switch **Prompt** to expression mode. Enter `{{ 'Summarize these results in three bullets: ' + JSON.stringify($json) }}`. Run once and inspect the reply. API calls may incur charges.

**Prompt** supplies the entire `messages` array as one user message. Chat ignores any `messages` in **Additional Parameters**.

For a visual, select **Image → Generate**, choose a model and enter a prompt. Under **Options → Additional Parameters**, supply model-specific settings such as `{"aspect_ratio":"16:9"}`. The media menu combines the public pricing and model catalogs without sending your key. Each label shows one example specification. Different inputs can change the cost. If discovery fails, a short list appears without prices. You can also enter a model ID using an expression.

## Resume a task safely

- **Generate** submits once per input item and requires n8n’s **Retry On Fail** to be off. Running the workflow again or letting an AI agent call the tool again can create another paid task. For recoverable submissions, set **Options → Idempotency Key** to a unique business ID per task. Keep the same key, path and body for the same request within 24 hours.
- **Poll Until Complete** is optional. The node waits at least 5 seconds for images or 8 for videos and respects longer server hints. **Maximum Wait** defaults to 120 seconds per item after submission and is capped at 600.
- If polling stops early, pass `{{ $json.task_id }}` to **Get Task**. A wait limit leaves the task running. If submission timed out without an ID, check BeatAPI before trying again.
- Branch on `status`. Use `output` on `succeeded`. On `failed`, inspect the safe error summary and any `error_code`. For long jobs, connect a Wait node to **Get Task**.
