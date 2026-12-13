import type {
	ICredentialDataDecryptedObject,
	ICredentialTestRequest,
	ICredentialType,
	IHttpRequestOptions,
	INodeProperties,
} from 'n8n-workflow';

const API_BASE_URL = 'https://getminds.ai/api/v1/';

/** The full URL of a request, from its baseURL and url. */
function requestUrl(requestOptions: IHttpRequestOptions): string {
	const url = String(requestOptions.url ?? '');
	if (/^https?:\/\//i.test(url)) return url;
	const base = String(requestOptions.baseURL ?? '').replace(/\/+$/, '');
	return `${base}/${url.replace(/^\/+/, '')}`;
}

export class MindsApi implements ICredentialType {
	name = 'mindsApi';

	displayName = 'Minds API';

	icon = 'file:../nodes/Minds/minds.svg' as const;

	documentationUrl =
		'https://github.com/minds-ai-co/n8n-nodes-minds?tab=readme-ov-file#credentials';

	properties: INodeProperties[] = [
		{
			displayName: 'API Key',
			name: 'apiKey',
			type: 'string',
			typeOptions: { password: true },
			required: true,
			default: '',
			description: 'Minds API key created under Settings, API Keys',
		},
		{
			displayName: 'Automation Signing Secret',
			name: 'automationSigningSecret',
			type: 'string',
			typeOptions: { password: true },
			default: '',
			description:
				'Only for Automation > Run: the signing secret (mwh_...) Minds shows once when an automation with an external trigger is activated or its secret is rotated. Create one credential per automation. It never leaves n8n; only a signature made with it is sent.',
		},
	];

	/**
	 * The API key goes only to the Minds API (https://getminds.ai/api/v1/). The
	 * automation trigger is authenticated by its signature and never receives it.
	 */
	authenticate = async (
		credentials: ICredentialDataDecryptedObject,
		requestOptions: IHttpRequestOptions,
	): Promise<IHttpRequestOptions> => {
		if (!requestUrl(requestOptions).startsWith(API_BASE_URL)) return requestOptions;
		return {
			...requestOptions,
			headers: { ...(requestOptions.headers ?? {}), Authorization: `Bearer ${credentials.apiKey}` },
		};
	};

	test: ICredentialTestRequest = {
		request: {
			baseURL: 'https://getminds.ai/api/v1',
			url: '/studies',
			method: 'GET',
			qs: { limit: 1, offset: 0 },
		},
	};
}
