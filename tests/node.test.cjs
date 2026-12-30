const test = require('node:test');
const assert = require('node:assert/strict');
const { BeatApi } = require('../dist/nodes/BeatApi/BeatApi.node');
const { BeatApiApi } = require('../dist/credentials/BeatApiApi.credentials');
const node = new BeatApi();
const api = 'https://api.beatapi.io';
const text = 'https://direct.beatapi.io';
const image = {
	resource: 'image',
	operation: 'generate',
	model: 'nano-banana-2',
	prompt: 'A bird',
};
const video = { ...image, resource: 'video', model: 'seedance-2.6' };
const chat = { ...image, resource: 'chat', operation: 'complete', model: 'glm-5.3-flash-free' };
const task = (status = 'queued', fields = {}) => ({ data: { id: 'task_123', status, ...fields } });
const secret = 'sk-synthetic-test-value';

function setup(params, responses = [], config = {}) {
	const items = Array.isArray(params) ? params : [params];
	const calls = [];
	async function reply(auth, options) {
		calls.push({ auth, ...options });
		const response = responses.shift();
		if (response instanceof Error) throw response;
		return response;
	}
	const ctx = {
		getInputData: () => items,
		getNode: () => ({ name: 'BeatAPI', type: 'beatApi', retryOnFail: config.retry }),
		getExecutionCancelSignal: () => config.signal,
		getNodeParameter: (key, i, fallback) => items[i][key] ?? fallback,
		getCurrentNodeParameter: (key) => items[0][key],
		getCredentials: async () => ({ apiKey: secret, baseUrl: config.base ?? api }),
		continueOnFail: () => !!config.continue,
		helpers: { httpRequest: (opts) => reply(false, opts), httpRequestWithAuthentication: reply },
	};
	return {
		calls,
		run: () => node.execute.call(ctx),
		load: () =>
			node.methods.loadOptions[items[0].resource === 'chat' ? 'chatModels' : 'mediaModels'].call(
				ctx,
			),
	};
}
function clock(t) {
	t.mock.timers.enable({ apis: ['Date', 'setTimeout'], now: 1 });
	return async (ms) => {
		await new Promise((resolve) => setImmediate(resolve));
		t.mock.timers.tick(ms);
	};
}
test('package exposes one tool and matching bearer credential on a protected path', () => {
	const cred = new BeatApiApi();
	assert.equal(node.description.usableAsTool, true);
	assert.equal(node.description.credentials[0].name, cred.name);
	assert.equal(cred.properties[0].typeOptions.password, true);
	assert.equal(cred.properties[1].default, api);
	assert.equal(
		cred.authenticate.properties.headers.Authorization,
		'=Bearer {{$credentials.apiKey}}',
	);
	assert.equal(cred.test.request.url, '/v1/usage');
	assert.equal(cred.test.request.method, 'GET');
	assert.equal(cred.test.request.disableFollowRedirect, true);
});
test('OpenAI-compatible nonstreaming chat uses text gateway and keeps model and prompt authoritative', async () => {
	const response = { choices: [{ message: { content: 'Hello' } }] };
	const { calls, run } = setup(
		{ ...chat, options: { parameters: '{"temperature":0.4,"model":"bad","stream":true}' } },
		[response],
	);
	assert.deepEqual((await run())[0][0].json, response);
	assert.equal(calls[0].url, text + '/v1/chat/completions');
	assert.equal(calls[0].auth, 'beatApiApi');
	assert.deepEqual(calls[0].body, {
		model: chat.model,
		messages: [{ role: 'user', content: 'A bird' }],
		temperature: 0.4,
		stream: false,
	});
});
test('custom gateway handles both chat and its catalog, preserving path prefix', async () => {
	const { calls, load, run } = setup(
		chat,
		[{ data: [{ id: 'z' }, { id: 'a' }, { id: 'z' }, {}] }, { choices: [] }],
		{ base: 'https://gateway.example.com/api/' },
	);
	assert.deepEqual(
		(await load()).map((o) => o.value),
		['a', 'z'],
	);
	await run();
	assert.deepEqual(
		calls.map((c) => c.url),
		[
			'https://gateway.example.com/api/v1/models',
			'https://gateway.example.com/api/v1/chat/completions',
		],
	);
});
test('text catalog uses /v1/models and falls back on transport failure', async () => {
	const { calls, load } = setup(chat, [new Error(secret)]);
	assert.ok((await load()).some((o) => o.value === chat.model));
	assert.equal(calls[0].url, text + '/v1/models');
});
for (const item of [image, video]) {
	test(
		item.resource + ' catalog joins public prices by category and name, never using billing IDs',
		async () => {
			const name = 'Test 2';
			const rates = {
				data: {
					currency: 'USD',
					groups: [
						{
							category: item.resource,
							model: name,
							specs: [{ id: 'other-1k', spec: 'test spec', beatapiUsd: 0.1234 }],
						},
					],
				},
			};
			const catalog = {
				data: {
					data: [
						{ name, id: 'request-id', media_type: item.resource, availability: 'available' },
						{ name, id: 'hidden', media_type: item.resource, availability: 'unavailable' },
						{ name, id: 'wrong', media_type: 'audio', availability: 'available' },
					],
				},
			};
			const { calls, load } = setup(item, [rates, catalog]);
			assert.deepEqual(await load(), [
				{ value: 'request-id', name: 'Test 2 — USD 0.1234 / test spec' },
			]);
			assert.deepEqual(
				calls.map((c) => c.url),
				[api + '/v1/pricing', api + '/v1/media/models'],
			);
			assert.ok(calls.every((c) => c.auth === false && !c.headers && c.method === 'GET'));
		},
	);
	test(item.resource + ' falls back without stale prices', async () => {
		const { load } = setup(item, [new Error(secret), {}]);
		const options = await load();
		assert.ok(options.some((o) => o.value === item.model));
		assert.ok(options.every((o) => o.name === o.value));
	});
	test(
		item.resource + ' submits once with optional idempotency key, returning task ID immediately',
		async () => {
			const options = {
				idempotencyKey: 'job-1',
				parameters: { aspect_ratio: '16:9', prompt: 'bad' },
			};
			const { run, calls } = setup({ ...item, options }, [task()]);
			assert.deepEqual((await run())[0][0].json, { task_id: 'task_123', status: 'queued' });
			assert.equal(calls.length, 1);
			assert.equal(calls[0].method, 'POST');
			assert.equal(calls[0].url, api + '/v1/' + item.resource + 's/tasks');
			assert.equal(calls[0].disableFollowRedirect, true);
			assert.equal(calls[0].headers['Idempotency-Key'], 'job-1');
			assert.deepEqual(calls[0].body, {
				model: item.model,
				prompt: item.prompt,
				aspect_ratio: '16:9',
			});
		},
	);
	test(item.resource + ' Get Task reads media without creating', async () => {
		const output = { media: [{ url: 'https://example.com/result' }] };
		const { run, calls } = setup({ ...item, operation: 'getTask', taskId: 'task_123' }, [
			task('succeeded', { output }),
		]);
		assert.deepEqual((await run())[0][0].json.output, output);
		assert.equal(calls[0].url, api + '/v1/tasks/task_123');
		assert.equal(calls[0].method, 'GET');
		assert.equal(calls[0].body, undefined);
	});
	test(item.resource + ' refuses n8n Retry On Fail before creating', async () => {
		const { run, calls } = setup(item, [], { retry: true });
		await assert.rejects(run, /Retry On Fail/);
		assert.equal(calls.length, 0);
	});
}
for (const [endpoint, body] of [
	[
		'/v1/social-data/call',
		{ action: 'twitter.web.fetch_search_timeline', params: { keyword: 'workflow' } },
	],
	['/v1/web/search', { query: 'workflow' }],
	['/v1/seo/domain-rating', { domain: 'example.com' }],
]) {
	test('POST ' + endpoint + ' passes JSON object to BeatAPI', async () => {
		const { run, calls } = setup({ resource: 'data', endpoint, body: JSON.stringify(body) }, [
			{ data: { ok: true } },
		]);
		assert.deepEqual((await run())[0][0].json, { data: { ok: true } });
		assert.equal(calls[0].url, api + endpoint);
		assert.equal(calls[0].method, 'POST');
		assert.deepEqual(calls[0].body, body);
	});
}
test('untrusted paths, keys, JSON and invalid wait bounds are rejected before billing', async () => {
	const inputs = [
		...[
			'https://example.com',
			'//example.com',
			'/v1/web/../usage',
			'/v1/web/search?key=x',
			'/v1/images/tasks',
			'/v1/seo/%2e%2e',
		].map((endpoint) => ({ resource: 'data', endpoint, body: {} })),
		{ ...video, operation: 'getTask', taskId: '../usage' },
		...[-1, 0, 601, 1.3, 'bad'].map((maxWait) => ({ ...video, options: { poll: true, maxWait } })),
		{ ...image, options: { idempotencyKey: 'a\nb' } },
		{ ...image, options: { parameters: '[1]' } },
		{ ...image, options: { parameters: secret } },
	];
	const { run, calls } = setup(inputs, [], { continue: true });
	const [results] = await run();
	assert.ok(results.every((r, i) => r.json.error && r.pairedItem.item === i));
	assert.equal(calls.length, 0);
	assert.ok(!JSON.stringify(results).includes(secret));
});
test('refuses insecure authenticated gateway', async () => {
	const { run, calls } = setup(chat, [], { base: 'http://example.com' });
	await assert.rejects(run, /HTTPS/);
	assert.equal(calls.length, 0);
});
for (const code of [429, 503, undefined]) {
	test('no replay or leaked body after ' + (code ?? 'timeout'), async () => {
		const error = Object.assign(new Error('Bearer ' + secret), {
			response: { status: code, data: { error: secret } },
		});
		const { run, calls } = setup(image, [error, task()]);
		await assert.rejects(
			run,
			(e) =>
				!String(e).includes(secret) &&
				!JSON.stringify(e).includes(secret) &&
				e.message.includes(code ?? 'resubmitting'),
		);
		assert.equal(calls.length, 1);
	});
}
test('continued HTTP errors stay sanitized and preserve item pairing', async () => {
	const { run, calls } = setup([video, image], [new Error(secret), task()], { continue: true });
	const [results] = await run();
	assert.ok(results[0].json.error);
	assert.equal(results[1].pairedItem.item, 1);
	assert.equal(results[1].json.task_id, 'task_123');
	assert.ok(!JSON.stringify(results).includes(secret));
	assert.equal(calls.length, 2);
});
test('polling respects the 8s video minimum, larger server hint and remaining request budget', async (t) => {
	const tick = clock(t);
	const { run, calls } = setup({ ...video, options: { poll: true, maxWait: 22 } }, [
		task('queued', { poll_after_seconds: 1 }),
		task('processing', { poll_after_seconds: 11 }),
		task('succeeded', { output: { url: 'done' } }),
	]);
	const result = run();
	await tick(7999);
	assert.equal(calls.length, 1);
	await tick(1);
	await tick(10999);
	assert.equal(calls.length, 2);
	await tick(1);
	assert.equal((await result)[0][0].json.status, 'succeeded');
	assert.deepEqual(
		calls.map((c) => c.method),
		['POST', 'GET', 'GET'],
	);
	assert.equal(calls[2].timeout, 3000);
});
test('failure at HTTP 200 ends polling and omits raw errors', async (t) => {
	const tick = clock(t);
	const { run, calls } = setup({ ...image, options: { poll: true } }, [
		task(),
		task('failed', {
			error_message: secret,
			error_code: 'processing_failed',
			retryable: true,
			error: { message: secret },
		}),
	]);
	const result = run();
	await tick(5000);
	const json = (await result)[0][0].json;
	assert.equal(json.status, 'failed');
	assert.equal(json.error_code, 'processing_failed');
	assert.equal(json.retryable, true);
	assert.ok(!JSON.stringify(json).includes(secret));
	assert.equal(calls.length, 2);
});
test('insufficient poll budget returns original ID with no extra HTTP call', async () => {
	const { run, calls } = setup({ ...image, options: { poll: true, maxWait: 4 } }, [task()]);
	assert.deepEqual((await run())[0][0].json, {
		task_id: 'task_123',
		status: 'queued',
		poll_timed_out: true,
	});
	assert.equal(calls.length, 1);
});
test('poll transport failure keeps accepted task ID and never repeats POST', async (t) => {
	const tick = clock(t);
	const { run, calls } = setup({ ...image, options: { poll: true } }, [task(), new Error(secret)]);
	const result = run();
	await tick(5000);
	const json = (await result)[0][0].json;
	assert.equal(json.task_id, 'task_123');
	assert.match(json.error, /Get Task/);
	assert.deepEqual(
		calls.map((c) => c.method),
		['POST', 'GET'],
	);
});
test('unexpected or missing create data cannot trigger a second submit', async () => {
	const { run, calls } = setup(image, [{ data: { request_id: secret } }, task()]);
	await assert.rejects(run, /No valid task ID/);
	assert.equal(calls.length, 1);
});
test('n8n parameter resolver exposes only applicable options and operations', () => {
	const { NodeHelpers } = require('n8n-workflow');
	const options = { parameters: '{}', idempotencyKey: 'one', poll: true, maxWait: 10 };
	for (const [input, expected] of [
		[image, options],
		[video, options],
		[chat, { parameters: '{}' }],
		[
			{ ...video, operation: 'getTask' },
			{ poll: true, maxWait: 10 },
		],
		[{ resource: 'data', operation: 'request' }, undefined],
	]) {
		const parameters = { ...input, options };
		const resolved = NodeHelpers.getNodeParameters(
			node.description.properties,
			parameters,
			true,
			false,
			{ typeVersion: 1, parameters },
			node.description,
		);
		assert.deepEqual(resolved.options, expected);
		assert.equal(resolved.operation, input.operation);
	}
});
test('Get Task polling keeps the original ID when the response belongs to another task', async (t) => {
	const tick = clock(t);
	const { run, calls } = setup(
		{ ...video, operation: 'getTask', taskId: 'task_123', options: { poll: true } },
		[task(), task('succeeded', { id: 'task_456' })],
	);
	const result = run();
	await tick(8000);
	const json = (await result)[0][0].json;
	assert.equal(json.task_id, 'task_123');
	assert.match(json.error, /Get Task/);
	assert.deepEqual(
		calls.map((c) => c.method),
		['GET', 'GET'],
	);
});
test('terminal response with nested error is never polled or echoed', async () => {
	const { run, calls } = setup({ ...image, options: { poll: true } }, [
		task('failed', {
			error: { code: 'task_cancelled', message: secret, retryable: false },
			usage: { credits_refunded: 1, debug: secret },
		}),
	]);
	const json = (await run())[0][0].json;
	assert.equal(json.error_code, 'task_cancelled');
	assert.equal(json.retryable, false);
	assert.ok(!JSON.stringify(json).includes(secret));
	assert.equal(calls.length, 1);
});
test('cancelling while waiting does not send another request', async (t) => {
	const tick = clock(t);
	const controller = new AbortController();
	const { run, calls } = setup({ ...image, options: { poll: true } }, [task()], {
		signal: controller.signal,
	});
	const result = run();
	await tick(1);
	controller.abort();
	assert.equal((await result)[0][0].json.task_id, 'task_123');
	assert.equal(calls.length, 1);
});
test('built metadata matches the package and exposes a searchable main node', () => {
	const codex = require('../dist/nodes/BeatApi/BeatApi.node.json');
	const pkg = require('../package.json');
	assert.equal(codex.node, pkg.name + '.' + node.description.name);
	assert.ok(codex.subcategories.AI.includes('Root Nodes'));
	assert.equal(codex.resources.primaryDocumentation[0].url, 'https://beatapi.io/docs');
	assert.deepEqual(pkg.n8n.nodes, ['dist/nodes/BeatApi/BeatApi.node.js']);
	assert.deepEqual(pkg.n8n.credentials, ['dist/credentials/BeatApiApi.credentials.js']);
	assert.deepEqual(Object.keys(pkg.dependencies ?? {}), []);
});
