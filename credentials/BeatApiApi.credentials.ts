import type {
	IAuthenticateGeneric,
	ICredentialTestRequest,
	ICredentialType,
	INodeProperties,
} from 'n8n-workflow';

export class BeatApiApi implements ICredentialType {
	name = 'beatApiApi';
	displayName = 'BeatAPI API';
	icon = {
		light: 'file:../nodes/BeatApi/beatapi.svg',
		dark: 'file:../nodes/BeatApi/beatapi.dark.svg',
	} as const;
	documentationUrl = 'https://beatapi.io/docs';
	properties: INodeProperties[] = [
		{
			displayName: 'API Key',
			name: 'apiKey',
			type: 'string',
			typeOptions: { password: true },
			default: '',
			required: true,
		},
		{
			displayName: 'Base URL',
			name: 'baseUrl',
			type: 'string',
			default: 'https://api.beatapi.io',
			required: true,
			description:
				'Use only trusted HTTPS gateways. A custom URL handles all authenticated requests, including chat.',
		},
	];

	authenticate: IAuthenticateGeneric = {
		type: 'generic',
		properties: { headers: { Authorization: '=Bearer {{$credentials.apiKey}}' } },
	};

	test: ICredentialTestRequest = {
		request: {
			baseURL: '={{ $credentials.baseUrl.startsWith("https://") ? $credentials.baseUrl : "" }}',
			url: '/v1/usage',
			method: 'GET',
			disableFollowRedirect: true,
		},
	};
}
