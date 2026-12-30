import type { IDataObject, IExecuteFunctions } from 'n8n-workflow';
import { NodeOperationError, sleep } from 'n8n-workflow';
import { baseUrl } from './catalog';

function object(value: unknown): value is IDataObject {
	return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function httpError(error: unknown): string {
	const code = object(error)
		? (error.httpCode ??
			error.statusCode ??
			(object(error.response) ? error.response.status : undefined))
		: undefined;
	return /^[45]\d\d$/.test(String(code))
		? 'BeatAPI returned HTTP ' + String(code) + '.'
		: 'No valid response from BeatAPI.';
}

const taskIdPattern = /^[a-zA-Z0-9_-]{1,255}$/;
const statuses = ['queued', 'processing', 'succeeded', 'failed'];

function parseTask(response: IDataObject, expected?: string): IDataObject | undefined {
	const task = response.data;
	if (
		!object(task) ||
		typeof task.id !== 'string' ||
		!taskIdPattern.test(task.id) ||
		(expected && task.id !== expected)
	)
		return;
	const status =
		typeof task.status === 'string' && statuses.includes(task.status) ? task.status : 'unknown';
	const result: IDataObject = { task_id: task.id, status };
	if (typeof task.poll_after_seconds === 'number')
		result.poll_after_seconds = task.poll_after_seconds;
	if (object(task.usage)) {
		result.usage = Object.fromEntries(
			Object.entries(task.usage).filter(([, value]) => typeof value === 'number'),
		);
	}
	if (status === 'succeeded') result.output = task.output;
	if (status === 'unknown') result.error = 'Unrecognized task status. Use Get Task to check again.';
	if (status === 'failed') {
		const nested = object(task.error) ? task.error : {};
		const code = task.error_code ?? nested.code;
		const retryable = task.retryable ?? nested.retryable;
		// Do not return provider messages, echoed prompts, headers or request config.
		result.error = 'Generation failed. Check the task in BeatAPI.';
		if (typeof code === 'string' && /^[a-z][a-z0-9_]{0,63}$/.test(code) && !code.startsWith('nap_'))
			result.error_code = code;
		if (typeof retryable === 'boolean') result.retryable = retryable;
	}
	return result;
}

export async function runItem(this: IExecuteFunctions, i: number): Promise<IDataObject> {
	const param = (name: string, fallback = '') =>
		String(this.getNodeParameter(name, i, fallback)).trim();
	const invalid = (message: string) =>
		new NodeOperationError(this.getNode(), message, { itemIndex: i });
	const jsonObject = (name: string, value: unknown): IDataObject => {
		try {
			const parsed: unknown = typeof value === 'string' ? JSON.parse(value) : value;
			if (object(parsed)) return parsed;
		} catch {
			// Parser diagnostics can include input fragments.
		}
		throw invalid('Provide a valid JSON object for ' + name + '.');
	};

	const resource = param('resource');
	const operation = param('operation');
	const credentials = await this.getCredentials('beatApiApi');
	const base = baseUrl(String(credentials.baseUrl), resource === 'chat');
	if (!base) throw invalid('Set a trusted HTTPS base URL in your BeatAPI credential.');
	const signal = this.getExecutionCancelSignal();
	const request = async (
		path: string,
		body?: IDataObject,
		headers?: IDataObject,
		timeout = 120000,
	): Promise<IDataObject> => {
		try {
			// A single submission, including on ambiguous timeouts. Never follow 307/308.
			const response: unknown = await this.helpers.httpRequestWithAuthentication.call(
				this,
				'beatApiApi',
				{
					url: base + path,
					method: body ? 'POST' : 'GET',
					json: true,
					timeout,
					disableFollowRedirect: true,
					abortSignal: signal,
					...(body && { body }),
					...(headers && { headers }),
				},
			);
			if (object(response) && !response.error) return response;
		} catch (error) {
			throw invalid(
				httpError(error) +
					(body
						? ' Check the request in BeatAPI before resubmitting.'
						: ' Check your credential and task ID.'),
			);
		}
		throw invalid('Unexpected BeatAPI response. Check the request before resubmitting.');
	};

	if (resource === 'data') {
		const path = param('endpoint');
		if (!/^\/v1\/(?:social-data\/call|(?:web|seo)\/[a-z0-9_-]+(?:\/[a-z0-9_-]+)*)$/.test(path)) {
			throw invalid('Enter a BeatAPI social data, web or SEO path from the documentation.');
		}
		return await request(path, jsonObject('body', this.getNodeParameter('body', i)));
	}

	const settings = this.getNodeParameter('options', i, {}) as IDataObject;
	const input = () => {
		const model = param('model');
		const prompt = param('prompt');
		if (!model || !prompt) throw invalid('Provide a model and prompt.');
		return { model, prompt, options: jsonObject('parameters', settings.parameters ?? {}) };
	};
	if (resource === 'chat') {
		const { model, prompt, options } = input();
		return await request('/v1/chat/completions', {
			...options,
			model,
			messages: [{ role: 'user', content: prompt }],
			stream: false,
		});
	}

	if (resource !== 'image' && resource !== 'video') throw invalid('Select a supported resource.');
	const poll = settings.poll === true;
	const seconds = poll ? Number(settings.maxWait ?? 120) : 0;
	if (poll && (!Number.isInteger(seconds) || seconds < 1 || seconds > 600))
		throw invalid('Maximum wait must be between 1 and 600 seconds.');
	const getTask = (id: string, timeout?: number) =>
		request('/v1/tasks/' + id, undefined, undefined, timeout);
	let task: IDataObject | undefined;
	if (operation === 'getTask') {
		const id = param('taskId');
		if (!taskIdPattern.test(id)) throw invalid('Enter a valid task ID.');
		task = parseTask(await getTask(id), id);
	} else if (operation === 'generate') {
		if (this.getNode().retryOnFail)
			throw invalid('Turn off Retry On Fail before generating media to prevent duplicate charges.');
		const { model, prompt, options } = input();
		const key = String(settings.idempotencyKey ?? '').trim();
		if (key && !/^[\x21-\x7e]{1,255}$/.test(key))
			throw invalid(
				'Use up to 255 printable ASCII characters without spaces for the idempotency key.',
			);
		const path = resource === 'image' ? '/v1/images/tasks' : '/v1/videos/tasks';
		task = parseTask(
			await request(
				path,
				{ ...options, model, prompt },
				key ? { 'Idempotency-Key': key } : undefined,
			),
		);
	}
	if (!task)
		throw invalid('No valid task ID returned. Check BeatAPI before submitting another task.');

	const deadline = Date.now() + seconds * 1000;
	const minimum = resource === 'image' ? 5 : 8;
	const id = String(task.task_id);
	while (poll && (task.status === 'queued' || task.status === 'processing')) {
		const delay = Math.max(minimum, Number(task.poll_after_seconds) || 0) * 1000;
		if (Date.now() + delay >= deadline) return { ...task, poll_timed_out: true };
		try {
			await sleep(delay, signal);
			const remaining = deadline - Date.now();
			if (remaining <= 0) return { ...task, poll_timed_out: true };
			const updated = parseTask(await getTask(id, Math.min(30000, remaining)), id);
			if (!updated) return { ...task, error: 'Unexpected poll response. Resume with Get Task.' };
			task = updated;
		} catch {
			// Never discard an accepted task or trigger a fresh create after a failed poll.
			return { ...task, error: 'Polling interrupted. Resume with Get Task.' };
		}
	}
	return task;
}
