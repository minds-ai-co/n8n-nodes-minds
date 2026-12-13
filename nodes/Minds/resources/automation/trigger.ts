import { createHash, createHmac, randomUUID } from 'node:crypto';
import {
	NodeOperationError,
	type IDataObject,
	type IExecuteSingleFunctions,
	type IHttpRequestOptions,
	type IN8nHttpFullResponse,
	type INodeExecutionData,
} from 'n8n-workflow';

/**
 * The external trigger of a Minds automation. It is authenticated by the
 * automation's own signing secret (stored in the Minds API credential), not by
 * the API key. Server: webapp server/domain/automations/external-trigger.ts.
 */
export const TRIGGER_BASE_URL = 'https://getminds.ai/api/webhooks/automations';
const MAX_IDEMPOTENCY_KEY_LENGTH = 200;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const PRINTABLE_ASCII = /^[\x20-\x7e]+$/;

export type AutomationItem =
	| { kind: 'url'; url: string; label?: string }
	| { kind: 'text'; text: string; label?: string }
	| { kind: 'file'; url: string; name?: string; mimeType?: string; label?: string };

/** `v1=<hex HMAC-SHA256(secret, "<timestamp>.<idempotency key>.<raw body>")>`, as the server verifies it. */
export function signTriggerRequest(
	secret: string,
	timestamp: number,
	idempotencyKey: string,
	rawBody: string,
): string {
	return `v1=${createHmac('sha256', secret).update(`${timestamp}.${idempotencyKey}.${rawBody}`).digest('hex')}`;
}

const text = (value: unknown): string =>
	value === undefined || value === null ? '' : String(value).trim();

/** The server's limits (automationItemSchema), checked here for a clear message. */
const LIMITS = { label: 200, text: 20_000, url: 4_000, name: 300, mimeType: 200 } as const;

/**
 * The run's item from the node's fields: only the chosen kind's fields, trimmed,
 * and empty optional fields left out (the server's schema is strict).
 */
export function buildItem(
	input: Record<string, unknown>,
	fail: (message: string) => Error,
): AutomationItem | null {
	const kind = text(input.itemKind) || 'none';
	if (kind === 'none') return null;
	const bounded = (field: keyof typeof LIMITS, value: string, name: string): string => {
		if (value.length > LIMITS[field]) throw fail(`${name} can have at most ${LIMITS[field].toLocaleString('en-US')} characters.`);
		return value;
	};
	const label = bounded('label', text(input.itemLabel), 'Item Label');
	const withLabel = <T extends object>(item: T): T => (label ? { ...item, label } : item);
	if (kind === 'text') {
		const value = bounded('text', text(input.itemText), 'Text');
		if (!value) throw fail('Enter the item text.');
		return withLabel<AutomationItem>({ kind: 'text', text: value });
	}
	if (kind !== 'url' && kind !== 'file') throw fail('Item Type must be No Item, URL, Text or File.');
	const url = bounded('url', text(input.itemUrl), 'URL');
	if (!url) throw fail('Enter the item URL.');
	if (!(kind === 'file' ? /^https:\/\//i : /^https?:\/\//i).test(url)) {
		throw fail(kind === 'file' ? 'A file URL must start with https://.' : 'A URL must start with http:// or https://.');
	}
	if (kind === 'url') return withLabel<AutomationItem>({ kind: 'url', url });
	const item: Extract<AutomationItem, { kind: 'file' }> = { kind: 'file', url };
	const name = bounded('name', text(input.itemName), 'File Name');
	const mimeType = bounded('mimeType', text(input.itemMimeType), 'MIME Type');
	if (name) item.name = name;
	if (mimeType) item.mimeType = mimeType;
	return withLabel(item);
}

const sha256 = (value: string): string => createHash('sha256').update(value).digest('hex');

/**
 * A mapped key wins: the same source event always returns the same run. A key
 * that is not printable ASCII (header values are read as latin1, so the
 * signature would not match) or too long is replaced by its SHA-256. Without a
 * mapped key the key comes from this execution, node, node run (loops, tool
 * calls) and item, so the node's own Retry On Fail converges on one run while
 * every new execution or loop pass starts its own run. Retrying a failed
 * execution creates a new execution ID, so only a mapped key makes those
 * retries safe. It is never derived from the item alone, which would return the
 * first run forever (always, for No Item).
 */
export function idempotencyKeyFor(input: {
	mapped: unknown;
	executionId?: string;
	nodeName: string;
	runIndex?: number;
	itemIndex: number;
	automationId: string;
	randomId?: () => string;
}): string {
	const key = text(input.mapped);
	if (key) {
		return PRINTABLE_ASCII.test(key) && key.length <= MAX_IDEMPOTENCY_KEY_LENGTH ? key : `n8n-${sha256(key)}`;
	}
	const execution = text(input.executionId);
	if (!execution) return `n8n-${(input.randomId ?? randomUUID)()}`;
	return `n8n-${sha256([execution, input.nodeName, input.runIndex ?? 0, input.itemIndex, input.automationId].join('\n'))}`;
}

function parameters(context: IExecuteSingleFunctions) {
	const read = (name: string): unknown => context.getNodeParameter(name, '');
	return {
		automationId: text(read('automationId')),
		idempotencyKey: read('idempotencyKey'),
		item: {
			itemKind: read('itemKind'),
			itemUrl: read('itemUrl'),
			itemText: read('itemText'),
			itemName: read('itemName'),
			itemMimeType: read('itemMimeType'),
			itemLabel: read('itemLabel'),
		},
	};
}

function keyFor(
	context: IExecuteSingleFunctions,
	automationId: string,
	mapped: unknown,
	randomId?: () => string,
): string {
	let executionId: string | undefined;
	try {
		executionId = context.getExecutionId();
	} catch {
		executionId = undefined;
	}
	let runIndex = 0;
	try {
		runIndex = Number(context.getWorkflowDataProxy(context.getItemIndex()).$runIndex) || 0;
	} catch {
		runIndex = 0;
	}
	return idempotencyKeyFor({
		mapped,
		executionId,
		nodeName: context.getNode().name,
		runIndex,
		itemIndex: context.getItemIndex(),
		automationId,
		randomId,
	});
}

/** Builds, signs and addresses the trigger request. The secret is never sent. */
export async function signRunRequest(
	this: IExecuteSingleFunctions,
	requestOptions: IHttpRequestOptions,
): Promise<IHttpRequestOptions> {
	const node = this.getNode();
	const fail = (message: string) => new NodeOperationError(node, message, { itemIndex: this.getItemIndex() });
	const { automationId, idempotencyKey: mapped, item: fields } = parameters(this);
	if (!UUID.test(automationId)) throw fail('Choose an automation or enter its ID (a UUID).');
	const credentials = await this.getCredentials('mindsApi');
	const secret = text(credentials.automationSigningSecret);
	if (!secret) {
		throw fail(
			"Add the automation's signing secret to the Minds API credential (Automation Signing Secret).",
		);
	}
	const item = buildItem(fields, fail);
	const rawBody = JSON.stringify(item ? { item } : {});
	const idempotencyKey = keyFor(this, automationId, mapped);
	const timestamp = Math.floor(Date.now() / 1000);
	return {
		...requestOptions,
		method: 'POST',
		baseURL: TRIGGER_BASE_URL,
		url: `/${automationId}`,
		qs: {},
		headers: {
			...(requestOptions.headers ?? {}),
			Accept: 'application/json',
			'Content-Type': 'application/json',
			'Idempotency-Key': idempotencyKey,
			'X-Minds-Timestamp': String(timestamp),
			'X-Minds-Signature': signTriggerRequest(secret, timestamp, idempotencyKey, rawBody),
		},
		body: rawBody,
		// Refusals are mapped in mapRunResponse.
		ignoreHttpStatusErrors: true,
		returnFullResponse: true,
	};
}

const asObject = (value: unknown): IDataObject | null => {
	if (typeof value === 'string') {
		try {
			return asObject(JSON.parse(value));
		} catch {
			return null;
		}
	}
	return value && typeof value === 'object' && !Array.isArray(value) ? (value as IDataObject) : null;
};

/** The refusal message for a trigger response, read defensively from `data.code`. */
export function refusalFor(status: number, rawBody: unknown): { message: string; description?: string } {
	const body = asObject(rawBody);
	const data = asObject(body?.data);
	const code = text(data?.code ?? body?.code);
	const detail = text(body?.message ?? body?.statusMessage);
	if (status === 401) {
		return {
			message: 'Minds rejected the trigger signature',
			description:
				'Check the Automation Signing Secret in the Minds API credential (rotate it in Minds if it was lost), that the automation uses the external trigger and was not deleted, and that the system clock is correct.',
		};
	}
	if (status === 409 && code === 'AUTOMATION_NOT_ACTIVE') {
		const why = text(data?.pausedReason);
		return {
			message: `The automation is ${text(data?.status) || 'not active'}${why ? ` (${why})` : ''}`,
			description: 'Resume it in Minds. A budget pause clears when the monthly limit resets or is raised.',
		};
	}
	if (status === 409 && code === 'CONFIRMATION_REQUIRED') {
		return { message: 'The automation is not confirmed yet', description: 'Confirm it in Minds first.' };
	}
	if (status === 409 && code === 'TRIGGER_LOOP') return { message: 'An automation cannot trigger itself' };
	if (status === 400) return { message: `Minds refused the item: ${detail || 'invalid request'}` };
	if (status === 413) return { message: 'The item is too large for the trigger (64 KiB)' };
	if (status === 429) return { message: 'Minds rate limit reached', description: 'Retry later.' };
	return { message: `Minds trigger error: ${detail || `HTTP ${status}`}${code ? ` (${code})` : ''}` };
}

/**
 * Returns the run. A run skipped for the daily or monthly limit is a result
 * (`skipped: true`), not an error; refusals become node errors.
 */
export async function mapRunResponse(
	this: IExecuteSingleFunctions,
	_items: INodeExecutionData[],
	response: IN8nHttpFullResponse,
): Promise<INodeExecutionData[]> {
	const node = this.getNode();
	const status = Number(response.statusCode);
	if (!(status >= 200 && status < 300)) {
		const { message, description } = refusalFor(status, response.body);
		throw new NodeOperationError(node, message, { description, itemIndex: this.getItemIndex() });
	}
	const run = asObject(asObject(asObject(response.body)?.data)?.run);
	if (!run || !run.id) {
		throw new NodeOperationError(node, 'Minds returned an unexpected response', { itemIndex: this.getItemIndex() });
	}
	const { automationId, idempotencyKey: mapped } = parameters(this);
	// A random key (no mapped key, no execution ID) cannot be recomputed here.
	const key = keyFor(this, automationId, mapped, () => '');
	return [
		{
			json: {
				...run,
				automationId,
				skipped: run.status === 'skipped',
				idempotencyKey: key === 'n8n-' ? null : key,
			},
		},
	];
}
