import type {
	ICredentialDataDecryptedObject,
	ICredentialTestRequest,
	ICredentialType,
	IHttpRequestOptions,
	INodeProperties,
} from 'n8n-workflow';

const API_BASE_URL = 'https://getminds.ai/api/v1';
const API_PATH = '/api/v1/';
/** Like axios: a scheme or a leading "//" makes the URL absolute. */
const ABSOLUTE_URL = /^([a-z][a-z\d+\-.]*:)?\/\//i;
/** "." or ".." path segments, also percent-encoded. */
const DOT_SEGMENT = /(^|[/\\])(\.|%2e){1,2}([/\\?#]|$)/i;

/**
 * Whether a request goes to the Minds API, judged on the parsed URL: https,
 * exactly getminds.ai on the default port, no user info, and a normalised path
 * under /api/v1/. A relative URL is joined to the request's base URL (or the
 * credential's) as axios does. Dot segments are refused outright, so a path
 * cannot step out of /api/v1/ (for example to the automation trigger).
 */
function isMindsApiRequest(requestOptions: IHttpRequestOptions): boolean {
	const url = String(requestOptions.url ?? '');
	const base = String(requestOptions.baseURL ?? API_BASE_URL);
	if (DOT_SEGMENT.test(url) || DOT_SEGMENT.test(base)) return false;
	const full = ABSOLUTE_URL.test(url)
		? url
		: `${base.replace(/\/+$/, '')}/${url.replace(/^\/+/, '')}`;
	let parsed: URL;
	try {
		parsed = new URL(full, `${API_BASE_URL}/`);
	} catch {
		return false;
	}
	return (
		parsed.protocol === 'https:' &&
		parsed.hostname === 'getminds.ai' &&
		parsed.port === '' &&
		parsed.username === '' &&
		parsed.password === '' &&
		parsed.pathname.startsWith(API_PATH)
	);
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
	 * The API key goes only to the Minds API (https://getminds.ai/api/v1/, see
	 * isMindsApiRequest). The automation trigger is authenticated by its
	 * signature and never receives it.
	 */
	authenticate = async (
		credentials: ICredentialDataDecryptedObject,
		requestOptions: IHttpRequestOptions,
	): Promise<IHttpRequestOptions> => {
		if (!isMindsApiRequest(requestOptions)) return requestOptions;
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
