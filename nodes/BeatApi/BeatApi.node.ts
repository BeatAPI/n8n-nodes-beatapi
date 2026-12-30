import type {
	IExecuteFunctions,
	ILoadOptionsFunctions,
	INodeExecutionData,
	INodeType,
	INodeTypeDescription,
} from 'n8n-workflow';
import { NodeConnectionTypes, NodeOperationError } from 'n8n-workflow';
import { chatModels, mediaModels } from './catalog';
import { runItem } from './request';

export class BeatApi implements INodeType {
	description: INodeTypeDescription = {
		displayName: 'BeatAPI',
		name: 'beatApi',
		icon: { light: 'file:beatapi.svg', dark: 'file:beatapi.dark.svg' },
		group: ['transform'],
		version: 1,
		subtitle: '={{$parameter["operation"] + ": " + $parameter["resource"]}}',
		description: 'Chat, generate images and videos, and retrieve social, web and SEO data',
		defaults: { name: 'BeatAPI' },
		usableAsTool: true,
		inputs: [NodeConnectionTypes.Main],
		outputs: [NodeConnectionTypes.Main],
		credentials: [{ name: 'beatApiApi', required: true }],
		properties: [
			{
				displayName: 'Resource',
				name: 'resource',
				type: 'options',
				noDataExpression: true,
				options: [
					{ name: 'Chat / LLM', value: 'chat' },
					{ name: 'Data API', value: 'data' },
					{ name: 'Image', value: 'image' },
					{ name: 'Video', value: 'video' },
				],
				default: 'chat',
			},
			{
				displayName: 'Operation',
				name: 'operation',
				type: 'options',
				noDataExpression: true,
				displayOptions: { show: { resource: ['chat'] } },
				options: [
					{ name: 'Create Completion', value: 'complete', action: 'Create a chat completion' },
				],
				default: 'complete',
			},
			{
				displayName: 'Operation',
				name: 'operation',
				type: 'options',
				noDataExpression: true,
				displayOptions: { show: { resource: ['image', 'video'] } },
				options: [
					{ name: 'Generate', value: 'generate', action: 'Generate media' },
					{ name: 'Get Task', value: 'getTask', action: 'Get a media task' },
				],
				default: 'generate',
			},
			{
				displayName: 'Operation',
				name: 'operation',
				type: 'options',
				noDataExpression: true,
				displayOptions: { show: { resource: ['data'] } },
				options: [{ name: 'Request', value: 'request', action: 'Request data' }],
				default: 'request',
			},
			{
				displayName: 'Model Name or ID',
				name: 'model',
				type: 'options',
				required: true,
				default: '',
				typeOptions: { loadOptionsMethod: 'chatModels' },
				displayOptions: { show: { resource: ['chat'] } },
				description:
					'Choose from the list, or specify an ID using an <a href="https://docs.n8n.io/code/expressions/">expression</a>',
			},
			{
				displayName: 'Model Name or ID',
				name: 'model',
				type: 'options',
				required: true,
				default: '',
				typeOptions: { loadOptionsMethod: 'mediaModels', loadOptionsDependsOn: ['resource'] },
				displayOptions: { show: { operation: ['generate'] } },
				description:
					'Price labels show one sample configuration per model. Choose from the list, or specify an ID using an <a href="https://docs.n8n.io/code/expressions/">expression</a>.',
			},
			{
				displayName: 'Prompt',
				name: 'prompt',
				description:
					'For chat, Prompt sets the entire messages array to a single user message. Any messages in Additional Parameters are ignored.',
				type: 'string',
				typeOptions: { rows: 4 },
				required: true,
				default: '',
				displayOptions: { show: { operation: ['complete', 'generate'] } },
			},
			{
				displayName: 'Endpoint',
				name: 'endpoint',
				type: 'string',
				default: '/v1/web/search',
				required: true,
				displayOptions: { show: { resource: ['data'] } },
				description:
					'POST path such as /v1/social-data/call, /v1/web/search or /v1/seo/domain-rating. See the <a href="https://beatapi.io/docs">BeatAPI documentation</a>.',
			},
			{
				displayName: 'Body',
				name: 'body',
				type: 'json',
				required: true,
				default: '{\n  "query": "OpenAPI webhooks"\n}',
				displayOptions: { show: { resource: ['data'] } },
			},
			{
				displayName: 'Task ID',
				name: 'taskId',
				type: 'string',
				required: true,
				default: '',
				displayOptions: { show: { operation: ['getTask'] } },
			},
			{
				displayName: 'Options',
				name: 'options',
				type: 'collection',
				placeholder: 'Add Option',
				default: {},
				displayOptions: { show: { resource: ['chat', 'image', 'video'] } },
				options: [
					{
						displayName: 'Additional Parameters',
						name: 'parameters',
						type: 'json',
						default: '{}',
						displayOptions: { show: { '/operation': ['complete', 'generate'] } },
						description:
							'Optional JSON object for model settings, such as temperature for chat or aspect_ratio for images. See the <a href="https://beatapi.io/docs">BeatAPI documentation</a>.',
					},
					{
						displayName: 'Idempotency Key',
						name: 'idempotencyKey',
						type: 'string',
						default: '',
						displayOptions: { show: { '/operation': ['generate'] } },
						description:
							'Optional unique value per logical task. Use the same key and body to recover a submission within 24 hours. Keep Retry On Fail off.',
					},
					{
						displayName: 'Poll Until Complete',
						name: 'poll',
						type: 'boolean',
						default: false,
						displayOptions: { show: { '/resource': ['image', 'video'] } },
						description:
							'Whether to wait for a terminal status using GET requests. Resume an unfinished task with Get Task.',
					},
					{
						displayName: 'Maximum Wait (Seconds)',
						name: 'maxWait',
						type: 'number',
						default: 120,
						typeOptions: { minValue: 1, maxValue: 600, numberPrecision: 0 },
						displayOptions: { show: { '/resource': ['image', 'video'], poll: [true] } },
						description: 'Time budget for polling after the initial response, per input item',
					},
				],
			},
		],
	};

	methods = {
		loadOptions: {
			chatModels,
			async mediaModels(this: ILoadOptionsFunctions) {
				return mediaModels.call(
					this,
					this.getCurrentNodeParameter('resource') === 'image' ? 'image' : 'video',
				);
			},
		},
	};

	async execute(this: IExecuteFunctions): Promise<INodeExecutionData[][]> {
		const items = this.getInputData();
		const results: INodeExecutionData[] = [];
		for (let i = 0; i < items.length; i++) {
			if (this.getExecutionCancelSignal()?.aborted) break;
			try {
				results.push({ json: await runItem.call(this, i), pairedItem: { item: i } });
			} catch (error) {
				const message =
					error instanceof NodeOperationError
						? error.message
						: 'BeatAPI request failed. Check credentials and input before submitting again.';
				if (!this.continueOnFail())
					throw new NodeOperationError(this.getNode(), message, { itemIndex: i });
				results.push({ json: { error: message }, pairedItem: { item: i } });
			}
		}
		return [results];
	}
}
