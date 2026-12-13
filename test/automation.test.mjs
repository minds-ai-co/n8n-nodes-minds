import assert from 'node:assert/strict';
import { createHash, createHmac, timingSafeEqual } from 'node:crypto';
import { createRequire } from 'node:module';
import test from 'node:test';

const require = createRequire(import.meta.url);
const { Minds } = require('../dist/nodes/Minds/Minds.node.js');
const { MindsApi } = require('../dist/credentials/MindsApi.credentials.js');
const {
	TRIGGER_BASE_URL,
	mapRunResponse,
	refusalFor,
	signRunRequest,
	signTriggerRequest,
} = require('../dist/nodes/Minds/resources/automation/trigger.js');

// Shared vector from the webapp's tests/unit/server/domain/automations/external-trigger.test.ts
// (also used by minds-integrations Zapier and Make). The expected value is what
// server/domain/automations/external-trigger.ts computes.
const VECTOR = {
	secret: 'mwh_test_secret_value_for_signing_only',
	timestamp: 1796990400,
	idempotencyKey: 'zap-123',
	body: '{"item":{"kind":"url","url":"https://example.com/ad.png","label":"Ad 7"}}',
	signature: 'v1=ec7b4da78250c68f404694e259f8d90e4ed8ddb04404696349582bbeb7199bc2',
};
const ID = '77777777-7777-4777-8777-777777777777';

const context = (parameters, { secret = VECTOR.secret, executionId = 'exec-1', itemIndex = 0, nodeName = 'Minds', runIndex = 0 } = {}) => ({
	getNode: () => ({ name: nodeName, type: 'n8n-nodes-minds.minds', typeVersion: 1.1, parameters }),
	getNodeParameter: (name, fallback) => (Object.hasOwn(parameters, name) ? parameters[name] : fallback),
	getCredentials: async (type) => {
		assert.equal(type, 'mindsApi');
		return { apiKey: 'minds_key', automationSigningSecret: secret };
	},
	getExecutionId: () => executionId,
	getItemIndex: () => itemIndex,
	getWorkflowDataProxy: () => ({ $runIndex: runIndex }),
});

const sign = async (parameters, options) => {
	const originalNow = Date.now;
	Date.now = () => VECTOR.timestamp * 1000;
	try {
		return await signRunRequest.call(context({ automationId: ID, ...parameters }, options), {
			method: 'POST',
			url: '/',
			baseURL: 'https://getminds.ai/api/v1',
			headers: { Accept: 'application/json' },
			body: {},
			qs: {},
		});
	} finally {
		Date.now = originalNow;
	}
};

// The server's verification, independent of the node's code.
const verifies = (request, secret = VECTOR.secret) => {
	const expected = `v1=${createHmac('sha256', secret)
		.update(`${request.headers['X-Minds-Timestamp']}.${request.headers['Idempotency-Key']}.${request.body}`)
		.digest('hex')}`;
	const presented = String(request.headers['X-Minds-Signature']);
	return presented.length === expected.length && timingSafeEqual(Buffer.from(expected), Buffer.from(presented));
};

test('signs exactly as the Minds server verifies (shared webapp vector)', async () => {
	assert.equal(signTriggerRequest(VECTOR.secret, VECTOR.timestamp, VECTOR.idempotencyKey, VECTOR.body), VECTOR.signature);
	const request = await sign({ itemKind: 'url', itemUrl: 'https://example.com/ad.png', itemLabel: 'Ad 7', idempotencyKey: 'zap-123' });
	assert.equal(`${request.baseURL}${request.url}`, `https://getminds.ai/api/webhooks/automations/${ID}`);
	assert.equal(TRIGGER_BASE_URL, 'https://getminds.ai/api/webhooks/automations');
	assert.equal(request.method, 'POST');
	assert.equal(request.body, VECTOR.body);
	assert.equal(request.headers['Content-Type'], 'application/json');
	assert.equal(request.headers['Idempotency-Key'], VECTOR.idempotencyKey);
	assert.equal(request.headers['X-Minds-Timestamp'], String(VECTOR.timestamp));
	assert.equal(request.headers['X-Minds-Signature'], VECTOR.signature);
	assert.equal(request.ignoreHttpStatusErrors, true);
	assert.equal(request.returnFullResponse, true);
	assert.equal(JSON.stringify(request).includes(VECTOR.secret), false, 'the secret is never sent');
	assert.ok(verifies(request));
});

test('sends each item kind with only its trimmed, non-empty fields', async () => {
	const cases = [
		[{ itemKind: 'none', itemUrl: 'https://stale.example' }, {}],
		[{}, {}],
		[{ itemKind: 'text', itemText: ' New headline ', itemLabel: ' ', itemUrl: 'https://stale.example' }, { item: { kind: 'text', text: 'New headline' } }],
		[{ itemKind: 'url', itemUrl: ' https://example.com/page ', itemText: 'stale', itemName: 'stale' }, { item: { kind: 'url', url: 'https://example.com/page' } }],
		[
			{ itemKind: 'file', itemUrl: 'https://cdn.example.com/ad.png', itemName: 'ad.png', itemMimeType: 'image/png', itemLabel: 'Ad' },
			{ item: { kind: 'file', url: 'https://cdn.example.com/ad.png', name: 'ad.png', mimeType: 'image/png', label: 'Ad' } },
		],
		[{ itemKind: 'file', itemUrl: 'https://cdn.example.com/ad.png', itemName: ' ', itemMimeType: '' }, { item: { kind: 'file', url: 'https://cdn.example.com/ad.png' } }],
	];
	for (const [parameters, expected] of cases) {
		const request = await sign(parameters);
		assert.deepEqual(JSON.parse(request.body), expected);
		assert.ok(verifies(request));
	}
	for (const [parameters, pattern] of [
		[{ itemKind: 'text' }, /item text/],
		[{ itemKind: 'url', itemUrl: 'javascript:alert(1)' }, /http/],
		[{ itemKind: 'file', itemUrl: 'http://example.com/a.png' }, /https/],
		[{ itemKind: 'video' }, /Item Type/],
		[{ automationId: 'not-a-uuid' }, /UUID/],
		[{ itemKind: 'text', itemText: 'x'.repeat(20_001) }, /Text can have at most 20,000/],
		[{ itemKind: 'url', itemUrl: `https://example.com/${'x'.repeat(4_000)}` }, /URL can have at most 4,000/],
		[{ itemKind: 'url', itemUrl: 'https://example.com', itemLabel: 'x'.repeat(201) }, /Item Label can have at most 200/],
		[{ itemKind: 'file', itemUrl: 'https://example.com/a', itemName: 'x'.repeat(301) }, /File Name can have at most 300/],
	]) {
		await assert.rejects(sign(parameters), pattern);
	}
	await assert.rejects(sign({}, { secret: ' ' }), /Automation Signing Secret/);
});

test('uses a mapped key, hashes unsafe ones, and never derives the key from the item', async () => {
	assert.equal((await sign({ idempotencyKey: '  row-42 ' })).headers['Idempotency-Key'], 'row-42');
	const hashed = (value) => `n8n-${createHash('sha256').update(value).digest('hex')}`;
	for (const value of ['Zeile-Müller', 'x'.repeat(201)]) {
		const request = await sign({ idempotencyKey: value });
		assert.equal(request.headers['Idempotency-Key'], hashed(value));
		assert.ok(verifies(request));
	}
	// Without a key: one run per execution, node and item; retries in the same execution converge.
	const key = (await sign({})).headers['Idempotency-Key'];
	assert.equal(key, hashed(['exec-1', 'Minds', 0, 0, ID].join('\n')));
	// A loop pass or a second tool call in the same execution is another run.
	assert.notEqual((await sign({}, { runIndex: 1 })).headers['Idempotency-Key'], key);
	assert.equal((await sign({})).headers['Idempotency-Key'], key);
	assert.notEqual((await sign({}, { executionId: 'exec-2' })).headers['Idempotency-Key'], key);
	assert.notEqual((await sign({}, { itemIndex: 1 })).headers['Idempotency-Key'], key);
	assert.notEqual((await sign({}, { nodeName: 'Minds1' })).headers['Idempotency-Key'], key);
	// The same item in another execution is another run (no item-derived key).
	assert.notEqual(
		(await sign({ itemKind: 'text', itemText: 'Same' }, { executionId: 'exec-3' })).headers['Idempotency-Key'],
		(await sign({ itemKind: 'text', itemText: 'Same' }, { executionId: 'exec-4' })).headers['Idempotency-Key'],
	);
	const first = (await sign({}, { executionId: '' })).headers['Idempotency-Key'];
	assert.match(first, /^n8n-[0-9a-f-]{36}$/);
	assert.notEqual((await sign({}, { executionId: '' })).headers['Idempotency-Key'], first);
});

const run = (overrides = {}) => ({
	id: 'run-1', trigger: 'external', revision: 2, status: 'queued', skipReason: null, item: { kind: 'url', label: 'Ad 7' },
	answers: 100, studyRunId: null, evaluation: null, scope: null, error: null, plannedFor: null, startedAt: null, finishedAt: null,
	createdAt: '2026-12-11T12:00:00.000Z', ...overrides,
});
const receive = (response, parameters = { idempotencyKey: 'row-42' }, options) =>
	mapRunResponse.call(context({ automationId: ID, ...parameters }, options), [], { headers: {}, ...response });

test('returns the run, with limit skips as results', async () => {
	const [queued] = await receive({ statusCode: 202, body: { data: { run: run() } } });
	assert.deepEqual(
		{ id: queued.json.id, status: queued.json.status, skipped: queued.json.skipped, automationId: queued.json.automationId, idempotencyKey: queued.json.idempotencyKey },
		{ id: 'run-1', status: 'queued', skipped: false, automationId: ID, idempotencyKey: 'row-42' },
	);
	const [skipped] = await receive({ statusCode: 202, body: JSON.stringify({ data: { run: run({ status: 'skipped', skipReason: 'monthly_limit', answers: null }) } }) });
	assert.equal(skipped.json.skipped, true);
	assert.equal(skipped.json.skipReason, 'monthly_limit');
	const [derived] = await receive({ statusCode: 202, body: { data: { run: run() } } }, {});
	assert.equal(derived.json.idempotencyKey, (await sign({})).headers['Idempotency-Key'], 'the output names the key that was sent');
	const [unknown] = await receive({ statusCode: 202, body: { data: { run: run() } } }, {}, { executionId: '' });
	assert.equal(unknown.json.idempotencyKey, null);
	await assert.rejects(receive({ statusCode: 202, body: { data: {} } }), /unexpected response/);
});

test('maps refusals by status and data.code, without the secret', async () => {
	const cases = [
		[401, { error: true, statusCode: 401, message: 'Invalid trigger signature', data: { code: 'TRIGGER_SIGNATURE_INVALID' } }, /rejected the trigger signature/],
		[409, { status: 409, message: 'This automation is paused (budget)', data: { code: 'AUTOMATION_NOT_ACTIVE', status: 'paused', pausedReason: 'budget' } }, /is paused \(budget\)/],
		[409, { message: 'This automation is not confirmed yet', data: { code: 'CONFIRMATION_REQUIRED' } }, /not confirmed/],
		[409, { message: 'An automation cannot trigger itself', data: { code: 'TRIGGER_LOOP' } }, /itself/],
		[400, { statusMessage: "This automation evaluates the ad: send it as the run's item.", data: { code: 'ITEM_REQUIRED' } }, /refused the item: This automation evaluates the ad/],
		[413, {}, /64 KiB/],
		[429, {}, /rate limit/],
		[500, '<html>Bad gateway</html>', /HTTP 500/],
		[409, null, /HTTP 409/],
		[404, '{"message":"Automation not found","data":{"code":"AUTOMATION_NOT_FOUND"}}', /Automation not found \(AUTOMATION_NOT_FOUND\)/],
	];
	for (const [statusCode, body, pattern] of cases) {
		await assert.rejects(receive({ statusCode, body }), (error) => {
			assert.match(`${error.message} ${error.description ?? ''}`, pattern);
			assert.equal(JSON.stringify(error).includes(VECTOR.secret), false);
			return true;
		});
	}
	assert.match(refusalFor(409, { data: { code: 'AUTOMATION_NOT_ACTIVE', status: 'paused', pausedReason: 'budget' } }).description, /Resume it in Minds/);
});

test('describes the Automation resource, its dropdown and the secret credential field', () => {
	const description = new Minds().description;
	const properties = description.properties;
	assert.deepEqual(properties.find((property) => property.name === 'resource').options.map(({ value }) => value), ['automation', 'study']);
	assert.equal(properties.find((property) => property.name === 'resource').default, 'study', 'saved workflows keep the Study resource');
	const operation = properties.find((property) => property.name === 'operation' && property.displayOptions.show.resource[0] === 'automation');
	assert.deepEqual(operation.options.map(({ value }) => value), ['run', 'getRuns']);
	const runOperation = operation.options.find(({ value }) => value === 'run');
	assert.equal(runOperation.routing.send.preSend[0], signRunRequest);
	assert.equal(runOperation.routing.output.postReceive[0], mapRunResponse);
	const getRuns = operation.options.find(({ value }) => value === 'getRuns').routing;
	assert.equal(getRuns.request.url, '=/automations/{{encodeURIComponent($parameter.automationId)}}/runs');
	const dropdown = properties.find((property) => property.name === 'automationId').typeOptions.loadOptions.routing;
	assert.equal(dropdown.request.url, '/automations');
	assert.deepEqual(dropdown.output.postReceive.slice(0, 2).map(({ properties: { property } }) => property), ['data', 'automations']);
	assert.match(dropdown.output.postReceive[2].properties.pass, /trigger.kind === 'external'/);
	const secret = new MindsApi().properties.find((property) => property.name === 'automationSigningSecret');
	assert.equal(secret.typeOptions.password, true);
	assert.equal(secret.required, undefined, 'optional: Study operations do not need it');
	assert.equal(JSON.stringify(new MindsApi().test).includes('automationSigningSecret'), false);
});

test('Get Runs looks a run up among the 100 latest and defaults away from spending', async () => {
	const { Expression } = require('n8n-workflow');
	const expression = new Expression('UTC');
	const properties = new Minds().description.properties;
	const limit = properties.find((property) => property.name === 'runLimit').routing.send.value;
	assert.equal(expression.resolveSimpleParameterValue(limit, { $value: 5, $parameter: { runId: 'run-1' } }), 100);
	assert.equal(expression.resolveSimpleParameterValue(limit, { $value: 5, $parameter: { runId: '' } }), 5);
	const operation = properties.find((property) => property.name === 'operation' && property.displayOptions.show.resource[0] === 'automation');
	assert.equal(operation.default, 'getRuns');
});

test('the API key goes only to the Minds API, never to the automation trigger', async () => {
	const credential = new MindsApi();
	const credentials = { apiKey: 'minds_key', automationSigningSecret: VECTOR.secret };
	const authorization = async (options) => (await credential.authenticate(credentials, { headers: {}, ...options })).headers?.Authorization;
	assert.equal(await authorization({ baseURL: 'https://getminds.ai/api/v1', url: '/automations' }), 'Bearer minds_key');
	assert.equal(await authorization({ baseURL: 'https://getminds.ai/api/v1', url: `/automations/${ID}/runs` }), 'Bearer minds_key');
	assert.equal(await authorization({ url: 'https://getminds.ai/api/v1/studies' }), 'Bearer minds_key');
	// The signed Run request, exactly as signRunRequest addresses it.
	const request = await sign({ idempotencyKey: 'zap-123' });
	const sent = await credential.authenticate(credentials, request);
	assert.deepEqual(Object.keys(sent.headers).filter((name) => /authorization|api-?key/i.test(name)), []);
	assert.equal(JSON.stringify(sent).includes('minds_key'), false);
	assert.equal(JSON.stringify(sent).includes(VECTOR.secret), false);
	assert.equal(await authorization({ url: '/studies' }), 'Bearer minds_key', 'relative URLs resolve against the credential base URL');
	for (const url of [
		`${TRIGGER_BASE_URL}/${ID}`,
		'https://example.com/api/v1/studies',
		'https://getminds.ai.example.com/api/v1/x',
		'https://getminds.ai/api/v10/x',
		'//evil.com/api/v1/x',
		'ftp://getminds.ai/api/v1/x',
		'http://getminds.ai/api/v1/x',
		'https://getminds.ai:8443/api/v1/x',
		'https://user:pass@getminds.ai/api/v1/x',
		'https://getminds.ai/api/v1/../webhooks/automations/x',
		'https://getminds.ai/api/v1/%2e%2e/webhooks/automations/x',
	]) {
		assert.equal(await authorization({ url }), undefined, url);
	}
	for (const [baseURL, url] of [
		['https://getminds.ai/api/v1', '/api/v1/../webhooks/automations/x'],
		['https://getminds.ai/api/v1', '../webhooks/automations/x'],
		['https://getminds.ai/api/v1', '//evil.com/x'],
		['https://getminds.ai/api/webhooks/automations', `/${ID}`],
		['https://evil.com/api/v1', '/studies'],
	]) {
		assert.equal(await authorization({ baseURL, url }), undefined, `${baseURL} + ${url}`);
	}
});

test('trims the signing secret before signing', async () => {
	const fields = { itemKind: 'url', itemUrl: 'https://example.com/ad.png', itemLabel: 'Ad 7', idempotencyKey: 'zap-123' };
	const padded = await sign(fields, { secret: `  ${VECTOR.secret}\n` });
	assert.equal(padded.headers['X-Minds-Signature'], VECTOR.signature);
	assert.equal(padded.headers['X-Minds-Signature'], (await sign(fields)).headers['X-Minds-Signature']);
});
