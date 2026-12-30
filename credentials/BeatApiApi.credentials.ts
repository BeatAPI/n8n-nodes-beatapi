import type {
	IAuthenticateGeneric,
	ICredentialTestRequest,
	ICredentialType,
	INodeProperties,
} from 'n8n-workflow';
import { gatewayPattern } from '../nodes/BeatApi/catalog';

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
				'Keep the default for automatic chat routing. Do not enter direct.beatapi.io because it does not serve /v1/usage. A custom HTTPS gateway must use a trusted DNS name and handle all authenticated requests.',
		},
	];

	authenticate: IAuthenticateGeneric = {
		type: 'generic',
		properties: { headers: { Authorization: '=Bearer {{$credentials.apiKey}}' } },
	};

	test: ICredentialTestRequest = {
		request: {
			baseURL: `={{ ${gatewayPattern}.test($credentials.baseUrl.trim()) ? $credentials.baseUrl.trim() : "" }}`,
			url: '/v1/usage',
			method: 'GET',
			disableFollowRedirect: true,
		},
	};
}
